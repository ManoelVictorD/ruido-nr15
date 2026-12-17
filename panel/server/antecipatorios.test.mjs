// Testes antecipatórios (A109): metamórfico + diferencial painel×simulador (tabela NR-15).
import assert from "node:assert/strict";
import { test } from "node:test";
import { allowedTimeMinutes, doseForExposure, leq, NR15_TABLE } from "./nr15.mjs";

test("metamórfico: +5 dB metade do tempo permitido; dose dobra com o tempo", () => {
  for (const nivel of [85, 90, 95, 100]) {
    assert.ok(Math.abs(allowedTimeMinutes(nivel + 5) * 2 - allowedTimeMinutes(nivel)) <= 1);
    assert.ok(Math.abs(doseForExposure(nivel, 120) - 2 * doseForExposure(nivel, 60)) < 0.01);
  }
});
test("diferencial/golden: tabela NR-15 oficial confere ponto a ponto", () => {
  for (const [levelDb, maxMinutes] of NR15_TABLE)
    assert.ok(Math.abs(allowedTimeMinutes(levelDb) - maxMinutes) <= Math.max(1, maxMinutes * 0.02), `${levelDb}dB`);
  assert.equal(Math.round(leq([85, 85])), 85);
});
