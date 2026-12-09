/**
 * ruido-nr15 — simulador (sensor virtual).
 *
 * Roda TODO o pipeline sem hardware: sensor virtual → mesma matemática NR-15
 * do firmware → mesma máquina de estados → mesmos tópicos MQTT, mesmos
 * formatos. O painel não sabe a diferença entre o simulador e o ESP32 real.
 *
 * Cenários:
 *   escritorio  — escritório silencioso (~50–60 dB(A)): dose não acumula.
 *   fabrica     — chão de fábrica (85–92 dB(A) oscilando): dose cresce e o
 *                 estado sobe para alerta/critico ao longo dos minutos.
 *   pico        — impactos (martelo/prensa, picos de 105–112 dB(A) sobre base
 *                 de 85 dB(A)): dose dispara rápido.
 *   sensor-fault — sensor desconectado: estado `falha`, nunca falso "normal".
 *
 * A dose é acumulada por segundo (dt = 1 s): dose += (1/60) / T(L) × 100.
 * O NEN é acumulado por energia: NEN = 10·log10( Σ 10^(L/10)·dt / 480 min ).
 * Sem broker MQTT configurado, roda em modo seco: imprime a telemetria no
 * stdout (útil para demonstração e para os testes de pipeline).
 */
import {
  allowedTimeMinutes,
  leq,
  minutesRemaining,
} from "./nr15.js";
import {
  createMachine,
  isSilenced,
  resetDose,
  silence,
  step,
  type MachineContext,
  type NoiseState,
} from "./stateMachine.js";

export type Scenario = "escritorio" | "fabrica" | "pico" | "sensor-fault";

export const SCENARIOS: Scenario[] = ["escritorio", "fabrica", "pico", "sensor-fault"];

export const SCENARIO_LABEL: Record<Scenario, string> = {
  escritorio: "Escritório (50–60 dB(A))",
  fabrica: "Chão de fábrica (85–92 dB(A))",
  pico: "Impactos / prensa (picos 105–112 dB(A))",
  "sensor-fault": "Sensor desconectado (falha)",
};

export interface Telemetry {
  db_a: number | null;
  leq_1min: number | null;
  dose_pct: number;
  nen_db: number | null;
  tempo_restante_min: number | null;
  estado: NoiseState;
  cenario: Scenario;
  ts: string;
}

export interface NoiseEvent {
  tipo: string;
  detalhe: string;
  ts: string;
}

export type PublishFn = (topic: string, payload: string, retain?: boolean) => void;

export const TOPICS = {
  telemetry: "ruido-nr15/telemetria",
  events: "ruido-nr15/eventos",
  command: "ruido-nr15/comando",
} as const;

export type CommandAction = "silenciar" | "resetar_dose" | "cenario";

export interface SimulatorOptions {
  scenario?: Scenario;
  /** Intervalo entre leituras, em ms (padrão: 1000 — 1 leitura/s). */
  intervalMs?: number;
  publish?: PublishFn;
  /** Relógio injetável (testes usam tempo virtual). */
  now?: () => number;
}

/** Gera um nível instantâneo para o cenário, com variação determinística. */
export function scenarioLevel(scenario: Scenario, tick: number): number | null {
  switch (scenario) {
    case "escritorio":
      return 54 + 4 * Math.sin(tick / 6) + (tick % 5);
    case "fabrica":
      return 88 + 2 * Math.sin(tick / 4) + ((tick * 7) % 3);
    case "pico": {
      // Base de 85 dB(A) com impacto a cada ~7 s.
      const impact = tick % 7 === 0 ? 24 + (tick % 3) : 0;
      return 85 + 2 * Math.sin(tick / 3) + impact;
    }
    case "sensor-fault":
      return null;
  }
}

export class Simulator {
  private machine: MachineContext;
  private scenario: Scenario;
  private tick = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private dosePct = 0;
  private energySeconds = 0; // Σ 10^(L/10) · dt (dt em segundos)
  private leqWindow: number[] = [];
  private lastState: NoiseState;
  readonly events: NoiseEvent[] = [];
  readonly telemetryLog: Telemetry[] = [];
  lastTelemetry: Telemetry | null = null;

