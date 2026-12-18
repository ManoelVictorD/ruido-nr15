// ruido-nr15 — testes do servidor do painel (Node test runner, sem dependência).
//
// Cobrem: health/state/history, validação de comando (allowlist), relatório
// (html/csv/json + formato inválido), validação de telemetria MQTT (estado
// fora da allowlist e valores fora de faixa são descartados), telemetria
// malformada que nunca quebra o painel (A10), headers de segurança (A7) e
// erro genérico sem vazar detalhe (A8).
//
// Rodar: `npm test` em panel/ (usa RUIDO_NR15_DATA_DIR temporário).
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";

let importCounter = 0;

const TELEMETRY_OK = {
  db_a: 88.5,
  leq_1min: 87.9,
  dose_pct: 42.5,
  nen_db: 86.1,
  tempo_restante_min: 120,
  estado: "alerta",
  cenario: "fabrica",
  ts: "2026-12-09T05:00:00.000Z",
};

async function startServer(options = {}) {
  // Cada servidor ganha seu próprio diretório de dados e sua própria
  // instância do módulo (import com query única), para os testes não
  // compartilharem eventos persistidos nem o intervalo de demonstração.
  process.env.RUIDO_NR15_DATA_DIR = mkdtempSync(join(tmpdir(), "ruido-nr15-test-"));
  importCounter += 1;
  const { createServer } = await import(`./server.mjs?test=${importCounter}`);
  const { app, close, ...rest } = createServer({ demo: false, ...options });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const address = app.server.address();
  const base = `http://127.0.0.1:${address.port}`;
  return { base, close, ...rest };
}

async function json(base, path, options) {
  const res = await fetch(`${base}${path}`, options);
  const text = await res.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  return { res, body, text };
}

test("health responde ok e modo demonstração sem broker", async (t) => {
  const s = await startServer();
  t.after(() => s.close());
  const { res, body } = await json(s.base, "/api/health");
  assert.equal(res.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.modo, "demonstracao");
});

test("state vazio antes de qualquer telemetria; history vazio", async (t) => {
  const s = await startServer();
  t.after(() => s.close());
  const { body } = await json(s.base, "/api/state");
  assert.equal(body.telemetry, null);
  assert.deepEqual(body.events, []);
  const h = await json(s.base, "/api/history");
  assert.deepEqual(h.body.history, []);
});

test("telemetria válida aparece em /api/state e /api/history", async (t) => {
  const s = await startServer();
  t.after(() => s.close());
  s.onTelemetry(JSON.stringify(TELEMETRY_OK));
  const { body } = await json(s.base, "/api/state");
  assert.equal(body.telemetry.db_a, 88.5);
  assert.equal(body.telemetry.estado, "alerta");
  assert.equal(body.telemetry.dose_pct, 42.5);
  const h = await json(s.base, "/api/history");
  assert.equal(h.body.history.length, 1);
});

test("telemetria malformada e fora da allowlist é descartada, sem quebrar", async (t) => {
  const s = await startServer();
  t.after(() => s.close());
  s.onTelemetry("{json quebrado");
  s.onTelemetry(JSON.stringify({ ...TELEMETRY_OK, estado: "explodiu" }));
  s.onTelemetry(JSON.stringify({ ...TELEMETRY_OK, estado: "<script>alert(1)</script>" }));
  s.onTelemetry(JSON.stringify({ ...TELEMETRY_OK, db_a: 999 }));
  s.onTelemetry(JSON.stringify({ ...TELEMETRY_OK, dose_pct: -5 }));
  s.onTelemetry(JSON.stringify({ ...TELEMETRY_OK, dose_pct: "42" }));
  const { body } = await json(s.base, "/api/state");
  assert.equal(body.telemetry, null);
  const h = await json(s.base, "/api/history");
  assert.deepEqual(h.body.history, []);
});

test("comando inválido e cenário inválido retornam 400 com erro genérico", async (t) => {
  const s = await startServer();
  t.after(() => s.close());
  const bad = await json(s.base, "/api/command", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ acao: "apagar_tudo" }),
  });
  assert.equal(bad.res.status, 400);
  assert.equal(bad.body.error, "ação inválida");
  const badScenario = await json(s.base, "/api/command", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ acao: "cenario", valor: "lua" }),
  });
  assert.equal(badScenario.res.status, 400);
  assert.equal(badScenario.body.error, "cenário inválido");
});

