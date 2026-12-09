// ruido-nr15 — firmware ESP32.
//
// Mede o nível de ruído com microfone MAX9814, calcula a dose de ruído
// (NR-15, Anexo 1) e o NEN (NHO-01), e publica telemetria por MQTT.
//
// SEGURANÇA (ler antes de ligar):
// - O sensor caseiro NÃO é um dosímetro certificado. Este projeto é um
//   AUXÍLIO INDICATIVO para gestão preventiva de ruído — NÃO substitui
//   medição certificada (dosímetro calibrado, NHO-01) para fins legais,
//   laudos ou perícias. O aviso está no README, no painel e no relatório.
// - A decisão de alerta é LOCAL: se o Wi-Fi/MQTT cair, o buzzer e o LED
//   continuam funcionando. A rede só serve para telemetria.
// - Fail-safe: sensor fora da faixa → estado `falha` + buzzer intermitente,
//   nunca falso "normal".
// - Wi-Fi via secrets.h (gerado a partir de .env, nunca commitado).
// - O comando `resetar_dose` só zera a dose acumulada (novo turno); nunca
//   apaga o histórico de eventos do painel.
//
// Pinos (ver docs/fiacao.md):
//   MAX9814 OUT -> GPIO 34 (ADC) | Buzzer -> GPIO 25 | LED -> GPIO 2
//   Botão silenciar -> GPIO 0
#include <Arduino.h>
#include <PubSubClient.h>
#include <WiFi.h>
#include <WiFiClient.h>

#include "noise.h"
#include "sensors.h"
#include "state.h"

// Wi-Fi via secrets.h (gerado a partir de .env, nunca commitado).
// Sem secrets.h (ex.: build no CI), usa placeholders — o firmware compila,
// mas só conecta quando o arquivo real existe.
#if __has_include("secrets.h")
#include "secrets.h"
#else
#define WIFI_SSID ""
#define WIFI_PASSWORD ""
#define MQTT_BROKER "192.168.0.100"
#define MQTT_PORT 1883
#endif

using namespace ruidonr15;

// ---- pinos ----
static constexpr uint8_t kPinMic = 34;
static constexpr uint8_t kPinBuzzer = 25;
static constexpr uint8_t kPinLed = 2;
static constexpr uint8_t kPinSilenceButton = 0;

// ---- calibração (ajustar na instalação — ver docs/calibracao.md) ----
// Offset em dB somado a 20*log10(Vrms). Calibre contra um decibelímetro de
// referência (ou app calibrado) em ambiente conhecido.
static constexpr float kDbOffset = 94.0f;
// Amostras por janela de 1 s (100 ms de amostragem a ~1 kHz, 10 janelas/s).
static constexpr size_t kSamplesPerWindow = 100;
static constexpr uint8_t kWindowsPerSecond = 10;

// ---- MQTT ----
static constexpr const char* kMqttTopicTelemetry = "ruido-nr15/telemetria";
static constexpr const char* kMqttTopicEvents = "ruido-nr15/eventos";
static constexpr const char* kMqttTopicCommand = "ruido-nr15/comando";

static WiFiClient wifiClient;
static PubSubClient mqtt(wifiClient);
static Machine machine;
static float dosePct = 0.0f;
static double energySeconds = 0.0;  // Σ 10^(L/10) · dt (dt em segundos)
static float leqWindow[60];
static size_t leqCount = 0;
static NoiseState lastState = NoiseState::kNormal;
static unsigned long lastPublishMs = 0;
static unsigned long lastBuzzerToggleMs = 0;
static unsigned long lastSecondMs = 0;
static bool buzzerLevel = false;
static bool lastButtonState = HIGH;

static void publishEvent(const char* tipo, const String& detalhe) {
  if (!mqtt.connected()) return;
  char buf[256];
  snprintf(buf, sizeof(buf), "{\"tipo\":\"%s\",\"detalhe\":\"%s\",\"ts\":%lu}",
           tipo, detalhe.c_str(), millis());
  mqtt.publish(kMqttTopicEvents, buf);
}

static void onMqttCommand(char* topic, byte* payload, unsigned int length) {
  // Payload limitado: comando JSON curto. Maior que o buffer = ignorado.
  if (length >= 128) return;
  char buf[128];
  memcpy(buf, payload, length);
  buf[length] = '\0';
  const String msg(buf);
  if (msg.indexOf("\"silenciar\"") >= 0) {
    silence(machine, millis());
    publishEvent("comando", "buzzer silenciado por 5 min (painel)");
  } else if (msg.indexOf("\"resetar_dose\"") >= 0) {
    dosePct = 0.0f;
    energySeconds = 0.0;
    leqCount = 0;
    resetDose(machine);
    publishEvent("comando", "dose acumulada zerada (novo turno)");
  }
  // "cenario" é comando do simulador — o firmware ignora.
}

static void setupWifi() {
  if (String(WIFI_SSID).length() == 0) return;  // sem secrets.h: sem Wi-Fi
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 15000) {
    delay(500);
  }
}

static void setupMqtt() {
  mqtt.setServer(MQTT_BROKER, MQTT_PORT);
  mqtt.setCallback(onMqttCommand);
  // Buffer suficiente para telemetria + eventos (padrão 256 é curto).
  mqtt.setBufferSize(512);
}

static void ensureMqtt() {
  if (WiFi.status() != WL_CONNECTED) return;
  if (mqtt.connected()) return;
  if (mqtt.connect("ruido-nr15-esp32")) {
    mqtt.subscribe(kMqttTopicCommand);
  }
}

