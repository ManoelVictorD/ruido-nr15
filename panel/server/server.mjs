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
 * - O painel escuta só em 127.0.0.1 por padrão (HOST=127.0.0.1). Expor na rede
 *   exige reverse proxy com autenticação — ver THREAT-MODEL.md.
 * - Dados de eventos: RUIDO_NR15_DATA_DIR (padrão: panel/data). Os testes
 *   usam um diretório temporário para não tocar nos dados reais.
 */
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";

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
  escritorio: "Escritório (50–60 dB(A))",
  fabrica: "Chão de fábrica (85–92 dB(A))",
  pico: "Impactos / prensa (picos 105–112 dB(A))",
  "sensor-fault": "Sensor desconectado (falha)",
};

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

export function createServer({ mqttClient = null, clock = () => new Date(), demo = true } = {}) {
  const app = Fastify({ logger: false, bodyLimit: 1_000_000, connectionTimeout: 30_000 });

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
  let demoLatched = false;
  let demoSilencedUntil = 0;
  let demoTimer = null;

  if (existsSync(EVENTS_FILE)) {
    try {
      const parsed = JSON.parse(readFileSync(EVENTS_FILE, "utf-8"));
      if (Array.isArray(parsed)) events = parsed.filter((e) => e && typeof e.tipo === "string");
    } catch {
      events = [];
    }
  }

  function persistEvents() {
    try {
      mkdirSync(DATA_DIR, { recursive: true });
      writeFileSync(EVENTS_FILE, JSON.stringify(events.slice(-500), null, 2));
    } catch {
      // Persistência é best-effort: o painel continua sem ela.
    }
  }

  function addEvent(tipo, detalhe) {
    const ev = { tipo, detalhe, ts: clock().toISOString() };
    events.push(ev);
    if (events.length > 500) events = events.slice(-500);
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

  function isValidTelemetry(data) {
    if (!data || typeof data !== "object") return false;
    if (!VALID_STATES.has(data.estado)) return false;
    if (data.db_a !== null && data.db_a !== undefined && (typeof data.db_a !== "number" || !Number.isFinite(data.db_a) || data.db_a < 0 || data.db_a > 130)) return false;
    if (typeof data.dose_pct !== "number" || !Number.isFinite(data.dose_pct) || data.dose_pct < 0 || data.dose_pct > 1000) return false;
    if (data.leq_1min !== null && data.leq_1min !== undefined && (typeof data.leq_1min !== "number" || !Number.isFinite(data.leq_1min))) return false;
    if (data.nen_db !== null && data.nen_db !== undefined && (typeof data.nen_db !== "number" || !Number.isFinite(data.nen_db))) return false;
    if (data.tempo_restante_min !== null && data.tempo_restante_min !== undefined && (typeof data.tempo_restante_min !== "number" || !Number.isFinite(data.tempo_restante_min) || data.tempo_restante_min < 0)) return false;
    if (typeof data.cenario !== "string" || data.cenario.length > 40) return false;
    return true;
  }

  function onTelemetry(payload) {
    try {
      const data = JSON.parse(payload.toString());
      if (!isValidTelemetry(data)) return; // telemetria inválida: descartada (A10)
      lastTelemetry = { ...data, receivedAt: clock().toISOString() };
      history.push(lastTelemetry);
      if (history.length > 300) history = history.slice(-300);
    } catch {
      // Telemetria malformada: ignorada, nunca quebra o painel (A10).
    }
  }

  function onEvent(payload) {
    try {
      const ev = JSON.parse(payload.toString());
      if (typeof ev.tipo !== "string" || ev.tipo.length === 0 || ev.tipo.length > 40) return;
      if (ev.detalhe !== undefined && (typeof ev.detalhe !== "string" || ev.detalhe.length > 500)) return;
      events.push({ ...ev, ts: ev.ts ?? clock().toISOString() });
      if (events.length > 500) events = events.slice(-500);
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
      const allowed = allowedTimeMinutes(db);
      if (allowed === 0) demoDose = Number.POSITIVE_INFINITY;
      else if (Number.isFinite(allowed)) demoDose += (1 / 60 / allowed) * 100;
      demoEnergy += 10 ** (db / 10);
      demoLeqWindow.push(db);
      if (demoLeqWindow.length > 60) demoLeqWindow.shift();
    }
    const dose = Number.isFinite(demoDose) ? Math.round(demoDose * 100) / 100 : 100;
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
    } else if (demoState === "falha") {
      demoState = "normal";
      demoSustain = 0;
    } else if (dose >= 100) {
      demoLatched = true;
      demoState = "critico";
    } else if (demoLatched) {
      demoState = "critico";
    } else if (rank[target] > rank[demoState]) {
      demoSustain++;
      if (demoSustain >= 10) {
        demoState = target;
        demoSustain = 0;
      }
    } else if (rank[target] < rank[demoState]) {
      const exit = demoState === "critico" ? 87 : demoState === "alerta" ? 82 : 77;
      if (db < exit) {
        demoState = target;
        demoSustain = 0;
      } else demoSustain = 0;
    } else demoSustain = 0;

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

  // --- relatório NR-15 (agrega o histórico por faixa de 1 dB) ---
  function buildReport() {
    const bands = new Map(); // nível inteiro -> minutos
    for (const h of history) {
      if (typeof h.db_a !== "number") continue;
      const band = Math.floor(h.db_a);
      bands.set(band, (bands.get(band) ?? 0) + 1 / 60);
    }
    const rows = [...bands.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([level, minutes]) => {
        const allowed = allowedTimeMinutes(level);
        const dose = Number.isFinite(allowed) && allowed > 0 ? (minutes / allowed) * 100 : minutes > 0 && allowed === 0 ? Number.POSITIVE_INFINITY : 0;
        return { level, minutes: Math.round(minutes * 100) / 100, allowed, dose: Number.isFinite(dose) ? Math.round(dose * 100) / 100 : null };
      });
    const totalDose = rows.reduce((s, r) => s + (r.dose ?? 0), 0);
    const allLevels = history.filter((h) => typeof h.db_a === "number").map((h) => h.db_a);
    return {
      gerado_em: clock().toISOString(),
      amostras: history.length,
      leq_periodo: leq(allLevels),
      nen_db: lastTelemetry?.nen_db ?? null,
      dose_pct: lastTelemetry?.dose_pct ?? 0,
      estado: lastTelemetry?.estado ?? "sem dados",
      faixas: rows,
      dose_total_pct: Math.round(totalDose * 100) / 100,
      conforme: totalDose < 100,
    };
  }

  function reportHtml(report) {
    const faixaRows = report.faixas
      .map(
        (f) =>
          `<tr><td>${f.level} dB(A)</td><td>${f.minutes.toFixed(2)} min</td><td>${Number.isFinite(f.allowed) ? `${f.allowed} min` : "—"}</td><td>${f.dose === null ? "não permitido" : `${f.dose.toFixed(2)}%`}</td></tr>`,
      )
      .join("");
    const tabelaNr15 = NR15_TABLE.map(
      ([l, t]) => `<tr><td>${l} dB(A)</td><td>${t} min</td></tr>`,
    ).join("");
    return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Relatório NR-15 — ruido-nr15</title><link rel="stylesheet" href="/api/report.css"></head><body>
<h1>Relatório de dose de ruído — NR-15 (Anexo 1)</h1>
<p>Gerado em ${report.gerado_em} · ${report.amostras} amostras (1/s) · projeto ruido-nr15</p>
<p><strong>Leq do período:</strong> ${report.leq_periodo === null ? "—" : `${report.leq_periodo.toFixed(1)} dB(A)`} ·
<strong>NEN:</strong> ${report.nen_db === null ? "—" : `${report.nen_db} dB(A)`} ·
<strong>Dose total:</strong> ${report.dose_total_pct.toFixed(2)}% ·
<strong>Estado:</strong> ${escapeHtml(report.estado)}</p>
<p class="${report.conforme ? "ok" : "bad"}">${report.conforme ? "DENTRO DO LIMITE — dose abaixo de 100% no período medido." : "ACIMA DO LIMITE — dose ≥ 100%: exposição acima do permitido pela NR-15 no período medido."}</p>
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
    lines.push(`nen_db;${report.nen_db ?? ""}`);
    lines.push(`leq_periodo_db;${report.leq_periodo === null ? "" : report.leq_periodo.toFixed(1)}`);
    return lines.join("\n");
  }

  app.get("/api/health", async () => ({
    ok: true,
    modo: mqttClient ? "mqtt" : "demonstracao",
    broker: BROKER || "não configurado (modo demonstração)",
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

  app.post("/api/command", async (req, reply) => {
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
      demoLatched = false;
      if (demoState === "critico") demoState = "alerta";
      addEvent("comando", "dose acumulada zerada (novo turno)");
    }
    return { ok: true, acao, via: "local (modo demonstração)" };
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
      await app.close();
    },
    getState: () => ({ lastTelemetry, events, history, demoScenario }),
  };
}

// Execução direta: `node server/server.mjs`
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { app } = createServer();
  let mqttClient = null;
  if (BROKER) {
    const mqtt = await import("mqtt").catch(() => null);
    if (mqtt) {
      mqttClient = mqtt.default.connect(BROKER);
      mqttClient.on("connect", () => console.log(`ruido-nr15: painel conectado ao broker ${BROKER}`));
      mqttClient.on("error", (err) => console.error("MQTT:", err.message));
      // Re-cria o servidor com o cliente (assinatura ativa).
      const wired = createServer({ mqttClient, demo: false });
      await wired.app.listen({ port: PORT, host: HOST });
      console.log(`ruido-nr15: painel em http://${HOST}:${PORT} (modo MQTT)`);
      process.exit(0);
    }
    console.warn("ruido-nr15: pacote mqtt não instalado no painel — modo demonstração");
  }
  await app.listen({ port: PORT, host: HOST });
  console.log(`ruido-nr15: painel em http://${HOST}:${PORT} (modo demonstração — sensor virtual)`);
}