  constructor(private opts: SimulatorOptions = {}) {
    this.machine = createMachine();
    this.scenario = opts.scenario ?? "escritorio";
    this.lastState = this.machine.state;
  }

  get currentScenario(): Scenario {
    return this.scenario;
  }

  get dose(): number {
    return this.dosePct;
  }

  private nowMs(): number {
    return this.opts.now ? this.opts.now() : Date.now();
  }

  private publish(topic: string, payload: unknown, retain = false): void {
    const text = JSON.stringify(payload);
    if (this.opts.publish) this.opts.publish(topic, text, retain);
  }

  private emitEvent(tipo: string, detalhe: string): void {
    const ev: NoiseEvent = { tipo, detalhe, ts: new Date(this.nowMs()).toISOString() };
    this.events.push(ev);
    this.publish(TOPICS.events, ev);
  }

  setScenario(scenario: Scenario): boolean {
    if (!SCENARIOS.includes(scenario)) return false;
    this.scenario = scenario;
    this.emitEvent("cenario", `cenário alterado para ${SCENARIO_LABEL[scenario]}`);
    return true;
  }

  handleCommand(acao: CommandAction, valor?: string): string {
    if (acao === "silenciar") {
      silence(this.machine, this.nowMs());
      this.emitEvent("comando", "buzzer silenciado por 5 min");
      return "buzzer silenciado por 5 min";
    }
    if (acao === "resetar_dose") {
      this.dosePct = 0;
      this.energySeconds = 0;
      this.leqWindow = [];
      resetDose(this.machine);
      this.emitEvent("comando", "dose acumulada zerada (novo turno)");
      return "dose zerada";
    }
    if (acao === "cenario") {
      const ok = this.setScenario((valor ?? "") as Scenario);
      return ok ? `cenário: ${valor}` : `cenário inválido: ${valor}`;
    }
    return `ação desconhecida: ${acao}`;
  }

  /** Uma leitura do ciclo (pública para os testes usarem tempo virtual). */
  readOnce(): Telemetry {
    this.tick++;
    const now = this.nowMs();
    const level = scenarioLevel(this.scenario, this.tick);
    const sensorOk = level !== null;
    const db = sensorOk ? Math.round(level! * 10) / 10 : null;

    // Acumula dose e energia (1 s por leitura).
    if (sensorOk) {
      const allowed = allowedTimeMinutes(db!);
      if (allowed === 0) {
        this.dosePct = Number.POSITIVE_INFINITY;
      } else if (Number.isFinite(allowed)) {
        this.dosePct += (1 / 60 / allowed) * 100;
      }
      this.energySeconds += 10 ** (db! / 10);
      this.leqWindow.push(db!);
      if (this.leqWindow.length > 60) this.leqWindow.shift();
    }

    const dose = Number.isFinite(this.dosePct) ? Math.round(this.dosePct * 100) / 100 : 100;
    const nen =
      this.energySeconds > 0
        ? Math.round(10 * Math.log10(this.energySeconds / (480 * 60)) * 10) / 10
        : null;

    const state = step(this.machine, db ?? 0, dose, sensorOk);
    if (state !== this.lastState) {
      this.emitEvent(
        "estado",
        `estado ${this.lastState} → ${state} (${db === null ? "sem leitura" : `${db} dB(A)`}, dose ${dose}%)`,
      );
      this.lastState = state;
    }
    if (state === "critico" && !isSilenced(this.machine, now)) {
      // O buzzer é local (firmware); aqui só registramos o alerta.
      if (this.tick % 30 === 0) {
        this.emitEvent("buzzer", "buzzer ativo: nível crítico / dose acima do limite");
      }
    }

    const telemetry: Telemetry = {
      db_a: db,
      leq_1min: leq(this.leqWindow),
      dose_pct: dose,
      nen_db: nen,
      tempo_restante_min:
        db === null ? null : minutesRemaining(db, dose),
      estado: state,
      cenario: this.scenario,
      ts: new Date(now).toISOString(),
    };
    this.lastTelemetry = telemetry;
    this.telemetryLog.push(telemetry);
    this.publish(TOPICS.telemetry, telemetry, true);
    return telemetry;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.readOnce(), this.opts.intervalMs ?? 1000);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