// Uma janela de amostragem do microfone → dB(A) estimado (ou -1 sem sinal).
static float readWindowDb(bool& sensorOk) {
  static uint16_t samples[kSamplesPerWindow];
  for (size_t i = 0; i < kSamplesPerWindow; i++) {
    samples[i] = static_cast<uint16_t>(analogRead(kPinMic));
    delay(1);
  }
  sensorOk = sensorSamplesOk(samples, kSamplesPerWindow);
  if (!sensorOk) return -1.0f;
  const float rmsAdc = adcRms(samples, kSamplesPerWindow);
  if (rmsAdc < 0.0f) {
    sensorOk = false;
    return -1.0f;
  }
  const float volts = adcToVolts(rmsAdc);
  float db = dbFromRms(volts, kDbOffset);
  if (db < 30.0f) db = 30.0f;
  if (db > 130.0f) db = 130.0f;
  return db;
}

void setup() {
  Serial.begin(115200);
  pinMode(kPinBuzzer, OUTPUT);
  pinMode(kPinLed, OUTPUT);
  pinMode(kPinSilenceButton, INPUT_PULLUP);
  analogReadResolution(12);
  analogSetAttenuation(ADC_11db);
  setupWifi();
  setupMqtt();
  lastSecondMs = millis();
  lastPublishMs = millis();
  Serial.println("ruido-nr15: firmware iniciado (sensor MAX9814, dose NR-15)");
}

void loop() {
  // 10 janelas de 100 ms = 1 s de medição por ciclo.
  float windowSumDb = 0.0f;
  uint8_t validWindows = 0;
  bool sensorOk = true;
  for (uint8_t w = 0; w < kWindowsPerSecond; w++) {
    bool ok = true;
    const float db = readWindowDb(ok);
    if (!ok) sensorOk = false;
    if (ok && db >= 0.0f) {
      windowSumDb += powf(10.0f, db / 10.0f);
      validWindows++;
    }
  }
  const float levelDb =
      validWindows > 0 ? 10.0f * log10f(windowSumDb / validWindows) : -1.0f;

  // Acumula dose e energia (1 s por ciclo).
  if (sensorOk && levelDb >= 0.0f) {
    const float allowed = allowedTimeMinutes(levelDb);
    if (allowed == 0.0f) {
      dosePct = INFINITY;
    } else if (isfinite(allowed)) {
      dosePct += (1.0f / 60.0f / allowed) * 100.0f;
    }
    energySeconds += pow(10.0, levelDb / 10.0);
    leqWindow[leqCount % 60] = levelDb;
    if (leqCount < 60) leqCount++;
  }
  const float doseShown = isfinite(dosePct) ? dosePct : 100.0f;
  const float nenValue = energySeconds > 0.0
                             ? 10.0f * log10f(static_cast<float>(energySeconds / (480.0 * 60.0)))
                             : -1.0f;
  const float leq1min = leq(leqWindow, leqCount);

  const NoiseState state = step(machine, levelDb >= 0.0f ? levelDb : 0.0f,
                                doseShown, sensorOk);
  if (state != lastState) {
    char detail[128];
    snprintf(detail, sizeof(detail), "estado %s -> %s (%.1f dB(A), dose %.1f%%)",
             stateName(lastState), stateName(state),
             levelDb >= 0.0f ? levelDb : 0.0f, doseShown);
    publishEvent("estado", String(detail));
    lastState = state;
  }

  // Botão físico: silencia o buzzer por 5 min.
  const bool buttonState = digitalRead(kPinSilenceButton);
  if (lastButtonState == HIGH && buttonState == LOW) {
    silence(machine, millis());
    publishEvent("comando", "buzzer silenciado por 5 min (botao fisico)");
  }
  lastButtonState = buttonState;

  // Buzzer + LED (decisão local — não depende da rede).
  const bool silenced = isSilenced(machine, millis());
  bool buzzerOn = false;
  if (!silenced) {
    if (state == NoiseState::kCritico) {
      buzzerOn = true;  // contínuo
    } else if (state == NoiseState::kAlerta) {
      // intermitente (500 ms)
      if (millis() - lastBuzzerToggleMs >= 500) {
        buzzerLevel = !buzzerLevel;
        lastBuzzerToggleMs = millis();
      }
      buzzerOn = buzzerLevel;
    } else if (state == NoiseState::kFalha) {
      if (millis() - lastBuzzerToggleMs >= 1000) {
        buzzerLevel = !buzzerLevel;
        lastBuzzerToggleMs = millis();
      }
      buzzerOn = buzzerLevel;
    }
  }
  digitalWrite(kPinBuzzer, buzzerOn ? HIGH : LOW);
  digitalWrite(kPinLed, state == NoiseState::kNormal ? LOW : HIGH);

  // Telemetria a cada 2 s.
  if (millis() - lastPublishMs >= 2000) {
    lastPublishMs = millis();
    ensureMqtt();
    mqtt.loop();
    if (mqtt.connected()) {
      char buf[512];
      const float remaining = minutesRemaining(levelDb >= 0.0f ? levelDb : 0.0f, doseShown);
      snprintf(buf, sizeof(buf),
               "{\"db_a\":%.1f,\"leq_1min\":%.1f,\"dose_pct\":%.2f,\"nen_db\":%.1f,"
               "\"tempo_restante_min\":%.1f,\"estado\":\"%s\",\"ts\":%lu}",
               levelDb, leq1min, doseShown, nenValue, remaining,
               stateName(state), millis());
      mqtt.publish(kMqttTopicTelemetry, buf, true);
    }
  }
  mqtt.loop();
}
