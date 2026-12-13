/**
 * ruido-nr15 — máquina de estados (espelho do firmware: firmware/src/state.cpp).
 *
 * Estados:
 *   normal   — nível < 80 dB(A) (abaixo do nível de ação)
 *   atencao  — 80–84,9 dB(A): nível de ação (NR-09) — ações preventivas
 *   alerta   — 85–89,9 dB(A): acima do limite de 8 h — dose acumulando
 *   critico  — ≥ 90 dB(A) sustentado OU dose ≥ 100% — limite ultrapassado
 *   falha    — sensor fora da faixa (desconectado/travado) — fail-safe
 *
 * Regras de segurança:
 * - Sustentar 10 s antes de subir de estado (evita alarme por pico isolado).
 * - Histerese de 3 dB na descida (evita piscar entre estados).
 * - `critico` por dose é TRAVADO: só sai com `resetar_dose` (comando do painel).
 * - `falha` nunca é confundida com "normal": sensor ruim = estado de falha.
 */
import { ACTION_LEVEL_DB, LIMIT_DB } from "./nr15.js";

export type NoiseState = "normal" | "atencao" | "alerta" | "critico" | "falha";

export interface MachineContext {
  state: NoiseState;
  /** Segundos contínuos mirando o MESMO estado-alvo (sustain de 10 s). */
  sustainSeconds: number;
  /** Estado-alvo do sustain em andamento; trocar de alvo zera a contagem. */
  sustainTarget: NoiseState | null;
  /** Crítico travado por dose ≥ 100% (só sai com reset). */
  doseLatched: boolean;
  /** Buzzer silenciado até este instante (ms). */
  silencedUntilMs: number;
}

export const SUSTAIN_SECONDS = 10;
export const HYSTERESIS_DB = 3;

export function createMachine(): MachineContext {
  return { state: "normal", sustainSeconds: 0, sustainTarget: null, doseLatched: false, silencedUntilMs: 0 };
}

/** Nível que dispara cada estado (antes da histerese). */
function targetState(levelDb: number, dosePct: number): NoiseState {
  if (dosePct >= 100) return "critico";
  if (levelDb >= 90) return "critico";
  if (levelDb >= LIMIT_DB) return "alerta";
  if (levelDb >= ACTION_LEVEL_DB) return "atencao";
  return "normal";
}

const RANK: Record<NoiseState, number> = {
  normal: 0,
  atencao: 1,
  alerta: 2,
  critico: 3,
  falha: 4,
};

/**
 * Um passo de 1 s da máquina. `sensorOk=false` força `falha` imediatamente.
 * Retorna o estado resultante.
 */
export function step(
  ctx: MachineContext,
  levelDb: number,
  dosePct: number,
  sensorOk: boolean,
): NoiseState {
  if (!sensorOk) {
    ctx.state = "falha";
    ctx.sustainSeconds = 0;
    ctx.sustainTarget = null;
    return ctx.state;
  }
  if (ctx.state === "falha") {
    // Sensor voltou: recomeça do normal (a dose acumulada não se perde).
    ctx.state = "normal";
    ctx.sustainSeconds = 0;
    ctx.sustainTarget = null;
  }
  if (ctx.doseLatched) {
    ctx.state = "critico";
    return ctx.state;
  }
  if (dosePct >= 100) {
    ctx.doseLatched = true;
    ctx.state = "critico";
    return ctx.state;
  }

  const target = targetState(levelDb, dosePct);
  if (RANK[target] > RANK[ctx.state]) {
    // Subida: exige sustain contínuo mirando o MESMO alvo. Misturar alvos
    // (ex.: 9 s em critico + 1 s em alerta) não conta como sustain de nenhum.
    if (ctx.sustainTarget !== target) {
      ctx.sustainTarget = target;
      ctx.sustainSeconds = 1;
    } else {
      ctx.sustainSeconds += 1;
    }
    if (ctx.sustainSeconds >= SUSTAIN_SECONDS) {
      ctx.state = target;
      ctx.sustainSeconds = 0;
      ctx.sustainTarget = null;
    }
    return ctx.state;
  }
  if (RANK[target] < RANK[ctx.state]) {
    // Descida: exige nível 3 dB abaixo do limiar do estado atual.
    const exitLevel =
      ctx.state === "critico" ? 90 - HYSTERESIS_DB
      : ctx.state === "alerta" ? LIMIT_DB - HYSTERESIS_DB
      : ACTION_LEVEL_DB - HYSTERESIS_DB;
    if (levelDb < exitLevel) {
      ctx.state = target;
    }
    ctx.sustainSeconds = 0;
    ctx.sustainTarget = null;
    return ctx.state;
  }
  ctx.sustainSeconds = 0;
  ctx.sustainTarget = null;
  return ctx.state;
}

/** Silencia o buzzer por `minutes` minutos (padrão: 5). */
export function silence(ctx: MachineContext, nowMs: number, minutes = 5): void {
  ctx.silencedUntilMs = nowMs + minutes * 60_000;
}

export function isSilenced(ctx: MachineContext, nowMs: number): boolean {
  return nowMs < ctx.silencedUntilMs;
}

/** Zera a dose acumulada e destrava o crítico por dose. */
export function resetDose(ctx: MachineContext): void {
  ctx.doseLatched = false;
  if (ctx.state === "critico") ctx.state = "alerta";
  ctx.sustainSeconds = 0;
  ctx.sustainTarget = null;
}
