// ruido-nr15 — máquina de estados (implementação; ver state.h).
#include "state.h"

#include "noise.h"

namespace ruidonr15 {

const char* stateName(NoiseState state) {
  switch (state) {
    case NoiseState::kNormal:
      return "normal";
    case NoiseState::kAtencao:
      return "atencao";
    case NoiseState::kAlerta:
      return "alerta";
    case NoiseState::kCritico:
      return "critico";
    case NoiseState::kFalha:
      return "falha";
  }
  return "falha";
}

namespace {

int rank(NoiseState s) {
  switch (s) {
    case NoiseState::kNormal:
      return 0;
    case NoiseState::kAtencao:
      return 1;
    case NoiseState::kAlerta:
      return 2;
    case NoiseState::kCritico:
      return 3;
    case NoiseState::kFalha:
      return 4;
  }
  return 4;
}

NoiseState targetState(float levelDb, float dosePct) {
  if (dosePct >= 100.0f) return NoiseState::kCritico;
  if (levelDb >= 90.0f) return NoiseState::kCritico;
  if (levelDb >= kLimitDb) return NoiseState::kAlerta;
  if (levelDb >= kActionLevelDb) return NoiseState::kAtencao;
  return NoiseState::kNormal;
}

}  // namespace

NoiseState step(Machine& ctx, float levelDb, float dosePct, bool sensorOk) {
  if (!sensorOk) {
    ctx.state = NoiseState::kFalha;
    ctx.sustainSeconds = 0;
    ctx.hasSustainTarget = false;
    return ctx.state;
  }
  if (ctx.state == NoiseState::kFalha) {
    // Sensor voltou: recomeça do normal (a dose acumulada não se perde).
    ctx.state = NoiseState::kNormal;
    ctx.sustainSeconds = 0;
    ctx.hasSustainTarget = false;
  }
  if (ctx.doseLatched) {
    ctx.state = NoiseState::kCritico;
    return ctx.state;
  }
  if (dosePct >= 100.0f) {
    ctx.doseLatched = true;
    ctx.state = NoiseState::kCritico;
    return ctx.state;
  }

  const NoiseState target = targetState(levelDb, dosePct);
  if (rank(target) > rank(ctx.state)) {
    if (!ctx.hasSustainTarget || ctx.sustainTarget != target) {
      ctx.sustainTarget = target;
      ctx.hasSustainTarget = true;
      ctx.sustainSeconds = 1;
    } else {
      ctx.sustainSeconds += 1;
    }
    if (ctx.sustainSeconds >= kSustainSeconds) {
      ctx.state = target;
      ctx.sustainSeconds = 0;
      ctx.hasSustainTarget = false;
    }
    return ctx.state;
  }
  if (rank(target) < rank(ctx.state)) {
    float exitLevel = 0.0f;
    switch (ctx.state) {
      case NoiseState::kCritico:
        exitLevel = 90.0f - kHysteresisDb;
        break;
      case NoiseState::kAlerta:
        exitLevel = kLimitDb - kHysteresisDb;
        break;
      default:
        exitLevel = kActionLevelDb - kHysteresisDb;
        break;
    }
    if (levelDb < exitLevel) ctx.state = target;
    ctx.sustainSeconds = 0;
    ctx.hasSustainTarget = false;
    return ctx.state;
  }
  ctx.sustainSeconds = 0;
  ctx.hasSustainTarget = false;
  return ctx.state;
}

void silence(Machine& ctx, uint32_t nowMs, uint32_t minutes) {
  ctx.silencedUntilMs = nowMs + minutes * 60UL * 1000UL;
}

bool isSilenced(const Machine& ctx, uint32_t nowMs) {
  return nowMs < ctx.silencedUntilMs;
}

void resetDose(Machine& ctx) {
  ctx.doseLatched = false;
  if (ctx.state == NoiseState::kCritico) ctx.state = NoiseState::kAlerta;
  ctx.sustainSeconds = 0;
  ctx.hasSustainTarget = false;
}

}  // namespace ruidonr15
