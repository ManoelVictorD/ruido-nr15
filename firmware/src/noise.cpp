// ruido-nr15 — matemática NR-15 (implementação; ver noise.h).
#include "noise.h"

#include <math.h>

namespace ruidonr15 {

float allowedTimeMinutes(float levelDb) {
  if (!isfinite(levelDb)) return 0.0f;
  if (levelDb < kLimitDb) return INFINITY;
  if (levelDb > kMaxPermittedDb) return 0.0f;
  for (size_t i = 0; i < kNr15TableSize; i++) {
    if (levelDb == kNr15Table[i].levelDb) return kNr15Table[i].maxMinutes;
    if (levelDb < kNr15Table[i].levelDb) {
      const Nr15Point prev = kNr15Table[i - 1];
      const Nr15Point next = kNr15Table[i];
      const float frac = (levelDb - prev.levelDb) / (next.levelDb - prev.levelDb);
      const float logT = log10f(prev.maxMinutes) +
                         frac * (log10f(next.maxMinutes) - log10f(prev.maxMinutes));
      return powf(10.0f, logT);
    }
  }
  return kNr15Table[kNr15TableSize - 1].maxMinutes;  // nível 115
}

float doseForExposure(float levelDb, float minutes) {
  if (minutes <= 0.0f || !isfinite(levelDb)) return 0.0f;
  // Teto tabelado: acima de 115 dB a dose acumula como se fosse 115
  // (7 min) — finita e proporcional ao tempo. Um pico de 1 s não trava a
  // dose em 100% pelo turno; a proibição (> 115) é sinalizada por
  // isProhibitedLevel/evento de pico e pelo relatório (nunca conforme).
  const float capped = levelDb > kMaxPermittedDb ? kMaxPermittedDb : levelDb;
  const float allowed = allowedTimeMinutes(capped);
  if (!isfinite(allowed) || allowed <= 0.0f) return 0.0f;  // abaixo do limite
  return (minutes / allowed) * 100.0f;
}

bool isProhibitedLevel(float levelDb) {
  return isfinite(levelDb) && levelDb > kMaxPermittedDb;
}

float totalDose(const float* levelsDb, const float* minutes, size_t count) {
  float dose = 0.0f;
  for (size_t i = 0; i < count; i++) dose += doseForExposure(levelsDb[i], minutes[i]);
  return dose;
}

float leq(const float* levelsDb, size_t count) {
  if (count == 0) return -1.0f;
  float sum = 0.0f;
  for (size_t i = 0; i < count; i++) {
    if (!isfinite(levelsDb[i])) return -1.0f;
    sum += powf(10.0f, levelsDb[i] / 10.0f);
  }
  return 10.0f * log10f(sum / static_cast<float>(count));
}

float nen(const float* levelsDb, const float* minutes, size_t count) {
  float energy = 0.0f;
  for (size_t i = 0; i < count; i++) {
    if (!isfinite(levelsDb[i]) || minutes[i] <= 0.0f) continue;
    energy += (minutes[i] / kShiftMinutes) * powf(10.0f, levelsDb[i] / 10.0f);
  }
  if (energy <= 0.0f) return -1.0f;
  return 10.0f * log10f(energy);
}

float minutesRemaining(float levelDb, float dosePct) {
  if (dosePct >= 100.0f) return 0.0f;
  const float allowed = allowedTimeMinutes(levelDb);
  if (!isfinite(allowed)) return -1.0f;
  if (allowed == 0.0f) return 0.0f;
  return allowed * (1.0f - dosePct / 100.0f);
}

float dbFromRms(float rmsVolts, float offsetDb) {
  if (!(rmsVolts > 0.0f) || !isfinite(rmsVolts)) return -1.0f;
  return 20.0f * log10f(rmsVolts) + offsetDb;
}

int classifyLevel(float levelDb) {
  if (levelDb < 55.0f) return 0;  // silêncio
  if (levelDb < kActionLevelDb) return 1;
  if (levelDb < kLimitDb) return 2;
  if (levelDb < 90.0f) return 3;
  return 4;
}

}  // namespace ruidonr15
