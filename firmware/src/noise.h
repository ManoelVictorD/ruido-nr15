// ruido-nr15 — matemática da dose de ruído (NR-15, Anexo 1) e NEN (NHO-01).
//
// ESPELHO do simulador TypeScript (simulator/src/nr15.ts). As duas
// implementações precisam concordar: os testes nativos (firmware/test) e os
// testes Vitest (simulator/src/nr15.test.ts) conferem os mesmos valores.
//
// Tabela do Anexo 1 como referência legal + interpolação log-linear entre
// pontos. Abaixo de 85 dB(A): sem limite. Acima de 115 dB(A): não permitido.
#pragma once

#include <stddef.h>

namespace ruidonr15 {

// Limites da norma.
inline constexpr float kLimitDb = 85.0f;        // limite para 8 h (NR-15, Anexo 1)
inline constexpr float kActionLevelDb = 80.0f;  // nível de ação (NR-09)
inline constexpr float kMaxPermittedDb = 115.0f;
inline constexpr float kShiftMinutes = 480.0f;  // jornada de referência: 8 h

struct Nr15Point {
  float levelDb;
  float maxMinutes;
};

// Tabela do Anexo 1 da NR-15 (nível → tempo máximo diário).
inline constexpr Nr15Point kNr15Table[] = {
    {85, 480}, {86, 420}, {87, 360}, {88, 300}, {89, 270}, {90, 240},
    {91, 210}, {92, 180}, {93, 160}, {94, 135}, {95, 120}, {96, 105},
    {98, 75},  {100, 60}, {102, 45}, {104, 35}, {105, 30}, {106, 25},
    {108, 20}, {110, 15}, {112, 10}, {114, 8},  {115, 7},
};
inline constexpr size_t kNr15TableSize = sizeof(kNr15Table) / sizeof(kNr15Table[0]);

// Tempo máximo de exposição diária (minutos) para um nível (limites NR-15 em dB(A)).
// Retorna +INF abaixo de 85 dB(A) e 0 acima de 115 dB(A).
float allowedTimeMinutes(float levelDb);

// Dose parcial (%) de `minutes` minutos a um nível constante, com teto
// tabelado em 115 dB (acima disso acumula como 115): sempre finita.
float doseForExposure(float levelDb, float minutes);

// Nível acima do máximo permitido pela NR-15 (> 115 dB): nunca conforme.
bool isProhibitedLevel(float levelDb);

// Dose total (%) de faixas {nível, minutos} (finita, teto em 115 dB).
float totalDose(const float* levelsDb, const float* minutes, size_t count);

// Nível equivalente (Leq) de uma série de níveis instantâneos (média energética).
// Retorna -1 quando não há amostras.
float leq(const float* levelsDb, size_t count);

// NEN (dB(A), NHO-01) de faixas {nível, minutos}. Retorna -1 sem exposição.
float nen(const float* levelsDb, const float* minutes, size_t count);

// Tempo restante (min) no nível atual antes de 100% de dose.
// Retorna -1 quando não há limite prático; 0 quando a dose já estourou.
float minutesRemaining(float levelDb, float dosePct);

// Converte Vrms (V) do microfone em nível estimado em dB, SEM ponderação A
// (o MAX9814 não tem filtro A — o valor não promete dB(A); ver calibracao.md).
// offsetDb é a calibração da instalação (ver docs/calibracao.md).
// Retorna -1 quando rms <= 0 (sem sinal).
float dbFromRms(float rmsVolts, float offsetDb);

// Faixa de um nível instantâneo (para cores/rótulos): 0 silêncio, 1 normal,
// 2 ação, 3 alerta, 4 crítico.
int classifyLevel(float levelDb);

}  // namespace ruidonr15
