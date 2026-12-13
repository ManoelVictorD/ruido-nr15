/**
 * ruido-nr15 — testes da máquina de estados.
 */
import { describe, expect, it } from "vitest";
import {
  createMachine,
  isSilenced,
  resetDose,
  silence,
  step,
  type MachineContext,
} from "./stateMachine.js";

function run(ctx: MachineContext, level: number, seconds: number, dose = 0): void {
  for (let i = 0; i < seconds; i++) step(ctx, level, dose, true);
}

describe("stateMachine", () => {
  it("começa em normal", () => {
    expect(createMachine().state).toBe("normal");
  });

  it("sobe para atencao após 10 s a 82 dB(A)", () => {
    const ctx = createMachine();
    run(ctx, 82, 9);
    expect(ctx.state).toBe("normal");
    run(ctx, 82, 1);
    expect(ctx.state).toBe("atencao");
  });

  it("pico isolado de 1 s não muda o estado", () => {
    const ctx = createMachine();
    step(ctx, 95, 0, true);
    expect(ctx.state).toBe("normal");
  });

  it("sobe para alerta após 10 s a 87 dB(A)", () => {
    const ctx = createMachine();
    run(ctx, 87, 10);
    expect(ctx.state).toBe("alerta");
  });

  it("sobe para critico após 10 s a 95 dB(A)", () => {
    const ctx = createMachine();
    run(ctx, 95, 10);
    expect(ctx.state).toBe("critico");
  });

  it("sustain é por alvo: 9 s critico + 1 s alerta não sobe para nenhum", () => {
    const ctx = createMachine();
    run(ctx, 95, 9); // mirando critico
    run(ctx, 87, 1); // troca o alvo para alerta: contagem recomeça
    expect(ctx.state).toBe("normal");
    run(ctx, 87, 8); // 9 s contínuos em alerta: ainda não
    expect(ctx.state).toBe("normal");
    run(ctx, 87, 1); // 10 s contínuos no mesmo alvo: sobe
    expect(ctx.state).toBe("alerta");
  });

  it("dose ≥ 100% trava em critico mesmo com o nível baixo", () => {
    const ctx = createMachine();
    step(ctx, 60, 100, true);
    expect(ctx.state).toBe("critico");
    // Nível baixo por muito tempo não destrava.
    run(ctx, 60, 30, 100);
    expect(ctx.state).toBe("critico");
  });

  it("resetar_dose destrava o critico por dose", () => {
    const ctx = createMachine();
    step(ctx, 60, 100, true);
    expect(ctx.state).toBe("critico");
    resetDose(ctx);
    expect(ctx.state).not.toBe("critico");
  });

  it("histerese: sair de alerta exige cair abaixo de 82 dB(A)", () => {
    const ctx = createMachine();
    run(ctx, 87, 10);
    expect(ctx.state).toBe("alerta");
    run(ctx, 84, 5); // 84 ainda está dentro da histerese (85-3=82)
    expect(ctx.state).toBe("alerta");
    run(ctx, 81, 5);
    expect(ctx.state).toBe("atencao");
  });

  it("sensor falho vai para falha imediatamente — nunca falso normal", () => {
    const ctx = createMachine();
    run(ctx, 87, 10);
    expect(ctx.state).toBe("alerta");
    step(ctx, 0, 0, false);
    expect(ctx.state).toBe("falha");
  });

  it("sensor recuperado volta a operar do normal", () => {
    const ctx = createMachine();
    step(ctx, 0, 0, false);
    expect(ctx.state).toBe("falha");
    step(ctx, 70, 0, true);
    expect(ctx.state).toBe("normal");
  });

  it("silenciar buzzer por 5 min e expirar", () => {
    const ctx = createMachine();
    silence(ctx, 1_000_000);
    expect(isSilenced(ctx, 1_000_000 + 4 * 60_000)).toBe(true);
    expect(isSilenced(ctx, 1_000_000 + 6 * 60_000)).toBe(false);
  });
});