test("comandos válidos em modo demonstração: cenário, silenciar, resetar_dose", async (t) => {
  const s = await startServer();
  t.after(() => s.close());
  const cenario = await json(s.base, "/api/command", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ acao: "cenario", valor: "escritorio" }),
  });
  assert.equal(cenario.res.status, 200);
  assert.equal(cenario.body.ok, true);
  assert.equal(s.getState().demoScenario, "escritorio");
  const silenciar = await json(s.base, "/api/command", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ acao: "silenciar" }),
  });
  assert.equal(silenciar.body.ok, true);
  const reset = await json(s.base, "/api/command", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ acao: "resetar_dose" }),
  });
  assert.equal(reset.body.ok, true);
  const { body } = await json(s.base, "/api/events");
  assert.ok(body.events.length >= 3);
  assert.ok(body.events.every((e) => typeof e.tipo === "string"));
});

test("relatório: html, csv e json; formato inválido é 400", async (t) => {
  const s = await startServer();
  t.after(() => s.close());
  s.onTelemetry(JSON.stringify(TELEMETRY_OK));
  const html = await json(s.base, "/api/report?format=html");
  assert.equal(html.res.status, 200);
  assert.match(html.res.headers.get("content-type"), /text\/html/);
  assert.match(html.text, /Relatório de dose de ruído/);
  assert.match(html.text, /RESSALVA/);
  assert.doesNotMatch(html.text, /<script>alert/);
  assert.doesNotMatch(html.text, /<style>/); // CSS é externo (A39 — nada de inline style)
  assert.match(html.text, /\/api\/report\.css/);
  const css = await json(s.base, "/api/report.css");
  assert.equal(css.res.status, 200);
  assert.match(css.res.headers.get("content-type"), /text\/css/);
  assert.match(css.text, /#292524/);
  const csv = await json(s.base, "/api/report?format=csv");
  assert.equal(csv.res.status, 200);
  assert.match(csv.text, /^nivel_db;tempo_min;max_permitido_min;dose_pct/);
  const j = await json(s.base, "/api/report?format=json");
  assert.equal(j.res.status, 200);
  assert.equal(j.body.dose_pct, 42.5);
  assert.equal(j.body.estado, "alerta");
  const bad = await json(s.base, "/api/report?format=pdf");
  assert.equal(bad.res.status, 400);
});

test("headers de segurança presentes em toda resposta (A7)", async (t) => {
  const s = await startServer();
  t.after(() => s.close());
  const { res } = await json(s.base, "/api/health");
  const csp = res.headers.get("content-security-policy") ?? "";
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("x-frame-options"), "DENY");
  assert.equal(res.headers.get("referrer-policy"), "no-referrer");
  assert.match(res.headers.get("permissions-policy") ?? "", /microphone=\(\)/);
});

test("rota desconhecida da API retorna 404 genérico, sem stack trace", async (t) => {
  const s = await startServer();
  t.after(() => s.close());
  const { res, text } = await json(s.base, "/api/nao-existe");
  assert.equal(res.status, 404);
  assert.doesNotMatch(text, /Error|at .*\.mjs|node:internal/);
});

test("modo demonstração: demoTickOnce gera telemetria e dose cresce na fábrica", async (t) => {
  const fixedDate = new Date("2026-12-09T05:00:00.000Z");
  const s = await startServer({ demo: true, clock: () => fixedDate });
  t.after(() => s.close());
  for (let i = 0; i < 30; i++) s.demoTickOnce();
  const state = s.getState();
  assert.ok(state.lastTelemetry !== null);
  assert.equal(state.lastTelemetry.cenario, "fabrica");
  assert.ok(state.lastTelemetry.db_a > 80);
  assert.ok(state.lastTelemetry.dose_pct > 0);
  assert.ok(state.history.length >= 30);
});

test("evento MQTT malformado é ignorado; evento válido aparece", async (t) => {
  const s = await startServer();
  t.after(() => s.close());
  s.onEvent("{quebrado");
  s.onEvent(JSON.stringify({ tipo: "estado", detalhe: "normal → alerta", ts: "2026-12-09T05:00:00.000Z" }));
  s.onEvent(JSON.stringify({ tipo: "x".repeat(100), detalhe: "longo demais" }));
  const { body } = await json(s.base, "/api/events");
  assert.equal(body.events.length, 1);
  assert.equal(body.events[0].tipo, "estado");
});

