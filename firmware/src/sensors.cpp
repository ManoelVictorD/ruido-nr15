// ruido-nr15 — amostragem do MAX9814 (implementação; ver sensors.h).
#include "sensors.h"

#include <math.h>

namespace ruidonr15 {

float adcRms(const uint16_t* samples, size_t count) {
  if (samples == nullptr || count == 0) return -1.0f;
  float mean = 0.0f;
  for (size_t i = 0; i < count; i++) mean += static_cast<float>(samples[i]);
  mean /= static_cast<float>(count);
  float acc = 0.0f;
  for (size_t i = 0; i < count; i++) {
    const float d = static_cast<float>(samples[i]) - mean;
    acc += d * d;
  }
  const float rms = sqrtf(acc / static_cast<float>(count));
  if (!(rms > 0.0f)) return -1.0f;
  return rms;
}

float adcToVolts(float rmsAdc) {
  if (!(rmsAdc > 0.0f)) return -1.0f;
  return rmsAdc * 3.3f / 4095.0f;
}

bool sensorSamplesOk(const uint16_t* samples, size_t count) {
  if (samples == nullptr || count == 0) return false;
  bool allZero = true;
  bool allMax = true;
  uint16_t minV = samples[0];
  uint16_t maxV = samples[0];
  for (size_t i = 0; i < count; i++) {
    if (samples[i] != 0) allZero = false;
    if (samples[i] != 4095) allMax = false;
    if (samples[i] < minV) minV = samples[i];
    if (samples[i] > maxV) maxV = samples[i];
  }
  if (allZero || allMax) return false;
  // Sem variação nenhuma = microfone desconectado ou ADC travado.
  if (maxV == minV) return false;
  return true;
}

}  // namespace ruidonr15
