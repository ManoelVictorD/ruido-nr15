// ruido-nr15 — amostragem do microfone MAX9814 (funções puras, sem Arduino.h).
//
// O MAX9814 tem saída analógica com AGC e bias DC. A leitura correta é:
// amostrar N vezes, subtrair a média (o bias), calcular o RMS do sinal AC e
// converter para dB estimado (sem ponderação A) com o offset de calibração (ver docs/calibracao.md).
//
// Fail-safe: ADC travado em 0 ou 4095, ou RMS zero sustentado, = sensor com
// defeito → o estado vai para `falha`, nunca para falso "normal".
#pragma once

#include <stddef.h>
#include <stdint.h>

namespace ruidonr15 {

// RMS (em unidades de ADC) de `count` amostras, com remoção do bias DC.
// Retorna -1 quando não há amostras ou todas são iguais (sem sinal AC).
float adcRms(const uint16_t* samples, size_t count);

// Converte RMS (unidades de ADC) em Vrms, dados o ADC de 12 bits e Vref 3,3 V.
float adcToVolts(float rmsAdc);

// Checagem de sanidade do sensor: ADC travado nas bordas ou sem variação.
bool sensorSamplesOk(const uint16_t* samples, size_t count);

}  // namespace ruidonr15
