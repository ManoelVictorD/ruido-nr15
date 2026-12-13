/**
 * ruido-nr15 — testes da matemática NR-15.
 *
 * Os valores esperados vêm da tabela do Anexo 1 da NR-15 (ver docs/nr15.md).
 * A fórmula T = 480 / 2^((L-85)/5) reproduz a tabela com erro < 1% nos
 * pontos tabelados — o teste confere a tabela inteira contra a fórmula.
 */
import { describe, expect, it } from "vitest";
import {
  allowedTimeMinutes,
  classifyLevel,
  doseForExposure,
  isProhibitedLevel,
  leq,
  minutesRemaining,
  nen,
  NR15_TABLE,
  totalDose,
} from "./nr15.js";

describe("allowedTimeMinutes — tabela do Anexo 1 da NR-15", () => {
  it("reproduz todos os pontos da tabela (erro < 1,5%)", () => {
    for (const { levelDb, maxMinutes } of NR15_TABLE) {
      const calc = allowedTimeMinutes(levelDb);
      const err = Math.abs(calc - maxMinutes) / maxMinutes;
      expect(err, `nível ${levelDb} dB(A)`).toBeLessThan(0.015);
    }
  });

  it("pontos de referência exatos", () => {
    expect(allowedTimeMinutes(85)).toBeCloseTo(480, 6);
    expect(allowedTimeMinutes(90)).toBeCloseTo(240, 6);
    expect(allowedTimeMinutes(95)).toBeCloseTo(120, 6);
    expect(allowedTimeMinutes(100)).toBeCloseTo(60, 6);
    expect(allowedTimeMinutes(105)).toBeCloseTo(30, 6);
    expect(allowedTimeMinutes(110)).toBeCloseTo(15, 6);
  });

  it("abaixo de 85 dB(A): sem limite (infinito)", () => {
    expect(allowedTimeMinutes(84.9)).toBe(Number.POSITIVE_INFINITY);
    expect(allowedTimeMinutes(70)).toBe(Number.POSITIVE_INFINITY);
  });

  it("acima de 115 dB(A): exposição não permitida (0 min)", () => {
    expect(allowedTimeMinutes(115.1)).toBe(0);
    expect(allowedTimeMinutes(120)).toBe(0);
  });

  it("entrada inválida não quebra", () => {
    expect(allowedTimeMinutes(Number.NaN)).toBe(0);
    expect(allowedTimeMinutes(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe("dose", () => {
  it("8 h a 85 dB(A) = 100% (o limite exato)", () => {
    expect(doseForExposure(85, 480)).toBeCloseTo(100, 6);
  });

  it("4 h a 90 dB(A) = 100%", () => {
    expect(doseForExposure(90, 240)).toBeCloseTo(100, 6);
  });

  it("2 h a 90 dB(A) = 50%", () => {
    expect(doseForExposure(90, 120)).toBeCloseTo(50, 6);
  });

  it("abaixo do limite não acumula dose", () => {
    expect(doseForExposure(80, 480)).toBe(0);
    expect(doseForExposure(60, 480)).toBe(0);
  });

  it("acima de 115 dB(A): dose com teto tabelado (115 → 7 min), nunca infinita", () => {
    // 7 min a 118 dB acumulam como 7 min a 115 = 100%; 1 s de pico é ~0,24%.
    expect(doseForExposure(118, 7)).toBeCloseTo(100, 6);
    expect(doseForExposure(116, 1 / 60)).toBeCloseTo(100 / (7 * 60), 6);
    expect(Number.isFinite(doseForExposure(130, 480))).toBe(true);
    expect(isProhibitedLevel(115.1)).toBe(true);
    expect(isProhibitedLevel(115)).toBe(false);
  });

  it("dose total soma as faixas", () => {
    // 4 h a 85 + 2 h a 90 = 50% + 50% = 100%
    expect(
      totalDose([
        { levelDb: 85, minutes: 240 },
        { levelDb: 90, minutes: 120 },
      ]),
    ).toBeCloseTo(100, 6);
  });

  it("dose total com faixa proibida é finita (teto em 115) — proibição é flag à parte", () => {
    const dose = totalDose([
      { levelDb: 85, minutes: 60 },
      { levelDb: 120, minutes: 1 },
    ]);
    expect(Number.isFinite(dose)).toBe(true);
    expect(dose).toBeCloseTo(60 / 480 * 100 + 1 / 7 * 100, 6);
    expect(isProhibitedLevel(120)).toBe(true);
  });

  it("tempo zero não acumula", () => {
    expect(doseForExposure(95, 0)).toBe(0);
    expect(totalDose([])).toBe(0);
  });
});

describe("leq e NEN", () => {
  it("Leq de nível constante é o próprio nível", () => {
    expect(leq([85, 85, 85, 85])).toBeCloseTo(85, 6);
  });

  it("Leq é média energética: 80 + 90 dB = 87,4 dB (não 85)", () => {
    // 10*log10((10^8 + 10^9)/2) = 87,41
    expect(leq([80, 90])).toBeCloseTo(87.41, 1);
  });

  it("Leq vazio ou inválido retorna null", () => {
    expect(leq([])).toBeNull();
    expect(leq([85, Number.NaN])).toBeNull();
  });

  it("NEN de 8 h a 85 dB(A) é 85 dB(A)", () => {
    expect(nen([{ levelDb: 85, minutes: 480 }])).toBeCloseTo(85, 6);
  });

  it("NEN de 4 h a 90 dB(A) (resto em silêncio) é 87 dB(A)", () => {
    // 10*log10(0,5 × 10^9) = 86,99
    expect(nen([{ levelDb: 90, minutes: 240 }])).toBeCloseTo(86.99, 1);
  });

  it("NEN sem exposição retorna null", () => {
    expect(nen([])).toBeNull();
    expect(nen([{ levelDb: 85, minutes: 0 }])).toBeNull();
  });
});

describe("minutesRemaining", () => {
  it("sem dose, o tempo restante é o tempo máximo do nível", () => {
    expect(minutesRemaining(90, 0)).toBeCloseTo(240, 6);
  });

  it("com 50% de dose a 90 dB(A), restam 2 h", () => {
    expect(minutesRemaining(90, 50)).toBeCloseTo(120, 6);
  });

  it("dose ≥ 100%: tempo restante zero", () => {
    expect(minutesRemaining(90, 100)).toBe(0);
    expect(minutesRemaining(90, 130)).toBe(0);
  });

  it("abaixo do limite: sem limite prático (null)", () => {
    expect(minutesRemaining(80, 10)).toBeNull();
  });
});

describe("classifyLevel", () => {
  it("classifica as faixas", () => {
    expect(classifyLevel(50)).toBe("silencio");
    expect(classifyLevel(70)).toBe("normal");
    expect(classifyLevel(80)).toBe("acao");
    expect(classifyLevel(84.9)).toBe("acao");
    expect(classifyLevel(85)).toBe("alerta");
    expect(classifyLevel(89.9)).toBe("alerta");
    expect(classifyLevel(90)).toBe("critico");
    expect(classifyLevel(115)).toBe("critico");
  });
});
