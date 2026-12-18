/**
 * ruido-nr15 — testes do simulador (pipeline completo, sem hardware).
 */
import { describe, expect, it } from "vitest";
import {
  isScenario,
  maskBrokerUrl,
  validateBrokerUrl,
  MAX_EVENTS,
  MAX_TELEMETRY_LOG,
  scenarioLevel,
  Simulator,
  SCENARIOS,
  TOPICS,
  type Telemetry,
} from "./simulator.js";

function runTicks(sim: Simulator, n: number): Telemetry[] {
  const out: Telemetry[] = [];
  for (let i = 0; i < n; i++) out.push(sim.readOnce());
  return out;
}

describe("scenarioLevel", () => {
  it("escritório fica abaixo do nível de ação", () => {
    for (let t = 0; t < 120; t++) {
      const l = scenarioLevel("escritorio", t);
      expect(l).not.toBeNull();
      expect(l!).toBeLessThan(80);
    }
  });

  it("fábrica fica na faixa de alerta (85–92)", () => {
    const levels = Array.from({ length: 120 }, (_, t) => scenarioLevel("fabrica", t)!);
    expect(Math.min(...levels)).toBeGreaterThanOrEqual(84);
    expect(Math.max(...levels)).toBeLessThanOrEqual(96);
    expect(levels.reduce((a, b) => a + b, 0) / levels.length).toBeGreaterThan(85);
  });

  it("pico tem impactos acima de 100 dB(A)", () => {
    const levels = Array.from({ length: 70 }, (_, t) => scenarioLevel("pico", t)!);
    expect(Math.max(...levels)).toBeGreaterThan(100);
  });

  it("sensor-fault não tem leitura", () => {
    expect(scenarioLevel("sensor-fault", 1)).toBeNull();
  });
});

