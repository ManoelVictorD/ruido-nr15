/**
 * ruido-nr15 — CLI do simulador.
 *
 * Uso:
 *   npm run sim                        # escritório, sem broker (modo seco)
 *   npm run sim -- --scenario fabrica  # chão de fábrica
 *   npm run sim -- --scenario pico     # impactos
 *   npm run sim -- --scenario sensor-fault
 *   MQTT_BROKER=mqtt://localhost:1883 npm run sim -- --scenario fabrica
 *
 * Sem MQTT_BROKER, a telemetria sai no stdout (demonstração sem nada).
 * Com broker, publica em ruido-nr15/telemetria (retain) e escuta
 * ruido-nr15/comando — o painel não sabe a diferença para o ESP32 real.
 */
import mqtt from "mqtt";
import {
  isScenario,
  maskBrokerUrl,
  validateBrokerUrl,
  SCENARIOS,
  Simulator,
  TOPICS,
  type CommandAction,
} from "./simulator.js";

const args = process.argv.slice(2);
function arg(name: string, fallback: string): string {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}

const scenarioArg = arg("--scenario", "escritorio");
if (!isScenario(scenarioArg)) {
  console.error(
    `ruido-nr15: cenário inválido "${scenarioArg}". Válidos: ${SCENARIOS.join(", ")}.`,
  );
  process.exit(2);
}
const scenario = scenarioArg;
const broker = process.env.MQTT_BROKER ?? "";

const sim = new Simulator({
  scenario,
  publish: (topic, payload) => {
    if (client) {
      client.publish(topic, payload, { retain: topic === TOPICS.telemetry });
    } else {
      console.log(`[${topic}] ${payload}`);
    }
  },
});

let client: mqtt.MqttClient | null = null;
if (broker) {
  const brokerError = validateBrokerUrl(broker);
  if (brokerError) {
    console.error(`ruido-nr15: ${brokerError}`);
    process.exit(2);
  }
  client = mqtt.connect(broker);
  client.on("connect", () => {
    // Log só com host mascarado — a URL pode conter credencial (nunca logar).
    console.log(`ruido-nr15: simulador conectado ao broker ${maskBrokerUrl(broker)} (cenário ${scenario})`);
    client!.subscribe(TOPICS.command);
  });
  client.on("message", (_topic, message) => {
    try {
      if (message.length > 4096) throw new Error("payload grande demais");
      const parsed = JSON.parse(message.toString()) as { acao: CommandAction; valor?: string };
      if (!["silenciar", "resetar_dose", "cenario"].includes(parsed.acao)) {
        throw new Error("ação fora da allowlist");
      }
      if (parsed.valor !== undefined && typeof parsed.valor !== "string") {
        throw new Error("valor inválido");
      }
      console.log(`comando recebido: ${parsed.acao} → ${sim.handleCommand(parsed.acao, parsed.valor)}`);
    } catch {
      console.log("comando inválido ignorado (JSON malformado ou ação ausente)");
    }
  });
  client.on("error", (err) => console.error("MQTT:", err.message));
} else {
  console.log(
    `ruido-nr15: simulador em modo seco (sem broker; cenário ${scenario}). ` +
      `Defina MQTT_BROKER=mqtt://localhost:1883 para publicar de verdade.`,
  );
}

sim.start();
process.on("SIGINT", () => {
  sim.stop();
  client?.end();
  process.exit(0);
});
