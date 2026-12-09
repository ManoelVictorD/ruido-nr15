// ruido-nr15 — testes nativos (Unity, PlatformIO env:native).
//
// Conferem a MESMA matemática do simulador TypeScript (simulator/src/*.test.ts):
// tabela do Anexo 1, dose, Leq, NEN, máquina de estados e amostragem do MAX9814.
#include <unity.h>

#include <math.h>

#include "noise.h"
#include "sensors.h"
#include "state.h"

using namespace ruidonr15;

void setUp() {}
void tearDown() {}

void test_allowed_time_reproduces_nr15_table() {
  // Pontos de referência do Anexo 1 (valores exatos da tabela).
  TEST_ASSERT_FLOAT_WITHIN(0.5f, 480.0f, allowedTimeMinutes(85.0f));
  TEST_ASSERT_FLOAT_WITHIN(0.5f, 240.0f, allowedTimeMinutes(90.0f));
  TEST_ASSERT_FLOAT_WITHIN(0.5f, 120.0f, allowedTimeMinutes(95.0f));
  TEST_ASSERT_FLOAT_WITHIN(0.5f, 60.0f, allowedTimeMinutes(100.0f));
  TEST_ASSERT_FLOAT_WITHIN(0.5f, 30.0f, allowedTimeMinutes(105.0f));
  TEST_ASSERT_FLOAT_WITHIN(0.5f, 15.0f, allowedTimeMinutes(110.0f));
  TEST_ASSERT_FLOAT_WITHIN(0.5f, 300.0f, allowedTimeMinutes(88.0f));
  TEST_ASSERT_FLOAT_WITHIN(0.5f, 7.0f, allowedTimeMinutes(115.0f));
  // Abaixo de 85: sem limite. Acima de 115: não permitido.
  TEST_ASSERT_TRUE(isinf(allowedTimeMinutes(80.0f)));
  TEST_ASSERT_FLOAT_WITHIN(0.01f, 0.0f, allowedTimeMinutes(120.0f));
}

void test_dose_basics() {
  TEST_ASSERT_FLOAT_WITHIN(0.01f, 100.0f, doseForExposure(85.0f, 480.0f));
  TEST_ASSERT_FLOAT_WITHIN(0.01f, 100.0f, doseForExposure(90.0f, 240.0f));
  TEST_ASSERT_FLOAT_WITHIN(0.01f, 50.0f, doseForExposure(90.0f, 120.0f));
  TEST_ASSERT_FLOAT_WITHIN(0.01f, 0.0f, doseForExposure(80.0f, 480.0f));
  TEST_ASSERT_TRUE(isinf(doseForExposure(118.0f, 1.0f)));
  const float levels[] = {85.0f, 90.0f};
  const float minutes[] = {240.0f, 120.0f};
  TEST_ASSERT_FLOAT_WITHIN(0.01f, 100.0f, totalDose(levels, minutes, 2));
}

void test_leq_and_nen() {
  const float flat[] = {85.0f, 85.0f, 85.0f, 85.0f};
  TEST_ASSERT_FLOAT_WITHIN(0.01f, 85.0f, leq(flat, 4));
  const float mixed[] = {80.0f, 90.0f};
  TEST_ASSERT_FLOAT_WITHIN(0.1f, 87.41f, leq(mixed, 2));
  TEST_ASSERT_FLOAT_WITHIN(0.01f, -1.0f, leq(nullptr, 0));
  const float levels[] = {85.0f};
  const float minutes[] = {480.0f};
  TEST_ASSERT_FLOAT_WITHIN(0.01f, 85.0f, nen(levels, minutes, 1));
  TEST_ASSERT_FLOAT_WITHIN(0.01f, -1.0f, nen(nullptr, nullptr, 0));
}

void test_minutes_remaining() {
  TEST_ASSERT_FLOAT_WITHIN(0.01f, 240.0f, minutesRemaining(90.0f, 0.0f));
  TEST_ASSERT_FLOAT_WITHIN(0.01f, 120.0f, minutesRemaining(90.0f, 50.0f));
  TEST_ASSERT_FLOAT_WITHIN(0.01f, 0.0f, minutesRemaining(90.0f, 100.0f));
  TEST_ASSERT_FLOAT_WITHIN(0.01f, -1.0f, minutesRemaining(80.0f, 10.0f));
}