test("telemetria exata do firmware (sem cenario, ts em millis, sentinelas -1) é aceita", async (t) => {
  const s = await startServer();
  t.after(() => s.close());
  // Payload como firmware/src/main.cpp publica: sem `cenario`, ts = millis().
  s.onTelemetry(JSON.stringify({
    db_a: 88.5, leq_1min: 87.9, dose_pct: 1.2, nen_db: 70.0,
    tempo_restante_min: 200.0, estado: "alerta", ts: 123456,
  }));
  let { body } = await json(s.base, "/api/state");
  assert.equal(body.telemetry.db_a, 88.5);
  assert.equal(body.telemetry.cenario, null);
  assert.match(body.telemetry.ts, /^\d{4}-\d{2}-\d{2}T/); // normalizado p/ ISO
  // Firmware abaixo de 85 dB: tempo_restante_min = -1 (sem limite) não rejeita.
  s.onTelemetry(JSON.stringify({
    db_a: 60.0, leq_1min: 59.0, dose_pct: 1.2, nen_db: 55.0,
    tempo_restante_min: -1.0, estado: "normal", ts: 125456,
  }));
  ({ body } = await json(s.base, "/api/state"));
  assert.equal(body.telemetry.db_a, 60);
  assert.equal(body.telemetry.tempo_restante_min, null);
  // Firmware em falha: db_a/leq/nen = -1 viram null, estado falha aparece.
  s.onTelemetry(JSON.stringify({
    db_a: -1.0, leq_1min: -1.0, dose_pct: 1.2, nen_db: -1.0,
    tempo_restante_min: -1.0, estado: "falha", ts: 127456,
  }));
  ({ body } = await json(s.base, "/api/state"));
  assert.equal(body.telemetry.estado, "falha");
  assert.equal(body.telemetry.db_a, null);
  // cenario presente fora da allowlist rejeita; campo extra é descartado.
  s.onTelemetry(JSON.stringify({ ...TELEMETRY_OK, cenario: "lua" }));
  s.onTelemetry(JSON.stringify({ ...TELEMETRY_OK, segredo: "nao-pode-aparecer" }));
  ({ body } = await json(s.base, "/api/state"));
  assert.equal(body.telemetry.cenario, "fabrica");
  assert.equal(body.telemetry.segredo, undefined);
});

test("relatório: nível acima de 115 dB nunca é conforme (dose finita, com teto)", async (t) => {
  let nowMs = Date.parse("2026-12-09T05:00:00.000Z");
  const s = await startServer({ clock: () => new Date(nowMs) });
  t.after(() => s.close());
  for (let i = 0; i < 60; i++) {
    s.onTelemetry(JSON.stringify({ ...TELEMETRY_OK, db_a: 120, estado: "critico" }));
    nowMs += 1000;
  }
  const { body } = await json(s.base, "/api/report?format=json");
  assert.equal(body.conforme, false);
  assert.equal(body.nivel_proibido, true);
  assert.equal(body.pico_max_db, 120);
  assert.ok(Number.isFinite(body.dose_total_pct) && body.dose_total_pct > 0);
  assert.equal(body.janela_segundos, 60);
  assert.ok(body.janela_inicio && body.janela_fim);
  const html = await json(s.base, "/api/report?format=html");
  assert.match(html.text, /NÃO CONFORME/);
  assert.match(html.text, /Janela real das amostras retidas/);
  assert.match(html.text, /sem ponderação A/);
  const csv = await json(s.base, "/api/report?format=csv");
  assert.match(csv.text, /conforme;nao/);
  assert.match(csv.text, /nivel_proibido_acima_115db;sim/);
});

test("relatório: dose usa dt real (firmware a cada 2 s) e nível exato (sem floor)", async (t) => {
  let nowMs = Date.parse("2026-12-09T05:00:00.000Z");
  const s = await startServer({ clock: () => new Date(nowMs) });
  t.after(() => s.close());
  // 30 amostras a 90 dB a cada 2 s = 60 s representados = 1 min a 90 dB.
  for (let i = 0; i < 30; i++) {
    s.onTelemetry(JSON.stringify({ ...TELEMETRY_OK, db_a: 90 }));
    nowMs += 2000;
  }
  let { body } = await json(s.base, "/api/report?format=json");
  assert.equal(body.janela_segundos, 60);
  assert.equal(body.faixas[0].level, 90);
  assert.equal(body.faixas[0].minutes, 1);
  assert.ok(Math.abs(body.dose_total_pct - 100 / 240) < 0.01);
  assert.equal(body.conforme, true);
  // 89,9 dB entra na faixa 89,9 (não 89 por floor, que subestimaria a dose).
  const s2 = await startServer({ clock: () => new Date(nowMs) });
  t.after(() => s2.close());
  for (let i = 0; i < 10; i++) {
    s2.onTelemetry(JSON.stringify({ ...TELEMETRY_OK, db_a: 89.9 }));
    nowMs += 1000;
  }
  ({ body } = await json(s2.base, "/api/report?format=json"));
  assert.equal(body.faixas[0].level, 89.9);
});

