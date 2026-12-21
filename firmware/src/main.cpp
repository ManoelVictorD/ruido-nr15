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
//   apaga o histórico de eventos do painel. O comando MQTT é analisado por
//   um parser JSON ESTRITO (command.cpp): "resetar_dose" dentro de outro
//   campo não executa nada.
// - Broker: o ESP32 está na LAN, então o broker precisa escutar na LAN —
//   e aí ele EXIGE autenticação (usuário/senha + ACL) E TLS (porta 8883,
//   obrigatório — A62). Configure MQTT_USERNAME/MQTT_PASSWORD/
//   MQTT_USE_TLS=1/MQTT_CA_CERT no secrets.h; sem isso não conecta. O Mosquitto loopback do docker-compose é só
//   para simulador/painel na mesma máquina — ele NÃO alcança o ESP32.
//   Ver docs/architecture.md (dois modos de broker).
// - O nível medido é dB estimado SEM ponderação A (MAX9814 sem filtro A);
//   o campo `db_a` da telemetria mantém o nome por compatibilidade.
//
// Pinos (ver docs/fiacao.md):
//   MAX9814 OUT -> GPIO 34 (ADC) | Buzzer -> GPIO 25 | LED -> GPIO 2
//   Botão silenciar -> GPIO 0
#include <Arduino.h>
#include <esp_task_wdt.h>
#include <Preferences.h>
#include "esp09_guard.h"
#include "esp09_ota.h"
#include <PubSubClient.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>

#include "command.h"
#include "noise.h"
#include "sensors.h"
#include "state.h"

// Wi-Fi via secrets.h (gerado a partir de .env, nunca commitado).
// Sem secrets.h (ex.: build no CI), usa placeholders — o firmware compila,
// mas só conecta quando o arquivo real existe.
#if __has_include("secrets.h")
#include "secrets.h"
#define RUIDO_SECRETS_PRESENT 1
#else
#define WIFI_SSID ""
#define WIFI_PASSWORD ""
#define MQTT_BROKER "192.168.0.100"
#define MQTT_PORT 8883
#define MQTT_USERNAME ""
#define MQTT_PASSWORD ""
#define MQTT_USE_TLS 1
#define MQTT_CA_CERT ""
#endif
// secrets.h antigos (sem os campos novos): o padrão é SEGURO (TLS ligado);
// sem CA/credencial o firmware simplesmente não conecta (falha fechada).
#ifndef MQTT_USERNAME
#define MQTT_USERNAME ""
#endif
#ifndef MQTT_PASSWORD
#define MQTT_PASSWORD ""
#endif
#ifndef MQTT_USE_TLS
#define MQTT_USE_TLS 1
#endif
#ifndef MQTT_CA_CERT
#define MQTT_CA_CERT ""
#endif
// A62 (auditoria 14/12/2026): o ESP32 fala com o broker pela LAN — nunca
// por loopback. Texto claro na LAN expõe telemetria e o comando
// resetar_dose a qualquer aparelho da rede, então secrets.h real com
// MQTT_USE_TLS 0 NÃO compila. TLS + usuário/senha + CA são obrigatórios.
#if defined(RUIDO_SECRETS_PRESENT) && !MQTT_USE_TLS
#error "MQTT_USE_TLS 0 com secrets.h real: TLS com CA e obrigatorio na LAN (A62); configure MQTT_USE_TLS 1, MQTT_PORT 8883, MQTT_CA_CERT e usuario/senha"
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
static constexpr const char* kMqttTopicStatus = "ruido-nr15/status";
// QoS declarado (A127, ESP-09): will e subscribe de comando em QoS 1
// (pelo menos uma vez); publish do PubSubClient é QoS 0 por limite da
// biblioteca, compensado pela telemetria periódica retida.
static constexpr uint8_t kMqttQosWill = 1;
static constexpr uint8_t kMqttQosSubscribe = 1;

