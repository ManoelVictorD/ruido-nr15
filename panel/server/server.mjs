/**
 * ruido-nr15 — painel web (Fastify).
 *
 * - Assina ruido-nr15/telemetria (retain) e ruido-nr15/eventos no Mosquitto.
 * - SEM broker, roda em MODO DEMONSTRAÇÃO: um sensor virtual embutido (mesma
 *   matemática NR-15 do simulador TS e do firmware) alimenta o painel — o
 *   painel abre e funciona no navegador sem nada instalado. O cenário pode
 *   ser trocado na interface (escritório / fábrica / pico / falha).
 * - API: GET /api/health, GET /api/state, GET /api/history, GET /api/events,
 *   GET /api/report?format=html|csv|json, POST /api/command {acao, valor}.
 * - Eventos persistidos em data/events.json (append-only, local, sem nuvem).
 * - Nenhum dado pessoal é registrado; eventos só têm metadados.
 *
 * Segurança (baseline A7/A8/A9/A10/A20):
 * - Headers de segurança em toda resposta (CSP restritiva sem unsafe-inline,
 *   nosniff, frame-ancestors 'none', Permissions-Policy restritiva).
 * - bodyLimit 1 MB; connectionTimeout 30 s; erros genéricos sem stack trace.
 * - Toda entrada validada (ação em allowlist, cenário em allowlist, telemetria
 *   MQTT validada por tipo/faixa — estado fora da allowlist é descartado).
 * - O painel escuta só em 127.0.0.1 por padrão (HOST=127.0.0.1). Comando
 *   (POST /api/command) só é aceito de loopback ou com o token PANEL_TOKEN
 *   (header x-panel-token), com rate-limit e checagem de Origin — no Docker
 *   (HOST=0.0.0.0 no contêiner) configure PANEL_TOKEN. Ver THREAT-MODEL.md.
 * - /api/health e os logs NUNCA expõem a URL do broker (pode conter
 *   credencial): só "broker configurado: sim/não" e host mascarado no log.
 * - Níveis exibidos são dB estimados SEM ponderação A (o MAX9814 não tem
 *   filtro A); "dB(A)" só aparece nos limites normativos da NR-15. O campo
 *   de telemetria `db_a` mantém o nome por compatibilidade de contrato.
 * - Dados de eventos: RUIDO_NR15_DATA_DIR (padrão: panel/data). Os testes
 *   usam um diretório temporário para não tocar nos dados reais.
 */
import { createRequire } from "node:module";
import { timingSafeEqual } from "node:crypto";
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import rateLimit from "@fastify/rate-limit";

const require = createRequire(import.meta.url);
const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const DATA_DIR = process.env.RUIDO_NR15_DATA_DIR ?? join(ROOT, "data");
const EVENTS_FILE = join(DATA_DIR, "events.json");

const BROKER = process.env.MQTT_BROKER ?? "";
const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? "127.0.0.1";

const VALID_ACTIONS = new Set(["silenciar", "resetar_dose", "cenario"]);
const SCENARIOS = ["escritorio", "fabrica", "pico", "sensor-fault"];
const SCENARIO_LABEL = {
  escritorio: "Escritório (50–60 dB estimados)",
  fabrica: "Chão de fábrica (85–92 dB estimados)",
  pico: "Impactos / prensa (picos 105–112 dB estimados)",
  "sensor-fault": "Sensor desconectado (falha)",
};

/** Tetos de entrada/persistência (flood MQTT não vira DoS de disco/CPU). */
const MAX_MQTT_PAYLOAD_BYTES = 4096;
const HISTORY_MAX = 300;
const EVENTS_MAX = 500;
const EVENTS_FILE_MAX_BYTES = 1_000_000;
const MQTT_EVENTS_PER_MINUTE = 120;
const VALID_EVENT_TYPES = new Set(["estado", "buzzer", "comando", "cenario", "pico"]);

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

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

/**
 * MQTT em texto claro só no loopback (A62): fora dele, credencial,
 * telemetria e comando exigiriam TLS — mqtts:// obrigatório, como o
 * firmware já faz. Devolve mensagem de erro ou null se a URL é aceitável.
 */
export function validateBrokerUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return "MQTT_BROKER inválido (URL não reconhecida)";
  }
  if (u.protocol === "mqtts:") return null;
  if (u.protocol === "mqtt:" && LOOPBACK_HOSTS.has(u.hostname)) return null;
  if (u.protocol === "mqtt:") {
    return "MQTT_BROKER em texto claro fora do loopback é recusado: use mqtts:// (TLS) para broker na rede";
  }
  return "MQTT_BROKER deve usar mqtt:// (só loopback) ou mqtts://";
}