test("health e log nunca expõem URL/credencial do broker", async (t) => {
  process.env.MQTT_BROKER = "mqtt://usuario:" + "segredo" + "@broker.local:1883";
  t.after(() => delete process.env.MQTT_BROKER);
  const s = await startServer();
  t.after(() => s.close());
  const { body, text } = await json(s.base, "/api/health");
  assert.equal(body.broker_configurado, true);
  assert.equal(body.broker, undefined);
  assert.doesNotMatch(text, /segredo|usuario|broker\.local/);
  importCounter += 1;
  const { maskBrokerUrl } = await import(`./server.mjs?test=${importCounter}`);
  assert.equal(maskBrokerUrl(process.env.MQTT_BROKER), "mqtt://broker.local:1883");
});

test("comando exige token quando PANEL_TOKEN está configurado", async (t) => {
  const s = await startServer({ panelToken: "token-de-teste" });
  t.after(() => s.close());
  const post = (headers = {}) =>
    json(s.base, "/api/command", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({ acao: "silenciar" }),
    });
  assert.equal((await post()).res.status, 401);
  assert.equal((await post({ "x-panel-token": "errado" })).res.status, 401);
  assert.equal((await post({ "x-panel-token": "token-de-teste" })).res.status, 200);
  assert.equal((await post({ authorization: "Bearer token-de-teste" })).res.status, 200);
});

test("comando tem rate-limit e checagem de Origin (anti-CSRF)", async (t) => {
  const s = await startServer({ commandRateLimit: 3 });
  t.after(() => s.close());
  const post = (headers = {}) =>
    json(s.base, "/api/command", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({ acao: "silenciar" }),
    });
  assert.equal((await post({ origin: "http://site-malicioso.example" })).res.status, 403);
  // Requisição barrada pela allowlist de Host/Origin não consome a cota
  // do rate-limit: são 3 comandos aceitos até o 429.
  assert.equal((await post()).res.status, 200);
  assert.equal((await post()).res.status, 200);
  assert.equal((await post()).res.status, 200);
  const limited = await post();
  assert.equal(limited.res.status, 429);
  assert.equal(limited.res.headers.get("retry-after"), "60");
});

test("eventos MQTT: teto de payload, allowlist de campos/tipos, flood limitado, persistência atômica", async () => {
  const s = await startServer();
  const dataDir = process.env.RUIDO_NR15_DATA_DIR;
  s.onEvent(JSON.stringify({ tipo: "estado", detalhe: "ok", ts: new Date().toISOString(), campo_livre: "x".repeat(100) }));
  s.onEvent(JSON.stringify({ tipo: "tipo-inventado", detalhe: "não entra" }));
  s.onEvent(JSON.stringify({ tipo: "estado", detalhe: 12345 })); // detalhe não-string vira ""
  s.onEvent(JSON.stringify({ tipo: "estado", detalhe: "x".repeat(5000) })); // acima do teto de payload
  for (let i = 0; i < 200; i++) {
    s.onEvent(JSON.stringify({ tipo: "buzzer", detalhe: `flood ${i}` }));
  }
  const { body } = await json(s.base, "/api/events");
  assert.ok(body.events.length <= 120, `flood limitado (veio ${body.events.length})`);
  assert.ok(body.events.every((e) => typeof e.detalhe === "string"));
  assert.ok(body.events.every((e) => e.campo_livre === undefined));
  await s.close(); // flush da persistência agrupada
  const { readFileSync, readdirSync } = await import("node:fs");
  const persisted = JSON.parse(readFileSync(join(dataDir, "events.json"), "utf-8"));
  assert.ok(Array.isArray(persisted) && persisted.length > 0);
  assert.ok(persisted.every((e) => Object.keys(e).sort().join(",") === "detalhe,tipo,ts"));
  assert.ok(!readdirSync(dataDir).some((name) => name.includes(".tmp-")), "sem arquivo temporário residual");
});

