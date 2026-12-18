// A69 — regressão do achado A62 da auditoria quíntupla 14/12/2026:
// o firmware não pode ter caminho MQTT em texto claro nem anônimo.
// Teste estático sobre o fonte (o build PlatformIO roda no CI próprio).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const main = readFileSync(join(raiz, "firmware", "src", "main.cpp"), "utf8");
const exemplo = readFileSync(join(raiz, "firmware", "src", "secrets.h.example"), "utf8");
const brokerPadrao = readFileSync(join(raiz, "mosquitto", "mosquitto.conf"), "utf8");
const brokerBancada = readFileSync(join(raiz, "mosquitto", "mosquitto.bancada.conf"), "utf8");
const composePadrao = readFileSync(join(raiz, "docker-compose.yml"), "utf8");

test("firmware só tem cliente TLS (sem WiFiClient em texto claro)", () => {
  assert.ok(!main.includes("#include <WiFiClient.h>"));
  assert.ok(!/static WiFiClient\s/.test(main));
  assert.ok(main.includes("WiFiClientSecure"));
  assert.ok(!main.includes(".setInsecure("));
});

test("padrão seguro: porta 8883 e falha fechada sem CA/credencial", () => {
  assert.ok(!main.includes("1883"));
  assert.ok(!exemplo.includes("1883"));
  assert.ok(exemplo.includes("8883"));
  assert.ok(main.includes("#error"));
});

test("broker padrão seguro: TLS 8883 + auth + ACL, sem texto claro (ESP-09)", () => {
  assert.ok(brokerPadrao.includes("listener 8883 127.0.0.1"));
  assert.ok(brokerPadrao.includes("allow_anonymous false"));
  assert.ok(brokerPadrao.includes("password_file"));
  assert.ok(brokerPadrao.includes("acl_file"));
  assert.ok(!/^listener 1883/m.test(brokerPadrao));
  assert.ok(!brokerPadrao.includes("allow_anonymous true"));
  assert.ok(composePadrao.includes("127.0.0.1:8883:8883"));
  assert.ok(!composePadrao.includes("1883:1883"));
});

test("bancada é explícita, loopback e rotulada insegura", () => {
  assert.ok(brokerBancada.includes("listener 1883 127.0.0.1"));
  assert.ok(brokerBancada.includes("INSEGURO"));
});
