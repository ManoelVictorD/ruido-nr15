/**
 * ruido-nr15 — testes do simulador (pipeline completo, sem hardware).
 */
import { describe, expect, it } from "vitest";
import {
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

  it("Leq de 1 min acompanha o nível do cenário", () => {
    const sim = new Simulator({ scenario: "escritorio" });
    runTicks(sim, 60);
    const last = sim.lastTelemetry!;
    expect(last.leq_1min).not.toBeNull();
    expect(Math.abs(last.leq_1min! - last.db_a!)).toBeLessThan(10);
  });
});
