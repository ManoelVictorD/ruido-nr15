// ruido-nr15 — máquina de estados (espelho de simulator/src/stateMachine.ts).
//
// Estados: normal / atencao / alerta / critico / falha.
// - Sobe de estado após 10 s sustentados no nível (evita alarme por pico).
// - Histerese de 3 dB na descida.
// - `critico` por dose ≥ 100% é TRAVADO: só sai com reset de dose.
// - Sensor fora da faixa → `falha` imediatamente (fail-safe: nunca falso "normal").
#pragma once

#include <stdbool.h>
#include <stdint.h>

namespace ruidonr15 {

enum class NoiseState : uint8_t { kNormal = 0, kAtencao, kAlerta, kCritico, kFalha };

inline constexpr uint32_t kSustainSeconds = 10;
inline constexpr float kHysteresisDb = 3.0f;

struct Machine {
  NoiseState state = NoiseState::kNormal;
  // Sustain por alvo: segundos contínuos mirando o MESMO estado-alvo.
  // Trocar de alvo zera a contagem (9 s critico + 1 s alerta não sobe).
  uint32_t sustainSeconds = 0;
  NoiseState sustainTarget = NoiseState::kNormal;
  bool hasSustainTarget = false;
  bool doseLatched = false;
  // Buzzer silenciado até este instante (millis()). 0 = não silenciado.
  uint32_t silencedUntilMs = 0;
};

const char* stateName(NoiseState state);

// Um passo de 1 s da máquina. `sensorOk=false` força `falha` imediatamente.
NoiseState step(Machine& ctx, float levelDb, float dosePct, bool sensorOk);

// Silencia o buzzer por `minutes` minutos (padrão: 5).
void silence(Machine& ctx, uint32_t nowMs, uint32_t minutes = 5);
bool isSilenced(const Machine& ctx, uint32_t nowMs);

// Zera a dose acumulada e destrava o crítico por dose.
void resetDose(Machine& ctx);

}  // namespace ruidonr15