function isLoopbackIp(ip) {
  return ip === "::1" || ip === "::ffff:127.0.0.1" || (typeof ip === "string" && ip.startsWith("127."));
}

// --- matemática NR-15 (espelho de simulator/src/nr15.ts) ---
const NR15_TABLE = [
  [85, 480], [86, 420], [87, 360], [88, 300], [89, 270], [90, 240],
  [91, 210], [92, 180], [93, 160], [94, 135], [95, 120], [96, 105],
  [98, 75], [100, 60], [102, 45], [104, 35], [105, 30], [106, 25],
  [108, 20], [110, 15], [112, 10], [114, 8], [115, 7],
];

function allowedTimeMinutes(levelDb) {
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
function doseForExposure(levelDb, minutes) {
  if (minutes <= 0 || !Number.isFinite(levelDb)) return 0;
  const allowed = allowedTimeMinutes(Math.min(levelDb, 115));
  if (!Number.isFinite(allowed) || allowed <= 0) return 0;
  return (minutes / allowed) * 100;
}

function isProhibitedLevel(levelDb) {
  return Number.isFinite(levelDb) && levelDb > 115;
}

function scenarioLevel(scenario, tick) {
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

function leq(levels) {
  if (levels.length === 0) return null;
  return 10 * Math.log10(levels.reduce((s, l) => s + 10 ** (l / 10), 0) / levels.length);
}

export function createServer({
  mqttClient = null,
  clock = () => new Date(),
  demo = true,
  panelToken = process.env.PANEL_TOKEN ?? "",
  commandRateLimit = 20,
  allowedHosts = (process.env.PANEL_ALLOWED_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean),
} = {}) {
  const app = Fastify({ logger: false, bodyLimit: 1_000_000, connectionTimeout: 30_000 });
  // Rate-limit (A8/B8): plugin oficial, aplicado por rota (global: false);
  // POST /api/command declara o teto em config.rateLimit.
  app.register(rateLimit, { global: false });

  // Allowlist de Host/Origin (A55, anti-DNS-rebinding): comparar Origin
  // com Host não basta — no rebinding os dois são o nome do atacante.
  // Host (e Origin, se presente) precisam estar na allowlist: loopback
  // por padrão; LAN/Docker declara os nomes em PANEL_ALLOWED_HOSTS.
  const hostAllowlist = new Set([...LOOPBACK_HOSTS, ...allowedHosts]);
  const hostnameOf = (value) => {
    if (typeof value !== "string" || !value) return null;
    try {
      return new URL(`http://${value}`).hostname.toLowerCase();
    } catch {
      return null;
    }
  };
  app.addHook("onRequest", async (req, reply) => {
    const host = hostnameOf(req.headers.host);
    if (!host || !hostAllowlist.has(host)) {
      return reply.code(403).send({ error: "host não permitido" });
    }
    const origin = req.headers.origin;
    if (typeof origin === "string" && origin) {
      let originHost = null;
      try {
        originHost = new URL(origin).hostname.toLowerCase();
      } catch {
        originHost = null;
      }
      if (!originHost || !hostAllowlist.has(originHost)) {
        return reply.code(403).send({ error: "origem não permitida" });
      }
    }
  });

  // Headers de segurança (A7) em toda resposta.
  app.addHook("onRequest", async (_req, reply) => {
    reply.header("Content-Security-Policy", "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("X-Frame-Options", "DENY");
    reply.header("Referrer-Policy", "no-referrer");
    reply.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    reply.header("Cross-Origin-Opener-Policy", "same-origin");
  });

  // Erro genérico, sem vazar detalhe interno (A8). Erro de cliente (4xx)
  // mantém o status; erro de servidor vira 500 genérico.
  app.setErrorHandler((err, _req, reply) => {
    const status = err.statusCode && err.statusCode >= 400 && err.statusCode < 500 ? err.statusCode : 500;
    reply.code(status).send({ error: status === 500 ? "erro interno" : "requisição inválida" });
  });

  let lastTelemetry = null;
  let history = [];
  let events = [];
  let demoScenario = "fabrica";
  let demoTick = 0;
  let demoDose = 0;
  let demoEnergy = 0;
  let demoLeqWindow = [];
  let demoState = "normal";
  let demoSustain = 0;
  let demoSustainTarget = null;
  let demoPeakAbove115 = false;
  let demoLatched = false;
  let demoSilencedUntil = 0;
  let demoTimer = null;

  // Evento vindo de fora (arquivo ou MQTT) só entra sanitizado: tipo em
  // allowlist, detalhe string limitada, ts ISO válido — nada de campo livre
  // persistido nem de detalhe não-string quebrando a interface.
  function sanitizeEvent(raw) {
    if (!raw || typeof raw !== "object") return null;
    if (!VALID_EVENT_TYPES.has(raw.tipo)) return null;
    const detalhe = typeof raw.detalhe === "string" ? raw.detalhe.slice(0, 500) : "";
    let ts = clock().toISOString();
    if (typeof raw.ts === "string" && raw.ts.length <= 40) {
      const parsed = Date.parse(raw.ts);
      // ts muito fora do relógio do painel (passado/futuro absurdo) é trocado
      // pelo instante de recebimento — o painel não aceita relógio alheio.
      if (Number.isFinite(parsed) && Math.abs(parsed - clock().getTime()) <= 7 * 24 * 3600_000) {
        ts = new Date(parsed).toISOString();
      }
    }
    return { tipo: raw.tipo, detalhe, ts };
  }

  // Leitura por um único fd (open+fstat+read no mesmo descritor): sem
  // janela TOCTOU entre checar o tamanho e ler (CodeQL js/file-system-race).
  try {
    const fd = openSync(EVENTS_FILE, "r");
    try {
      if (fstatSync(fd).size <= EVENTS_FILE_MAX_BYTES) {
        const parsed = JSON.parse(readFileSync(fd, "utf-8"));
        if (Array.isArray(parsed)) {
          events = parsed.map(sanitizeEvent).filter(Boolean).slice(-EVENTS_MAX);
        }
      }
    } finally {
      closeSync(fd);
    }
  } catch {
    events = [];
  }

  // Persistência atômica e agrupada (batched): escreve em arquivo temporário
  // e renomeia por cima — nunca deixa events.json truncado no meio de um
  // flood — e no máximo uma escrita a cada 250 ms, não uma por evento.
  let persistTimer = null;
  function flushEvents() {
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = null;
    try {
      mkdirSync(DATA_DIR, { recursive: true });
      const tmp = `${EVENTS_FILE}.tmp-${process.pid}`;
      writeFileSync(tmp, JSON.stringify(events.slice(-EVENTS_MAX), null, 2));
      renameSync(tmp, EVENTS_FILE);
    } catch {
      // Persistência é best-effort: o painel continua sem ela.
    }
  }
  function persistEvents() {
    if (persistTimer) return;
    persistTimer = setTimeout(() => {
      persistTimer = null;
      flushEvents();
    }, 250);
    persistTimer.unref?.();
  }

  function addEvent(tipo, detalhe) {
    const ev = sanitizeEvent({ tipo, detalhe: String(detalhe), ts: clock().toISOString() });
    if (!ev) return null;
    events.push(ev);
    if (events.length > EVENTS_MAX) events = events.slice(-EVENTS_MAX);
    persistEvents();
    return ev;
  }

  // Estados válidos (allowlist). Telemetria com estado fora da lista é
  // descartada — o valor vai parar no relatório HTML e nunca pode ser texto
  // livre (A9/A10: validação de entrada + nada de HTML injetado).
  const VALID_STATES = new Set(["normal", "atencao", "alerta", "critico", "falha"]);

  /** Escape para interpolar string em HTML (relatório). */
  function escapeHtml(value) {
    return String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  // Telemetria sanitizada por allowlist de campos. Contrato real:
  // - firmware (ESP32) NÃO envia `cenario` e envia `ts` numérico (millis de
  //   uptime, não epoch) e sentinelas -1 (db_a/leq_1min/nen_db/
  //   tempo_restante_min sem leitura/sem limite) — tudo isso é aceito e
  //   normalizado para null/ISO de recebimento;
  // - simulador/demo enviam `cenario` (allowlist quando presente) e ts ISO.
  function sanitizeTelemetry(data) {
    if (!data || typeof data !== "object" || Array.isArray(data)) return null;
    if (!VALID_STATES.has(data.estado)) return null;
    if (typeof data.dose_pct !== "number" || !Number.isFinite(data.dose_pct) || data.dose_pct < 0 || data.dose_pct > 1000) return null;
    // Número opcional com sentinela -1 do firmware → null.
    const optNum = (v, min, max) => {
      if (v === null || v === undefined || v === -1) return null;
      if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) return undefined;
      return v;
    };
    const dbA = optNum(data.db_a, 0, 130);
    const leq1 = optNum(data.leq_1min, 0, 130);
    const nen = optNum(data.nen_db, -50, 130);
    const restante = optNum(data.tempo_restante_min, 0, 100_000);
    if (dbA === undefined || leq1 === undefined || nen === undefined || restante === undefined) return null;
    let cenario = null;
    if (data.cenario !== null && data.cenario !== undefined) {
      if (!SCENARIOS.includes(data.cenario)) return null; // allowlist quando presente
      cenario = data.cenario;
    }
    let ts = clock().toISOString();
    if (typeof data.ts === "string" && data.ts.length <= 40 && Number.isFinite(Date.parse(data.ts))) {
      ts = new Date(Date.parse(data.ts)).toISOString();
    }
    // ts numérico do firmware é uptime: vale o instante de recebimento.
    return {
      db_a: dbA,
      leq_1min: leq1,
      dose_pct: data.dose_pct,
      nen_db: nen,
      tempo_restante_min: restante,
      estado: data.estado,
      cenario,
      ts,
    };
  }

  function payloadText(payload) {
    const size = typeof payload === "string" ? Buffer.byteLength(payload) : payload?.length;
    if (typeof size !== "number" || size > MAX_MQTT_PAYLOAD_BYTES) return null;
    return payload.toString();
  }

  function onTelemetry(payload) {
    try {
      const text = payloadText(payload);
      if (text === null) return; // payload acima do teto: descartado
      const clean = sanitizeTelemetry(JSON.parse(text));
      if (!clean) return; // telemetria inválida: descartada (A10)
      lastTelemetry = { ...clean, receivedAt: clock().toISOString() };
      history.push(lastTelemetry);
      if (history.length > HISTORY_MAX) history = history.slice(-HISTORY_MAX);
    } catch {
      // Telemetria malformada: ignorada, nunca quebra o painel (A10).
    }
  }

  // Rate-limit de eventos MQTT: flood não vira DoS de CPU/disco.
  let eventWindowStartMs = 0;
  let eventWindowCount = 0;
  function onEvent(payload) {
    try {
      const text = payloadText(payload);
      if (text === null) return;
      const nowMs = clock().getTime();
      if (nowMs - eventWindowStartMs >= 60_000) {
        eventWindowStartMs = nowMs;
        eventWindowCount = 0;
      }
      if (eventWindowCount >= MQTT_EVENTS_PER_MINUTE) return;
      eventWindowCount++;
      const ev = sanitizeEvent(JSON.parse(text));
      if (!ev) return;
      events.push(ev);
      if (events.length > EVENTS_MAX) events = events.slice(-EVENTS_MAX);
      persistEvents();
    } catch {
      // Evento malformado: ignorado (A10).
    }
  }

  // --- sensor virtual embutido (modo demonstração, sem broker) ---
  function demoTickOnce() {
    demoTick++;
    const now = clock().getTime();
    const level = scenarioLevel(demoScenario, demoTick);
    const sensorOk = level !== null;
    const db = sensorOk ? Math.round(level * 10) / 10 : null;

    if (sensorOk) {
      // Dose com teto tabelado em 115 dB + evento de pico por excursão:
      // 1 s acima de 115 não trava a dose em 100% pelo turno.
      demoDose += doseForExposure(db, 1 / 60);
      if (isProhibitedLevel(db)) {
        if (!demoPeakAbove115) {
          demoPeakAbove115 = true;
          addEvent("pico", `pico acima de 115 dB (estimado, sem ponderação A): ${db} dB — exposição não permitida sem proteção (NR-15)`);
        }
      } else {
        demoPeakAbove115 = false;
      }
      demoEnergy += 10 ** (db / 10);
      demoLeqWindow.push(db);
      if (demoLeqWindow.length > 60) demoLeqWindow.shift();
    }
    const dose = Math.round(demoDose * 100) / 100;
    const nen = demoEnergy > 0 ? Math.round(10 * Math.log10(demoEnergy / (480 * 60)) * 10) / 10 : null;

    // Máquina de estados simplificada (espelho de stateMachine.ts).
    let target = "normal";
    if (!sensorOk) target = "falha";
    else if (dose >= 100 || db >= 90) target = "critico";
    else if (db >= 85) target = "alerta";
    else if (db >= 80) target = "atencao";
    const rank = { normal: 0, atencao: 1, alerta: 2, critico: 3, falha: 4 };
    if (!sensorOk) {
      demoState = "falha";
      demoSustain = 0;
      demoSustainTarget = null;
    } else if (demoState === "falha") {
      demoState = "normal";
      demoSustain = 0;
      demoSustainTarget = null;
    } else if (dose >= 100) {
      demoLatched = true;
      demoState = "critico";
    } else if (demoLatched) {
      demoState = "critico";
    } else if (rank[target] > rank[demoState]) {
      // Sustain por alvo: trocar de alvo zera a contagem.
      if (demoSustainTarget !== target) {
        demoSustainTarget = target;
        demoSustain = 1;
      } else demoSustain++;
      if (demoSustain >= 10) {
        demoState = target;
        demoSustain = 0;
        demoSustainTarget = null;
      }
    } else if (rank[target] < rank[demoState]) {
      const exit = demoState === "critico" ? 87 : demoState === "alerta" ? 82 : 77;
      if (db < exit) demoState = target;
      demoSustain = 0;
      demoSustainTarget = null;
    } else {
      demoSustain = 0;
      demoSustainTarget = null;
    }

    const telemetry = {
      db_a: db,
      leq_1min: leq(demoLeqWindow),
      dose_pct: dose,
      nen_db: nen,
      tempo_restante_min:
        db === null ? null
        : dose >= 100 ? 0
        : (() => {
            const a = allowedTimeMinutes(db);
            return Number.isFinite(a) ? Math.round(a * (1 - dose / 100) * 10) / 10 : null;
          })(),
      estado: demoState,
      cenario: demoScenario,
      ts: clock().toISOString(),
    };
    onTelemetry(JSON.stringify(telemetry));
    if (demoState === "critico" && now >= demoSilencedUntil && demoTick % 30 === 0) {
      addEvent("buzzer", "buzzer ativo: nível crítico / dose acima do limite");
    }
  }

  function startDemo() {
    if (demoTimer || mqttClient) return;
    demoTimer = setInterval(demoTickOnce, 1000);
  }

  function stopDemo() {
    if (demoTimer) clearInterval(demoTimer);
    demoTimer = null;
  }

  // Assinatura MQTT (quando há cliente — o Mosquitto local).
  if (mqttClient) {
    mqttClient.on("message", (topic, payload) => {
      if (topic === "ruido-nr15/telemetria") onTelemetry(payload);
      if (topic === "ruido-nr15/eventos") onEvent(payload);
    });
    mqttClient.subscribe?.("ruido-nr15/telemetria");
    mqttClient.subscribe?.("ruido-nr15/eventos");
  } else if (demo) {
    startDemo();
  }

  // --- relatório NR-15 (agrega o histórico retido, com dt real) ---
  // Regras: dose usa o dt REAL entre amostras (firmware publica a cada 2 s,
  // demo/simulador a cada 1 s — assumir 1/s subestimaria a dose do firmware
  // pela metade), o nível EXATO da amostra (sem floor, que subestima) e o
  // teto tabelado em 115 dB. Nível acima de 115 dB NUNCA é conforme, mesmo
  // com dose acumulada baixa. A janela é rotulada com início/fim reais: o
  // histórico em memória guarda no máximo HISTORY_MAX amostras, não o turno.
  const REPORT_DT_CAP_SECONDS = 15; // lacuna maior que isto não é atribuída ao último nível
  function buildReport() {
    const samples = history
      .filter((h) => typeof h.db_a === "number")
      .map((h) => ({ db: h.db_a, atMs: Date.parse(h.receivedAt ?? h.ts) }))
      .filter((h) => Number.isFinite(h.atMs));
    const dts = samples.map((sample, i) => {
      let dt;
      if (i < samples.length - 1) dt = (samples[i + 1].atMs - sample.atMs) / 1000;
      else if (i > 0) dt = (sample.atMs - samples[i - 1].atMs) / 1000;
      else dt = 1;
      if (!Number.isFinite(dt) || dt <= 0) dt = 1;
      return Math.min(dt, REPORT_DT_CAP_SECONDS);
    });
    const bands = new Map(); // nível exato (0,1 dB) -> {minutes, dose}
    let totalDose = 0;
    let energy = 0;
    let totalSeconds = 0;
    let peakDb = null;
    samples.forEach((sample, i) => {
      const minutes = dts[i] / 60;
      const dose = doseForExposure(sample.db, minutes);
      totalDose += dose;
      energy += dts[i] * 10 ** (sample.db / 10);
      totalSeconds += dts[i];
      peakDb = peakDb === null ? sample.db : Math.max(peakDb, sample.db);
      const level = Math.round(sample.db * 10) / 10;
      const band = bands.get(level) ?? { minutes: 0, dose: 0 };
      band.minutes += minutes;
      band.dose += dose;
      bands.set(level, band);
    });
    const rows = [...bands.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([level, band]) => {
        const allowedRaw = allowedTimeMinutes(level);
        return {
          level,
          minutes: Math.round(band.minutes * 100) / 100,
          // null = sem limite prático (< 85) ou não permitido (> 115);
          // `proibido` distingue os dois casos.
          allowed: Number.isFinite(allowedRaw) && allowedRaw > 0 ? Math.round(allowedRaw * 10) / 10 : null,
          dose: Math.round(band.dose * 100) / 100,
          proibido: isProhibitedLevel(level),
        };
      });
    const nivelProibido = peakDb !== null && isProhibitedLevel(peakDb);
    return {
      gerado_em: clock().toISOString(),
      amostras: history.length,
      historico_max_amostras: HISTORY_MAX,
      janela_inicio: samples.length ? new Date(samples[0].atMs).toISOString() : null,
      janela_fim: samples.length ? new Date(samples[samples.length - 1].atMs).toISOString() : null,
      janela_segundos: Math.round(totalSeconds * 10) / 10,
      leq_periodo: totalSeconds > 0 ? Math.round(10 * Math.log10(energy / totalSeconds) * 10) / 10 : null,
      nen_db: lastTelemetry?.nen_db ?? null,
      dose_pct: lastTelemetry?.dose_pct ?? 0,
      estado: lastTelemetry?.estado ?? "sem dados",
      faixas: rows,
      dose_total_pct: Math.round(totalDose * 100) / 100,
      pico_max_db: peakDb,
      nivel_proibido: nivelProibido,
      // Acima de 115 dB a NR-15 não permite a exposição sem proteção:
      // nunca "conforme", qualquer que seja a dose acumulada na janela.
      conforme: !nivelProibido && totalDose < 100,
    };
  }

  function reportHtml(report) {
    const faixaRows = report.faixas
      .map(
        (f) =>
          `<tr><td>${f.level.toFixed(1)} dB (est.)</td><td>${f.minutes.toFixed(2)} min</td><td>${f.proibido ? "não permitido (&gt; 115 dB)" : f.allowed !== null ? `${f.allowed} min` : "—"}</td><td>${f.dose.toFixed(2)}%</td></tr>`,
      )
      .join("");
    const tabelaNr15 = NR15_TABLE.map(
      ([l, t]) => `<tr><td>${l} dB(A)</td><td>${t} min</td></tr>`,
    ).join("");
    return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Relatório NR-15 — ruido-nr15</title><link rel="stylesheet" href="/api/report.css"></head><body>
<h1>Relatório de dose de ruído — NR-15 (Anexo 1)</h1>
<p>Gerado em ${report.gerado_em} · projeto ruido-nr15</p>
<p><strong>Janela real das amostras retidas:</strong> ${report.janela_inicio ?? "—"} → ${report.janela_fim ?? "—"} (${report.janela_segundos} s representados, ${report.amostras} amostras; o histórico em memória guarda no máximo ${report.historico_max_amostras} amostras — esta janela NÃO é o turno inteiro). A dose usa o intervalo real entre amostras. Níveis medidos em dB estimados, <strong>sem ponderação A</strong> (o sensor não tem filtro A); os limites da tabela abaixo são os dB(A) da NR-15.</p>
<p><strong>Leq da janela:</strong> ${report.leq_periodo === null ? "—" : `${report.leq_periodo.toFixed(1)} dB (est.)`} ·
<strong>NEN:</strong> ${report.nen_db === null ? "—" : `${report.nen_db} dB (est.)`} ·
<strong>Dose total da janela:</strong> ${report.dose_total_pct.toFixed(2)}% ·
<strong>Pico máximo:</strong> ${report.pico_max_db === null ? "—" : `${report.pico_max_db.toFixed(1)} dB (est.)`} ·
<strong>Estado:</strong> ${escapeHtml(report.estado)}</p>
<p class="${report.conforme ? "ok" : "bad"}">${report.nivel_proibido ? "NÃO CONFORME — houve nível acima de 115 dB na janela: exposição não permitida sem proteção adequada (NR-15), qualquer que seja a dose acumulada." : report.conforme ? "DENTRO DO LIMITE — dose abaixo de 100% na janela medida." : "ACIMA DO LIMITE — dose ≥ 100%: exposição acima do permitido pela NR-15 na janela medida."}</p>
<h2>Exposição por faixa de nível</h2>
<table><tr><th>Nível</th><th>Tempo</th><th>Máx. permitido (NR-15)</th><th>Dose parcial</th></tr>${faixaRows || '<tr><td colspan="4">Sem amostras ainda.</td></tr>'}</table>
<h2>Limites de tolerância — NR-15, Anexo 1</h2>
<table><tr><th>Nível de ruído</th><th>Tempo máximo diário</th></tr>${tabelaNr15}</table>
<div class="aviso"><strong>RESSALVA — LEIA ANTES DE USAR ESTE RELATÓRIO:</strong> este relatório é gerado a partir de um sensor caseiro (microfone MAX9814 + ESP32, sem calibração rastreável). Ele é um <strong>auxílio indicativo</strong> para gestão preventiva de ruído e <strong>NÃO substitui a medição certificada</strong> (dosímetro calibrado, conforme NHO-01) para fins legais, laudos, perícias ou comprovação de conformidade. Para qualquer decisão legal, contrate medição com equipamento calibrado e profissional habilitado.</div>
</body></html>`;
  }

  function reportCsv(report) {
    const lines = ["nivel_db;tempo_min;max_permitido_min;dose_pct"];
    for (const f of report.faixas) {
      lines.push(`${f.level};${f.minutes};${Number.isFinite(f.allowed) ? f.allowed : ""};${f.dose ?? ""}`);
    }
    lines.push(`dose_total_pct;${report.dose_total_pct}`);
    lines.push(`conforme;${report.conforme ? "sim" : "nao"}`);
    lines.push(`nivel_proibido_acima_115db;${report.nivel_proibido ? "sim" : "nao"}`);
    lines.push(`pico_max_db_estimado;${report.pico_max_db ?? ""}`);
    lines.push(`janela_inicio;${report.janela_inicio ?? ""}`);
    lines.push(`janela_fim;${report.janela_fim ?? ""}`);
    lines.push(`janela_segundos;${report.janela_segundos}`);
    lines.push(`amostras;${report.amostras}`);
    lines.push(`nen_db;${report.nen_db ?? ""}`);
    lines.push(`leq_periodo_db;${report.leq_periodo === null ? "" : report.leq_periodo.toFixed(1)}`);
    return lines.join("\n");
  }

  // Health sem URL do broker: a URL pode conter credencial e este endpoint
  // não tem autenticação — só diz se há broker configurado.
  app.get("/api/health", async () => ({
    ok: true,
    modo: mqttClient ? "mqtt" : "demonstracao",
    broker_configurado: Boolean(BROKER),
    estado: lastTelemetry?.estado ?? "sem dados",
  }));

  app.get("/api/state", async () => ({
    telemetry: lastTelemetry,
    events: events.slice(-20).reverse(),
    modo: mqttClient ? "mqtt" : "demonstracao",
    cenario: mqttClient ? null : demoScenario,
    cenarios: SCENARIOS,
  }));

  app.get("/api/history", async () => ({ history: history.slice(-120) }));

  app.get("/api/events", async () => ({ events: events.slice(-100).reverse() }));

  // Folha de estilo do relatório (externa — o relatório HTML é servido com
  // CSP `style-src 'self'`; um `<style>` inline violaria a CSP e sujaria o
  // console (A39). Servida aqui para funcionar mesmo sem o build do React.
  let reportCss = "";
  try {
    reportCss = readFileSync(join(__dirname, "report.css"), "utf-8");
  } catch {
    reportCss = "";
  }
  app.get("/api/report.css", async (_req, reply) => {
    if (!reportCss) return reply.code(404).send({ error: "folha de estilo indisponível" });
    reply.header("Content-Type", "text/css; charset=utf-8");
    return reportCss;
  });

  app.get("/api/report", async (req, reply) => {
    const format = typeof req.query?.format === "string" ? req.query.format : "html";
    if (!["html", "csv", "json"].includes(format)) {
      return reply.code(400).send({ error: "formato inválido", validos: ["html", "csv", "json"] });
    }
    const report = buildReport();
    if (format === "json") return report;
    if (format === "csv") {
      reply.header("Content-Type", "text/csv; charset=utf-8");
      reply.header("Content-Disposition", 'attachment; filename="relatorio-nr15.csv"');
      return reportCsv(report);
    }
    reply.header("Content-Type", "text/html; charset=utf-8");
    return reportHtml(report);
  });

  // Comando protegido: rate-limit por IP, Origin (anti-CSRF) e
  // autenticação — token PANEL_TOKEN quando configurado; sem token, só
  // loopback. No Docker (HOST=0.0.0.0) sem token, comando da rede é
  // recusado: configure PANEL_TOKEN para comandar fora do loopback.
  function commandAuthorized(req) {
    if (!panelToken) return isLoopbackIp(req.ip);
    const header = req.headers["x-panel-token"];
    const auth = req.headers.authorization;
    const provided =
      typeof header === "string" ? header
      : typeof auth === "string" && auth.startsWith("Bearer ") ? auth.slice(7)
      : "";
    const a = Buffer.from(provided);
    const b = Buffer.from(panelToken);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  // Rota registrada no after(): o plugin de rate-limit precisa ter
  // carregado antes para o config.rateLimit valer na rota.
  app.after(() => {
    app.post("/api/command", { config: { rateLimit: { max: commandRateLimit, timeWindow: "1 minute" } } }, async (req, reply) => {
      const origin = req.headers.origin;
      if (typeof origin === "string" && origin) {
        let originHost = null;
        try {
          originHost = new URL(origin).host;
        } catch {
          originHost = null;
        }
        if (!originHost || originHost !== req.headers.host) {
          return reply.code(403).send({ error: "origem não permitida" });
        }
      }
      if (!commandAuthorized(req)) {
        return reply
          .code(panelToken ? 401 : 403)
          .send({
            error: panelToken
              ? "token do painel necessário (header x-panel-token)"
              : "comando só é aceito de loopback ou com PANEL_TOKEN configurado",
          });
      }
      const body = req.body ?? {};
      const acao = typeof body.acao === "string" ? body.acao : "";
      const valor = typeof body.valor === "string" ? body.valor : "";
      if (!VALID_ACTIONS.has(acao)) {
        return reply.code(400).send({ error: "ação inválida", validas: [...VALID_ACTIONS] });
      }
      if (acao === "cenario" && !SCENARIOS.includes(valor)) {
        return reply.code(400).send({ error: "cenário inválido", validos: SCENARIOS });
      }
      const payload = JSON.stringify({ acao, valor: valor || undefined, ts: clock().toISOString() });
      if (mqttClient) {
        mqttClient.publish?.("ruido-nr15/comando", payload);
        addEvent("comando", `comando enviado pelo painel: ${acao}${valor ? ` (${valor})` : ""}`);
        return { ok: true, acao, via: "mqtt" };
      }
      // Modo demonstração: aplica localmente.
      if (acao === "cenario") {
        demoScenario = valor;
        addEvent("cenario", `cenário alterado para ${SCENARIO_LABEL[valor]}`);
      } else if (acao === "silenciar") {
        demoSilencedUntil = clock().getTime() + 5 * 60_000;
        addEvent("comando", "buzzer silenciado por 5 min");
      } else if (acao === "resetar_dose") {
        demoDose = 0;
        demoEnergy = 0;
        demoLeqWindow = [];
        demoPeakAbove115 = false;
        demoLatched = false;
        if (demoState === "critico") demoState = "alerta";
        addEvent("comando", "dose acumulada zerada (novo turno)");
      }
      return { ok: true, acao, via: "local (modo demonstração)" };
    });
  });

  // Front-end React (build em dist/).
  const dist = join(ROOT, "dist");
  if (existsSync(join(dist, "index.html"))) {
    const fastifyStatic = require("@fastify/static");
    app.register(fastifyStatic, { root: dist, prefix: "/" });
    app.setNotFoundHandler((req, reply) => {
      if (req.raw.url.startsWith("/api/")) return reply.code(404).send({ error: "rota não encontrada" });
      return reply.sendFile("index.html");
    });
  } else {
    app.get("/", async () => ({
      aviso: "painel React ainda não compilado — rode `npm run build` em panel/",
      api: ["/api/health", "/api/state", "/api/events", "/api/history", "/api/report?format=html"],
    }));
  }

  return {
    app,
    onTelemetry,
    onEvent,
    addEvent,
    demoTickOnce,
    close: async () => {
      stopDemo();
      flushEvents();
      await app.close();
    },
    getState: () => ({ lastTelemetry, events, history, demoScenario }),
  };
}

// Execução direta: `node server/server.mjs`
// Um único servidor: decide o cliente MQTT ANTES de criar o painel (nada de
// servidor demo duplicado tickando em paralelo) e o processo fica vivo
// escutando — sem process.exit depois do listen.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let mqttClient = null;
  if (BROKER) {
    const brokerError = validateBrokerUrl(BROKER);
    if (brokerError) {
      console.error(`ruido-nr15: ${brokerError}`);
      process.exit(2);
    }
    const mqtt = await import("mqtt").catch(() => null);
    if (mqtt) {
      mqttClient = mqtt.default.connect(BROKER);
      mqttClient.on("connect", () =>
        console.log(`ruido-nr15: painel conectado ao broker ${maskBrokerUrl(BROKER)}`),
      );
      mqttClient.on("error", (err) =>
        console.error("MQTT:", String(err.message).replaceAll(BROKER, maskBrokerUrl(BROKER))),
      );
    } else {
      console.warn("ruido-nr15: pacote mqtt não instalado no painel — modo demonstração");
    }
  }
  const server = createServer({ mqttClient, demo: !mqttClient });
  if (!isLoopbackIp(HOST) && HOST !== "localhost" && !process.env.PANEL_TOKEN) {
    console.warn(
      "ruido-nr15: HOST fora de loopback sem PANEL_TOKEN — comandos serão recusados fora do loopback. Configure PANEL_TOKEN para comandar pela rede.",
    );
  }
  await server.app.listen({ port: PORT, host: HOST });
  console.log(
    `ruido-nr15: painel em http://${HOST}:${PORT} (${mqttClient ? "modo MQTT" : "modo demonstração — sensor virtual"})`,
  );
}