describe("Simulator", () => {
  it("escritório: dose fica em 0% e estado normal", () => {
    const sim = new Simulator({ scenario: "escritorio" });
    const last = runTicks(sim, 120).at(-1)!;
    expect(last.dose_pct).toBe(0);
    expect(last.estado).toBe("normal");
    expect(last.db_a).not.toBeNull();
    expect(last.db_a!).toBeLessThan(80);
  });

  it("fábrica: dose cresce e o estado sobe para alerta/critico", () => {
    const sim = new Simulator({ scenario: "fabrica" });
    const readings = runTicks(sim, 600); // 10 min simulados
    const last = readings.at(-1)!;
    expect(last.dose_pct).toBeGreaterThan(0);
    expect(["alerta", "critico"]).toContain(last.estado);
    // NEN normaliza para 8 h: 10 min a ~88 dB(A) dão NEN ≈ 74 dB(A)
    // (o resto da jornada é considerado silêncio). O NEN só chega perto
    // de 88 dB(A) com a jornada inteira nesse nível.
    expect(last.nen_db).not.toBeNull();
    expect(last.nen_db!).toBeGreaterThan(70);
    expect(last.nen_db!).toBeLessThan(80);
  });

  it("pico: dose cresce muito mais rápido que na fábrica", () => {
    const simFab = new Simulator({ scenario: "fabrica" });
    const simPico = new Simulator({ scenario: "pico" });
    runTicks(simFab, 300);
    runTicks(simPico, 300);
    expect(simPico.dose).toBeGreaterThan(simFab.dose);
  });

  it("sensor-fault: estado falha, db_a null, sem falso normal", () => {
    const sim = new Simulator({ scenario: "sensor-fault" });
    const last = runTicks(sim, 5).at(-1)!;
    expect(last.estado).toBe("falha");
    expect(last.db_a).toBeNull();
  });

  it("publica nos tópicos MQTT certos (telemetria com retain)", () => {
    const published: Array<{ topic: string; retain?: boolean }> = [];
    const sim = new Simulator({
      scenario: "escritorio",
      publish: (topic, _payload, retain) => published.push({ topic, retain }),
    });
    sim.readOnce();
    expect(published.some((p) => p.topic === TOPICS.telemetry && p.retain === true)).toBe(true);
  });

  it("troca de estado gera evento", () => {
    const sim = new Simulator({ scenario: "fabrica" });
    runTicks(sim, 30);
    expect(sim.events.some((e) => e.tipo === "estado")).toBe(true);
  });

  it("comando cenario troca o cenário; comando inválido é recusado", () => {
    const sim = new Simulator({ scenario: "escritorio" });
    expect(sim.handleCommand("cenario", "fabrica")).toContain("fabrica");
    expect(sim.currentScenario).toBe("fabrica");
    expect(sim.handleCommand("cenario", "inexistente")).toContain("inválido");
    expect(sim.currentScenario).toBe("fabrica");
    expect(sim.handleCommand("acao-que-nao-existe" as never)).toContain("desconhecida");
  });

  it("resetar_dose zera a dose acumulada", () => {
    const sim = new Simulator({ scenario: "fabrica" });
    runTicks(sim, 300);
    expect(sim.dose).toBeGreaterThan(0);
    sim.handleCommand("resetar_dose");
    expect(sim.dose).toBe(0);
    expect(sim.readOnce().dose_pct).toBeGreaterThanOrEqual(0);
  });

  it("todos os cenários são válidos", () => {
    expect(SCENARIOS).toEqual(["escritorio", "fabrica", "pico", "sensor-fault"]);
  });

  it("cenário inválido é recusado (CLI e construtor), sem telemetria lixo", () => {
    expect(isScenario("fabrica")).toBe(true);
    expect(isScenario("lua")).toBe(false);
    expect(isScenario("")).toBe(false);
    expect(() => new Simulator({ scenario: "lua" as never })).toThrow(/cenário inválido/);
  });

  it("pico de 1 s acima de 115 dB: evento pico, dose pequena, sem travar em 100%", () => {
    let level = 116;
    const sim = new Simulator({ scenario: "fabrica", levelOverride: () => level });
    const t1 = sim.readOnce();
    expect(t1.dose_pct).toBeGreaterThan(0);
    expect(t1.dose_pct).toBeLessThan(1); // teto tabelado: ~0,24%
    expect(sim.events.filter((e) => e.tipo === "pico")).toHaveLength(1);
    // Continua acima: não repete o evento a cada segundo.
    sim.readOnce();
    expect(sim.events.filter((e) => e.tipo === "pico")).toHaveLength(1);
    // Volta ao normal: estado não fica travado em critico pela dose.
    level = 60;
    const readings = runTicks(sim, 15);
    expect(readings.at(-1)!.estado).toBe("normal");
    expect(sim.dose).toBeLessThan(1);
    // Nova excursão gera novo evento de pico.
    level = 118;
    sim.readOnce();
    expect(sim.events.filter((e) => e.tipo === "pico")).toHaveLength(2);
  });

  it("tetos de memória: events e telemetryLog não crescem sem limite", () => {
    const sim = new Simulator({ scenario: "escritorio" });
    runTicks(sim, MAX_TELEMETRY_LOG + 250);
    expect(sim.telemetryLog.length).toBe(MAX_TELEMETRY_LOG);
    for (let i = 0; i < MAX_EVENTS + 100; i++) {
      sim.setScenario(i % 2 === 0 ? "fabrica" : "escritorio");
    }
    expect(sim.events.length).toBe(MAX_EVENTS);
  });

  it("maskBrokerUrl nunca expõe credencial", () => {
    expect(maskBrokerUrl("mqtt://usuario:" + "segredo" + "@broker.local:1883/caminho?x=1")).toBe(
      "mqtt://broker.local:1883",
    );
    expect(maskBrokerUrl("mqtts://broker.local:8883")).toBe("mqtts://broker.local:8883");
    expect(maskBrokerUrl("não é url com segredo")).toBe("(broker configurado)");
  });

  it("validateBrokerUrl: claro só no loopback, rede exige mqtts", () => {
    expect(validateBrokerUrl("mqtt://localhost:1883")).toBeNull();
    expect(validateBrokerUrl("mqtt://192.168.1.10:1883")).toBeTruthy();
    expect(validateBrokerUrl("mqtts://192.168.1.10:8883")).toBeNull();
    // Bancada em claro nunca com credencial real (ESP-09).
    expect(validateBrokerUrl("mqtt://" + "simulador" + ":" + "segredo" + "@localhost:1883")).toBeTruthy();
    expect(validateBrokerUrl("mqtts://127.0.0.1:8883")).toBeNull();
  });

  it("Leq de 1 min acompanha o nível do cenário", () => {
    const sim = new Simulator({ scenario: "escritorio" });
    runTicks(sim, 60);
    const last = sim.lastTelemetry!;
    expect(last.leq_1min).not.toBeNull();
    expect(Math.abs(last.leq_1min! - last.db_a!)).toBeLessThan(10);
  });
});
