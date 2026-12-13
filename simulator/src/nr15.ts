/**
 * ruido-nr15 — matemática da dose de ruído (NR-15, Anexo 1) e NEN (NHO-01).
 *
 * Funções puras, sem I/O: a MESMA lógica vive no firmware C++ (firmware/src/noise.cpp)
 * e no simulador. Qualquer mudança aqui precisa ser espelhada lá (e vice-versa).
 *
 * NR-15, Anexo 1 — limites de tolerância para ruído contínuo ou intermitente:
 * o tempo máximo de exposição diária cai pela metade a cada +5 dB(A) acima de
 * 85 dB(A) (taxa de troca de 5 dB). A fórmula abaixo reproduz a tabela do Anexo 1:
 *   85 dB(A) → 8 h · 90 → 4 h · 95 → 2 h · 100 → 1 h · 105 → 30 min · 110 → 15 min
 *   115 → 7 min (a fórmula dá 7,5 min; a tabela arredonda para 7 — usamos 7,5
 *   no cálculo e exibimos o valor da tabela no relatório).
 * Acima de 115 dB(A) a exposição NÃO é permitida sem proteção adequada (NR-15).
 * Para a DOSE acumulada, o nível é limitado (teto) ao último ponto da tabela
 * (115 dB(A) → 7 min): um pico de 1 s acima de 115 gera um evento de pico e
 * uma dose parcial pequena — nunca dose infinita travada em 100% pelo turno.
 * Quem declara a não-conformidade é a flag de nível proibido
 * (isProhibitedLevel), não uma dose infinita. Os níveis medidos pelo sensor
 * são estimativas em dB SEM ponderação A (sem filtro A) — ver docs/calibracao.md;
 * "dB(A)" neste arquivo refere-se aos limites normativos da NR-15.
 *
 * Dose: D(%) = 100 × Σ (Ci / Ti), onde Ci é o tempo real no nível i e Ti o
 * tempo máximo permitido naquele nível. Dose ≥ 100% = limite ultrapassado.
 *
 * NEN (Nível de Exposição Normalizado, NHO-01/Fundacentro): nível equivalente
 * da jornada normalizado para 8 h:
 *   NEN = 10 × log10( Σ (ti / 480) × 10^(Li/10) ), com ti em minutos.
 *
 * Nível de ação: 80 dB(A) (NR-09) — acima dele, ações preventivas.
 *
 * RESSALVA: estes cálculos são a matemática da norma aplicada a leituras de um
 * sensor caseiro (MAX9814). NÃO é medição certificada — ver README.
 */

export const LIMIT_DB = 85; // limite para 8 h de exposição (NR-15, Anexo 1)
export const ACTION_LEVEL_DB = 80; // nível de ação (NR-09)
export const MAX_PERMITTED_DB = 115; // acima disto, exposição não permitida
export const SHIFT_MINUTES = 480; // jornada de referência: 8 h
export const EXCHANGE_RATE_DB = 5; // taxa de troca: +5 dB dobra a dose

/** Tempo máximo de exposição diária (minutos) para um nível L em dB(A).
 *
 * Usa a tabela do Anexo 1 da NR-15 como referência legal (não a fórmula
 * pura de taxa de troca, que diverge até ~7% em alguns pontos — a tabela
 * arredonda para durações "redondas"). Entre dois pontos da tabela, interpola
 * log-linearmente (a curva é exponencial em L, então interpolar log(T) é o
 * comportamento correto). */
export function allowedTimeMinutes(levelDb: number): number {
  if (!Number.isFinite(levelDb)) return 0;
  if (levelDb < LIMIT_DB) return Number.POSITIVE_INFINITY;
  if (levelDb > MAX_PERMITTED_DB) return 0;
  const table = NR15_TABLE;
  for (let i = 0; i < table.length; i++) {
    if (levelDb === table[i].levelDb) return table[i].maxMinutes;
    if (levelDb < table[i].levelDb) {
      const prev = table[i - 1];
      const next = table[i];
      const frac = (levelDb - prev.levelDb) / (next.levelDb - prev.levelDb);
      const logT =
        Math.log10(prev.maxMinutes) +
        frac * (Math.log10(next.maxMinutes) - Math.log10(prev.maxMinutes));
      return 10 ** logT;
    }
  }
  return table[table.length - 1].maxMinutes; // nível 115
}

/**
 * Dose parcial (%) de `minutes` minutos a um nível constante.
 * Ex.: 240 min a 90 dB(A) = 100% (o limite exato da jornada).
 */