void test_db_from_rms() {
  // 20*log10(0.01) + 94 = 54 dB(A). RMS zero = sem sinal.
  TEST_ASSERT_FLOAT_WITHIN(0.01f, 54.0f, dbFromRms(0.01f, 94.0f));
  TEST_ASSERT_FLOAT_WITHIN(0.01f, -1.0f, dbFromRms(0.0f, 94.0f));
}

void test_adc_rms_and_sensor_ok() {
  // Onda quadrada simples em torno de 2048: RMS = 100.
  const uint16_t samples[] = {1948, 2148, 1948, 2148};
  TEST_ASSERT_FLOAT_WITHIN(0.5f, 100.0f, adcRms(samples, 4));
  TEST_ASSERT_TRUE(sensorSamplesOk(samples, 4));
  // ADC travado em 0 ou 4095 = sensor com defeito.
  const uint16_t stuckZero[] = {0, 0, 0, 0};
  const uint16_t stuckMax[] = {4095, 4095, 4095, 4095};
  const uint16_t flat[] = {2048, 2048, 2048, 2048};
  TEST_ASSERT_FALSE(sensorSamplesOk(stuckZero, 4));
  TEST_ASSERT_FALSE(sensorSamplesOk(stuckMax, 4));
  TEST_ASSERT_FALSE(sensorSamplesOk(flat, 4));
  TEST_ASSERT_FLOAT_WITHIN(0.01f, -1.0f, adcRms(flat, 4));
  // 100 unidades de ADC a 3,3 V / 12 bits ≈ 0,0805 V.
  TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.0805f, adcToVolts(100.0f));
}

void test_state_machine_sustain_and_hysteresis() {
  Machine m;
  TEST_ASSERT_EQUAL(0, static_cast<int>(m.state));
  for (int i = 0; i < 9; i++) step(m, 87.0f, 0.0f, true);
  TEST_ASSERT_EQUAL(0, static_cast<int>(m.state));  // 9 s: ainda normal
  step(m, 87.0f, 0.0f, true);
  TEST_ASSERT_EQUAL(2, static_cast<int>(m.state));  // 10 s: alerta
  // Pico isolado não muda o estado.
  Machine m2;
  step(m2, 95.0f, 0.0f, true);
  TEST_ASSERT_EQUAL(0, static_cast<int>(m2.state));
  // Dose ≥ 100% trava em crítico; reset destrava.
  Machine m3;
  step(m3, 60.0f, 100.0f, true);
  TEST_ASSERT_EQUAL(3, static_cast<int>(m3.state));
  for (int i = 0; i < 30; i++) step(m3, 60.0f, 100.0f, true);
  TEST_ASSERT_EQUAL(3, static_cast<int>(m3.state));
  resetDose(m3);
  TEST_ASSERT_NOT_EQUAL(3, static_cast<int>(m3.state));
  // Sensor falho → falha imediata, nunca falso normal.
  Machine m4;
  for (int i = 0; i < 10; i++) step(m4, 87.0f, 0.0f, true);
  step(m4, 0.0f, 0.0f, false);
  TEST_ASSERT_EQUAL(4, static_cast<int>(m4.state));
  // Histerese: sair de alerta exige cair abaixo de 82 dB(A).
  Machine m5;
  for (int i = 0; i < 10; i++) step(m5, 87.0f, 0.0f, true);
  for (int i = 0; i < 5; i++) step(m5, 84.0f, 0.0f, true);
  TEST_ASSERT_EQUAL(2, static_cast<int>(m5.state));
  for (int i = 0; i < 5; i++) step(m5, 81.0f, 0.0f, true);
  TEST_ASSERT_EQUAL(1, static_cast<int>(m5.state));
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_allowed_time_reproduces_nr15_table);
  RUN_TEST(test_dose_basics);
  RUN_TEST(test_leq_and_nen);
  RUN_TEST(test_minutes_remaining);
  RUN_TEST(test_db_from_rms);
  RUN_TEST(test_adc_rms_and_sensor_ok);
  RUN_TEST(test_state_machine_sustain_and_hysteresis);
  return UNITY_END();
}
