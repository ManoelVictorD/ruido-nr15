/**
 * ruido-nr15 — simulador (sensor virtual).
 *
 * Roda o pipeline inteiro sem hardware: sensor virtual → mesma matemática NR-15
 * do firmware → mesma máquina de estados → mesmos tópicos MQTT, mesmos
 * formatos. O painel não sabe a diferença entre o simulador e o ESP32 real.
 *
 * Cenários (níveis em dB estimados, sem ponderação A — como o sensor real):
 *   escritorio  — escritório silencioso (~50–60 dB): dose não acumula.
 *   fabrica     — chão de fábrica (85–92 dB oscilando): dose cresce e o
 *                 estado sobe para alerta/critico ao longo dos minutos.
 *   pico        — impactos (martelo/prensa, picos de 105–112 dB sobre base
 *                 de 85 dB): dose dispara rápido.
 *   sensor-fault — sensor desconectado: estado `falha`, nunca falso "normal".
 *
 * A dose é acumulada por segundo (dt = 1 s): dose += (1/60) / T(L) × 100.
 * O NEN é acumulado por energia: NEN = 10·log10( Σ 10^(L/10)·dt / 480 min ).
 * Sem broker MQTT configurado, roda em modo seco: imprime a telemetria no
 * stdout (útil para demonstração e para os testes de pipeline).
 */
import {
  doseForExposure,
  isProhibitedLevel,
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
  escritorio: "Escritório (50–60 dB estimados)",
  fabrica: "Chão de fábrica (85–92 dB estimados)",
  pico: "Impactos / prensa (picos 105–112 dB estimados)",
  "sensor-fault": "Sensor desconectado (falha)",
};

/** Cenário válido? (allowlist — a CLI valida antes de construir o simulador). */
export function isScenario(value: string): value is Scenario {
  return (SCENARIOS as string[]).includes(value);
}

/** Tetos de memória em execução longa: só os itens mais recentes ficam. */
export const MAX_EVENTS = 500;
export const MAX_TELEMETRY_LOG = 1000;

/**
 * URL do broker mascarada para log: só protocolo + host + porta.
 * Nunca devolve usuário/senha/caminho/query (credencial não vai para log).
 */
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

/**
 * MQTT no padrão seguro (ESP-09): mqtts:// (TLS) é o padrão; texto
 * claro só na bancada loopback explícita e SEM credencial na URL.
 * Fora do loopback exige mqtts://. Erro ou null se aceitável.
 */
export function validateBrokerUrl(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return "MQTT_BROKER inválido (URL não reconhecida)";
  }
  if (u.protocol === "mqtts:") return null;
  if (u.protocol === "mqtt:" && (u.username || u.password)) {
    return "MQTT_BROKER com credencial em texto claro é recusado: use mqtts:// (TLS) ou bancada loopback sem credencial";
  }
  if (u.protocol === "mqtt:" && LOOPBACK_HOSTS.has(u.hostname)) return null;
  if (u.protocol === "mqtt:") {
    return "MQTT_BROKER em texto claro fora do loopback é recusado: use mqtts:// (TLS) para broker na rede";
  }
  return "MQTT_BROKER deve usar mqtt:// (só loopback) ou mqtts://";
}

export function maskBrokerUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.hostname}${u.port ? `:${u.port}` : ""}`;
  } catch {
    return "(broker configurado)";
  }
}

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
  /** Nível forçado por tick (testes de pico > 115 dB e calibração). */
  levelOverride?: (tick: number) => number | null;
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
  private peakAbove115 = false;
  private lastState: NoiseState;
  readonly events: NoiseEvent[] = [];
  readonly telemetryLog: Telemetry[] = [];
  lastTelemetry: Telemetry | null = null;

  constructor(private opts: SimulatorOptions = {}) {
    if (opts.scenario !== undefined && !isScenario(opts.scenario)) {
      throw new Error(`cenário inválido: ${opts.scenario} (válidos: ${SCENARIOS.join(", ")})`);
    }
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
    if (this.events.length > MAX_EVENTS) this.events.splice(0, this.events.length - MAX_EVENTS);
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
      this.peakAbove115 = false;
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
    const level = this.opts.levelOverride
      ? this.opts.levelOverride(this.tick)
      : scenarioLevel(this.scenario, this.tick);
    const sensorOk = level !== null;
    const db = sensorOk ? Math.round(level! * 10) / 10 : null;

    // Acumula dose e energia (1 s por leitura). Dose com teto tabelado em
    // 115 dB: pico acima disso gera evento `pico` (uma vez por excursão) e
    // dose parcial proporcional — nunca trava a dose em 100% pelo turno.
    if (sensorOk) {
      this.dosePct += doseForExposure(db!, 1 / 60);
      if (isProhibitedLevel(db!)) {
        if (!this.peakAbove115) {
          this.peakAbove115 = true;
          this.emitEvent(
            "pico",
            `pico acima de 115 dB (estimado, sem ponderação A): ${db} dB — exposição não permitida sem proteção (NR-15)`,
          );
        }
      } else {
        this.peakAbove115 = false;
      }
      this.energySeconds += 10 ** (db! / 10);
      this.leqWindow.push(db!);
      if (this.leqWindow.length > 60) this.leqWindow.shift();
    }

    const dose = Math.round(this.dosePct * 100) / 100;
    const nen =
      this.energySeconds > 0
        ? Math.round(10 * Math.log10(this.energySeconds / (480 * 60)) * 10) / 10
        : null;

    const state = step(this.machine, db ?? 0, dose, sensorOk);
    if (state !== this.lastState) {
      this.emitEvent(
        "estado",
        `estado ${this.lastState} → ${state} (${db === null ? "sem leitura" : `${db} dB (est.)`}, dose ${dose}%)`,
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
    if (this.telemetryLog.length > MAX_TELEMETRY_LOG) {
      this.telemetryLog.splice(0, this.telemetryLog.length - MAX_TELEMETRY_LOG);
    }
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