export function doseForExposure(levelDb: number, minutes: number): number {
  if (minutes <= 0 || !Number.isFinite(levelDb)) return 0;
  // Teto tabelado: acima de 115 dB(A) a dose acumula como se fosse 115
  // (7 min) — finita e proporcional ao tempo. A proibição em si é sinalizada
  // por isProhibitedLevel/evento de pico, não por dose infinita.
  const allowed = allowedTimeMinutes(Math.min(levelDb, MAX_PERMITTED_DB));
  if (!Number.isFinite(allowed) || allowed <= 0) return 0; // abaixo do limite
  return (minutes / allowed) * 100;
}

/** Nível acima do máximo permitido pela NR-15 (> 115 dB(A)): nunca conforme. */
export function isProhibitedLevel(levelDb: number): boolean {
  return Number.isFinite(levelDb) && levelDb > MAX_PERMITTED_DB;
}

/** Dose total (%) a partir de faixas de exposição {nível, minutos}. */
export function totalDose(bands: Array<{ levelDb: number; minutes: number }>): number {
  // Soma finita (dose com teto em 115 dB(A)); faixa proibida não vira
  // infinito — a não-conformidade vem de isProhibitedLevel no relatório.
  let dose = 0;
  for (const band of bands) dose += doseForExposure(band.levelDb, band.minutes);
  return dose;
}

/**
 * Nível equivalente (Leq) de uma série de níveis instantâneos em dB(A):
 * média energética, não aritmética.
 */
export function leq(levelsDb: number[]): number | null {
  if (levelsDb.length === 0) return null;
  let sum = 0;
  for (const level of levelsDb) {
    if (!Number.isFinite(level)) return null;
    sum += 10 ** (level / 10);
  }
  return 10 * Math.log10(sum / levelsDb.length);
}

/**
 * NEN (dB(A)) a partir de faixas de exposição {nível, minutos}.
 * null quando não há exposição registrada.
 */
export function nen(bands: Array<{ levelDb: number; minutes: number }>): number | null {
  if (bands.length === 0) return null;
  let energy = 0;
  for (const band of bands) {
    if (!Number.isFinite(band.levelDb) || band.minutes <= 0) continue;
    energy += (band.minutes / SHIFT_MINUTES) * 10 ** (band.levelDb / 10);
  }
  if (energy <= 0) return null;
  return 10 * Math.log10(energy);
}

/** Tempo restante (min) no nível atual antes de atingir 100% de dose. */
export function minutesRemaining(levelDb: number, dosePct: number): number | null {
  if (dosePct >= 100) return 0;
  const allowed = allowedTimeMinutes(levelDb);
  if (!Number.isFinite(allowed)) return null; // sem limite prático
  if (allowed === 0) return 0;
  return Math.max(0, allowed * (1 - dosePct / 100));
}

export type NoiseBand = "silencio" | "normal" | "acao" | "alerta" | "critico";

/** Faixa de um nível instantâneo (para cores e rótulos do painel). */
export function classifyLevel(levelDb: number): NoiseBand {
  if (levelDb < ACTION_LEVEL_DB) return levelDb < 55 ? "silencio" : "normal";
  if (levelDb < LIMIT_DB) return "acao";
  if (levelDb < 90) return "alerta";
  return "critico";
}

/** Tabela do Anexo 1 da NR-15 (para o relatório e para os testes). */
export const NR15_TABLE: Array<{ levelDb: number; maxMinutes: number }> = [
  { levelDb: 85, maxMinutes: 480 },
  { levelDb: 86, maxMinutes: 420 },
  { levelDb: 87, maxMinutes: 360 },
  { levelDb: 88, maxMinutes: 300 },
  { levelDb: 89, maxMinutes: 270 },
  { levelDb: 90, maxMinutes: 240 },
  { levelDb: 91, maxMinutes: 210 },
  { levelDb: 92, maxMinutes: 180 },
  { levelDb: 93, maxMinutes: 160 },
  { levelDb: 94, maxMinutes: 135 },
  { levelDb: 95, maxMinutes: 120 },
  { levelDb: 96, maxMinutes: 105 },
  { levelDb: 98, maxMinutes: 75 },
  { levelDb: 100, maxMinutes: 60 },
  { levelDb: 102, maxMinutes: 45 },
  { levelDb: 104, maxMinutes: 35 },
  { levelDb: 105, maxMinutes: 30 },
  { levelDb: 106, maxMinutes: 25 },
  { levelDb: 108, maxMinutes: 20 },
  { levelDb: 110, maxMinutes: 15 },
  { levelDb: 112, maxMinutes: 10 },
  { levelDb: 114, maxMinutes: 8 },
  { levelDb: 115, maxMinutes: 7 },
];