test("events.json adulterado é sanitizado na carga (detalhe não-string não quebra)", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ruido-nr15-test-"));
  const { writeFileSync } = await import("node:fs");
  writeFileSync(join(dir, "events.json"), JSON.stringify([
    { tipo: "estado", detalhe: { quebrado: true }, ts: "não é data", extra: 1 },
    { tipo: "inventado", detalhe: "fora" },
    "lixo",
  ]));
  process.env.RUIDO_NR15_DATA_DIR = dir;
  importCounter += 1;
  const { createServer } = await import(`./server.mjs?test=${importCounter}`);
  const srv = createServer({ demo: false });
  t.after(() => srv.close());
  const state = srv.getState();
  assert.equal(state.events.length, 1);
  assert.equal(state.events[0].detalhe, "");
  assert.equal(state.events[0].extra, undefined);
});

test("execução direta em modo MQTT sobe, fica viva e não vaza credencial", async (t) => {
  const { spawn } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const { dirname } = await import("node:path");
  const panelDir = dirname(dirname(fileURLToPath(import.meta.url)));
  const port = 20000 + Math.floor(Math.random() * 20000);
  // Padrão seguro (ESP-09): mqtts + CA (arquivo temporário; a conexão
  // falha no broker inexistente, mas o painel sobe e não vaza credencial).
  const caDir = mkdtempSync(join(tmpdir(), "ruido-nr15-ca-"));
  const caFile = join(caDir, "ca.crt");
  writeFileSync(caFile, "ca-de-teste");
  const child = spawn(process.execPath, ["server/server.mjs"], {
    cwd: panelDir,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(port),
      MQTT_BROKER: "mqtts://127.0.0.1:1",
      MQTT_CA_FILE: caFile,
      MQTT_USER: "usuario",
      MQTT_PASS: "segredo",
      RUIDO_NR15_DATA_DIR: mkdtempSync(join(tmpdir(), "ruido-nr15-test-")),
    },
  });
  t.after(() => child.kill("SIGKILL"));
  let output = "";
  child.stdout.on("data", (d) => { output += d; });
  child.stderr.on("data", (d) => { output += d; });
  let health = null;
  for (let i = 0; i < 150 && !health; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (res.ok) health = await res.json();
    } catch { /* ainda subindo */ }
    if (!health) await new Promise((r) => setTimeout(r, 100));
  }
  assert.ok(health, `painel respondeu em modo MQTT (saída: ${output})`);
  assert.equal(health.modo, "mqtt");
  assert.equal(health.broker_configurado, true);
  // O processo NÃO encerra logo após o listen (regressão do process.exit).
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(child.exitCode, null, "processo continua vivo");
  const again = await fetch(`http://127.0.0.1:${port}/api/health`);
  assert.equal(again.status, 200);
  child.kill("SIGTERM");
  await new Promise((r) => child.on("exit", r));
  assert.doesNotMatch(output, /segredo|usuario/);
});


test("DNS rebinding: Host e Origin do atacante são recusados (allowlist)", async (t) => {
  const s = await startServer();
  t.after(() => s.close());
  const evil = { host: "atacante.example", origin: "http://atacante.example" };
  assert.equal((await json(s.base, "/api/state", { headers: evil })).res.status, 403);
  const post = await json(s.base, "/api/command", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...evil },
    body: JSON.stringify({ acao: "silenciar" }),
  });
  assert.equal(post.res.status, 403);
  // Host legítimo de loopback continua funcionando.
  assert.equal((await json(s.base, "/api/state")).res.status, 200);
});

test("validateBrokerUrl: claro só no loopback, rede exige mqtts", async () => {
  const { validateBrokerUrl } = await import("./server.mjs?broker=1");
  assert.equal(validateBrokerUrl("mqtt://localhost:1883"), null);
  assert.equal(validateBrokerUrl("mqtt://127.0.0.1:1883"), null);
  assert.ok(validateBrokerUrl("mqtt://192.168.1.10:1883"));
  assert.equal(validateBrokerUrl("mqtts://192.168.1.10:8883"), null);
  assert.ok(validateBrokerUrl("http://localhost:1883"));
  // Bancada em claro nunca com credencial real (ESP-09).
  assert.ok(validateBrokerUrl("mqtt://" + "painel" + ":" + "segredo" + "@localhost:1883"));
  assert.equal(validateBrokerUrl("mqtts://127.0.0.1:8883"), null);
});
