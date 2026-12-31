import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { validateBrokerUrl } from "./nr15.mjs";

// MC/DC: broker em texto claro so passa sem credencial E em
// loopback; mqtts passa sempre. Cada condicao decide sozinha.
test("MC/DC do validador de broker MQTT", () => {
  assert.equal(validateBrokerUrl("mqtts://broker.exemplo:8883"), null);
  assert.equal(validateBrokerUrl("mqtt://127.0.0.1:1883"), null);
  assert.ok(validateBrokerUrl("mqtt://usuario:segredo@127.0.0.1:1883"));
  assert.ok(validateBrokerUrl("mqtt://broker.exemplo:1883"));
  assert.ok(validateBrokerUrl("http://127.0.0.1:1883"));
});
test("TLS do firmware, operador e padrao presentes", () => {
  const main = readFileSync("../firmware/src/main.cpp", "utf8");
  assert.ok(main.includes("WiFiClientSecure"));
  assert.ok(readFileSync("../docs/INSTRUCOES-CONTROLADOR.md", "utf8").includes("artigo 39"));
  assert.ok(readFileSync("../docs/CODIFICACAO-SEGURA.md", "utf8").includes("PW.5.1"));
  assert.ok(readFileSync("../docs/SLO.md", "utf8").includes("Caixa-preta"));
});