// Só existe cliente TLS neste firmware (A62): WiFiClient (texto claro)
// nem é incluído; sem CA/credencial, ensureMqtt() recusa conectar.
static WiFiClientSecure wifiClient;
static PubSubClient mqtt(wifiClient);
static bool tlsConfigured = true;  // false = TLS pedido sem CA: não conecta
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
static bool peakAbove115 = false;

static void publishEvent(const char* tipo, const String& detalhe) {
  if (!mqtt.connected()) return;
  char buf[256];
  snprintf(buf, sizeof(buf), "{\"tipo\":\"%s\",\"detalhe\":\"%s\",\"ts\":%lu}",
           tipo, detalhe.c_str(), millis());
  mqtt.publish(kMqttTopicEvents, buf);
}

static void onMqttCommand(char* topic, byte* payload, unsigned int length) {
  (void)topic;
  // Parser estrito (command.cpp): JSON plano, chaves/ações em allowlist.
  // "resetar_dose" como substring em outro campo NÃO executa nada.
  Command cmd;
  if (!parseCommand(reinterpret_cast<const char*>(payload), length, cmd)) return;
  if (cmd.action == CommandAction::kSilenciar) {
    silence(machine, millis());
    publishEvent("comando", "buzzer silenciado por 5 min (painel)");
  } else if (cmd.action == CommandAction::kResetarDose) {
    dosePct = 0.0f;
    energySeconds = 0.0;
    leqCount = 0;
    peakAbove115 = false;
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
  if (strlen(MQTT_CA_CERT) > 0) {
    wifiClient.setCACert(MQTT_CA_CERT);
  } else {
    // TLS sem CA não é TLS de verdade: falha fechado (não conecta) em vez
    // de setInsecure silencioso. Preencha MQTT_CA_CERT no secrets.h.
    tlsConfigured = false;
    Serial.println("ruido-nr15: sem MQTT_CA_CERT — MQTT desativado (falha fechada)");
  }
  mqtt.setServer(MQTT_BROKER, MQTT_PORT);
  mqtt.setCallback(onMqttCommand);
  // Buffer suficiente para telemetria + eventos (padrão 256 é curto).
  mqtt.setBufferSize(512);
}

static void ensureMqtt() {
  if (!tlsConfigured) return;
  if (WiFi.status() != WL_CONNECTED) return;
  if (mqtt.connected()) return;
  // Autenticação obrigatória (A62): sem usuário/senha não conecta —
  // nunca anônimo, o broker do ESP32 está na LAN, não em loopback.
  if (strlen(MQTT_USERNAME) == 0 || strlen(MQTT_PASSWORD) == 0) return;
  // LWT (A127, ESP-09): queda do aparelho vira "offline" retido no
  // broker; ao conectar, "online" retido substitui.
  const bool ok = mqtt.connect("ruido-nr15-esp32", MQTT_USERNAME,
                               MQTT_PASSWORD, kMqttTopicStatus,
                               kMqttQosWill, true, "offline");
  if (ok) {
    mqtt.publish(kMqttTopicStatus, "online", true);
    mqtt.subscribe(kMqttTopicCommand, kMqttQosSubscribe);
  }
}

// Uma janela de amostragem do microfone → dB estimado, sem ponderação A
// (ou -1 sem sinal). O rótulo não promete dB(A): não há filtro A.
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

// ESP-09 (2026-12-21): sequencia monotonica de versao persistida em
// NVS (anti-rollback). Downgrade detectado na partida fica registrado
// e sinalizado; a recusa na instalacao exige OTA assinado A/B e
// secure boot em hardware, aberto nomeado em docs/ESPECIALISTAS.md.
// O alerta local nunca e desligado por isto: aparelho de seguranca
// mudo e pior que aparelho em versao antiga sinalizada.
static constexpr uint32_t kFirmwareSeqEsp09 = 2;
static bool g_downgrade_detectado_esp09 = false;
static uint8_t g_medicao_esp09[32] = {};
static void VerificarAntiRollbackEsp09() {
  Preferences prefs_esp09;
  prefs_esp09.begin("esp09", false);
  const uint32_t persistida = prefs_esp09.getUInt("fw_seq", 0);
  if (ruidonr::DecidirVersao(kFirmwareSeqEsp09, persistida) ==
      ruidonr::DecisaoVersao::kDowngradeRecusado) {
    g_downgrade_detectado_esp09 = true;
    Serial.println("ESP-09: downgrade recusado, sequencia persistida maior");
  }
  // A sequencia persistida so avanca na confirmacao de saude da
  // imagem (Esp09OtaSaudeTick no loop): imagem nova que nao
  // confirma retorna a anterior sem virar downgrade.
  prefs_esp09.end();
  Serial.printf("ESP-09: sequencia %u, downgrade detectado: %s\n",
                static_cast<unsigned>(kFirmwareSeqEsp09),
                g_downgrade_detectado_esp09 ? "sim" : "nao");
  char particao_esp09[17] = "desconhecida";
  uint8_t hash_imagem_esp09[32] = {};
  ruidonr::ota_aparelho::ParticaoAtiva(particao_esp09, sizeof(particao_esp09));
  ruidonr::ota_aparelho::HashImagemAtiva(hash_imagem_esp09);
  ruidonr::MedirFirmwareCompleta("ruido-nr15", kFirmwareSeqEsp09, "producao",
                              particao_esp09, hash_imagem_esp09,
                              g_medicao_esp09);
  Serial.printf("ESP-09: medicao %02x%02x%02x%02x\n", g_medicao_esp09[0],
                g_medicao_esp09[1], g_medicao_esp09[2], g_medicao_esp09[3]);
}

void setup() {
  // Watchdog de tarefa (ESP-09): loop travado por mais de 30 s
  // reinicia o aparelho em vez de congelar o alerta local.
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
  esp_task_wdt_config_t wdt_cfg_esp09 = {.timeout_ms = 30000,
                                         .idle_core_mask = 0,
                                         .trigger_panic = true};
  esp_task_wdt_init(&wdt_cfg_esp09);
#else
  esp_task_wdt_init(30, true);
#endif
  esp_task_wdt_add(nullptr);
  VerificarAntiRollbackEsp09();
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
  ruidonr::ota_aparelho::Esp09OtaSaudeTick(kFirmwareSeqEsp09);
  esp_task_wdt_reset();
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

  // Acumula dose e energia (1 s por ciclo). Dose com teto tabelado em
  // 115 dB + evento de pico por excursão: 1 s acima de 115 não trava a
  // dose em 100% pelo turno (a proibição é sinalizada, não vira infinito).
  if (sensorOk && levelDb >= 0.0f) {
    dosePct += doseForExposure(levelDb, 1.0f / 60.0f);
    if (isProhibitedLevel(levelDb)) {
      if (!peakAbove115) {
        peakAbove115 = true;
        char detail[128];
        snprintf(detail, sizeof(detail),
                 "pico acima de 115 dB (estimado, sem ponderacao A): %.1f dB - "
                 "exposicao nao permitida sem protecao (NR-15)",
                 levelDb);
        publishEvent("pico", String(detail));
      }
    } else {
      peakAbove115 = false;
    }
    energySeconds += pow(10.0, levelDb / 10.0);
    leqWindow[leqCount % 60] = levelDb;
    if (leqCount < 60) leqCount++;
  }
  const float doseShown = dosePct;
  const float nenValue = energySeconds > 0.0
                             ? 10.0f * log10f(static_cast<float>(energySeconds / (480.0 * 60.0)))
                             : -1.0f;
  const float leq1min = leq(leqWindow, leqCount);

  const NoiseState state = step(machine, levelDb >= 0.0f ? levelDb : 0.0f,
                                doseShown, sensorOk);
  if (state != lastState) {
    char detail[128];
    snprintf(detail, sizeof(detail), "estado %s -> %s (%.1f dB (est.), dose %.1f%%)",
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
