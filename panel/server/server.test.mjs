// ruido-nr15 — testes do servidor do painel (Node test runner, sem dependência).
//
// Cobrem: health/state/history, validação de comando (allowlist), relatório
// (html/csv/json + formato inválido), validação de telemetria MQTT (estado
// fora da allowlist e valores fora de faixa são descartados), telemetria
// malformada que nunca quebra o painel (A10), headers de segurança (A7) e
// erro genérico sem vazar detalhe (A8).
//
// Rodar: `npm test` em panel/ (usa RUIDO_NR15_DATA_DIR temporário).
import { mkdtempSync } from "node:fs";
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
