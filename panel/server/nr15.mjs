/**
 * nr15.mjs — matemática NR-15 + validação de broker do painel
 * (extraído de server.mjs na elevação onda 7, 16/12/2026, piso A89:
 * nenhum arquivo acima de 800 linhas; comportamento idêntico,
 * server.mjs re-exporta maskBrokerUrl/validateBrokerUrl).
 */
/**
 * URL do broker mascarada para log: só protocolo + host + porta.
 * Nunca devolve usuário/senha/caminho/query (credencial não vai para log).
 */
export function maskBrokerUrl(url) {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.hostname}${u.port ? `:${u.port}` : ""}`;
  } catch {
    return "(broker configurado)";
  }
}

export const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

/**
 * MQTT no padrão seguro (ESP-09): mqtts:// (TLS) é o padrão; texto
 * claro só na bancada loopback explícita e SEM credencial na URL
 * (credencial real nunca viaja em claro). Fora do loopback, mqtts://
 * obrigatório, como o firmware já faz. Erro ou null se aceitável.
 */
export function validateBrokerUrl(url) {
  let u;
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

export function isLoopbackIp(ip) {
  return ip === "::1" || ip === "::ffff:127.0.0.1" || (typeof ip === "string" && ip.startsWith("127."));
}

// --- matemática NR-15 (espelho de simulator/src/nr15.ts) ---
export const NR15_TABLE = [
  [85, 480], [86, 420], [87, 360], [88, 300], [89, 270], [90, 240],
  [91, 210], [92, 180], [93, 160], [94, 135], [95, 120], [96, 105],
  [98, 75], [100, 60], [102, 45], [104, 35], [105, 30], [106, 25],
  [108, 20], [110, 15], [112, 10], [114, 8], [115, 7],
];

export function allowedTimeMinutes(levelDb) {
  if (!Number.isFinite(levelDb)) return 0;
  if (levelDb < 85) return Number.POSITIVE_INFINITY;
  if (levelDb > 115) return 0;
  for (let i = 0; i < NR15_TABLE.length; i++) {
    if (levelDb === NR15_TABLE[i][0]) return NR15_TABLE[i][1];
    if (levelDb < NR15_TABLE[i][0]) {
      const [l0, t0] = NR15_TABLE[i - 1];
      const [l1, t1] = NR15_TABLE[i];
      const frac = (levelDb - l0) / (l1 - l0);
      return 10 ** (Math.log10(t0) + frac * (Math.log10(t1) - Math.log10(t0)));
    }
  }
  return 7;
}

/** Dose (%) de `minutes` no nível, com teto tabelado em 115 dB (7 min):
 * pico acima de 115 acumula dose finita e proporcional — nunca infinita. */
export function doseForExposure(levelDb, minutes) {
  if (minutes <= 0 || !Number.isFinite(levelDb)) return 0;
  const allowed = allowedTimeMinutes(Math.min(levelDb, 115));
  if (!Number.isFinite(allowed) || allowed <= 0) return 0;
  return (minutes / allowed) * 100;
}

export function isProhibitedLevel(levelDb) {
  return Number.isFinite(levelDb) && levelDb > 115;
}

export function scenarioLevel(scenario, tick) {
  switch (scenario) {
    case "escritorio":
      return 54 + 4 * Math.sin(tick / 6) + (tick % 5);
    case "fabrica":
      return 88 + 2 * Math.sin(tick / 4) + ((tick * 7) % 3);
    case "pico": {
      const impact = tick % 7 === 0 ? 24 + (tick % 3) : 0;
      return 85 + 2 * Math.sin(tick / 3) + impact;
    }
    default:
      return null;
  }
}

export function leq(levels) {
  if (levels.length === 0) return null;
  return 10 * Math.log10(levels.reduce((s, l) => s + 10 ** (l / 10), 0) / levels.length);
}
