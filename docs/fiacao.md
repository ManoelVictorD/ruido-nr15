# ruido-nr15 — Fiação (ESP32 + MAX9814)

> Monte com a alimentação DESLIGADA. Confira cada ligação duas vezes antes
> de energizar. O microfone MAX9814 trabalha em 3,3 V — nunca ligue o pino
> OUT em 5 V nem alimente o módulo com 5 V no pino VCC (o módulo aceita
> 2,4–5,5 V no VCC, mas a saída analógica acompanha a alimentação; com o
> ADC do ESP32 em 3,3 V, alimente o MAX9814 com 3,3 V).

## Diagrama

```
                     ESP32 (DevKit v1 / ESP32-DevKitC)
                     ┌──────────────────────────────┐
  MAX9814 VCC ───────┤ 3V3                            │
  MAX9814 GND ───────┤ GND                            │
  MAX9814 OUT ───────┤ GPIO 34 (ADC1_CH6, só entrada) │
                     │                                │
  Buzzer (+) ────────┤ GPIO 25 ──[ resistor 220 Ω ]───┤── buzzer ── GND
  LED (+, ânodo) ────┤ GPIO 2  ──[ resistor 220 Ω ]───┤── LED ── GND
  Botão ─────────────┤ GPIO 0 ───────────────────────┤── botão ── GND
                     └──────────────────────────────┘
  (GPIO 0 tem pull-up interno; o botão fecha para GND quando pressionado.)
```

## Tabela de ligações

| De | Para | Observação |
|---|---|---|
| MAX9814 VCC | ESP32 3V3 | Alimentação 3,3 V |
| MAX9814 GND | ESP32 GND | Terra comum — sem terra comum não há leitura |
| MAX9814 OUT | ESP32 GPIO 34 | Entrada analógica (ADC1, 12 bits, 0–3,3 V). GPIO 34 é só entrada: não pode ser saída |
| MAX9814 AR | — (aberto) | Ganho do AGC: aberto = 60 dB; GND = 50 dB; VCC = 40 dB. Manter aberto (padrão) |
| MAX9814 GAIN | — (aberto) | Ganho fixo em 60 dB com AR aberto |
| Buzzer ativo 5 V (+) | GPIO 25 via resistor 220 Ω | Buzzer ativo (com oscilador interno): liga com nível alto. Se usar buzzer passivo, ele precisa de PWM — troque o componente, não o código |
| Buzzer (−) | ESP32 GND | |
| LED ânodo (+) | GPIO 2 via resistor 220 Ω | LED do estado: aceso em alerta/crítico, piscando em falha |
| LED cátodo (−) | ESP32 GND | |
| Botão (um terminal) | GPIO 0 | Silencia o buzzer por 5 min (mesma ação do botão do painel) |
| Botão (outro terminal) | ESP32 GND | |

## Por que o GPIO 34

O ADC2 do ESP32 não funciona com Wi-Fi ligado — por isso o microfone usa
um pino do ADC1 (GPIO 32–39). O GPIO 34 é só entrada, o que evita qualquer
risco de o pino ser configurado como saída por engano. Não use GPIO 36/39
para o microfone se o seu DevKit já os usa para outra coisa; qualquer pino
do ADC1 serve — ajuste `kPinMic` em `firmware/src/main.cpp`.

## Checklist antes de ligar

1. Nenhum fio solto tocando outro pino (curto entre 3V3 e GND queima a placa).
2. MAX9814 OUT no GPIO 34 — nunca em 5 V.
3. Resistor de 220 Ω em série com o buzzer e com o LED (sem ele, o GPIO
   entrega corrente demais).
4. Botão entre GPIO 0 e GND — sem resistor externo (pull-up interno).
5. Cabo USB de dados (não só de carga) para o upload do PlatformIO.

## Problemas comuns

| Sintoma | Causa provável |
|---|---|
| Leitura sempre 0 dB (est.) / estado `falha` | OUT solto ou no pino errado; terra comum ausente; MAX9814 sem alimentação |
| Leitura travada em 4095 (ADC no máximo) | OUT ligado em 5 V ou curto com VCC — desligue e revise |
| Leitura oscilando sem som | Fonte USB ruidosa; fio do OUT longo demais (antena). Use fio curto e, se preciso, capacitor de 100 nF entre OUT e GND |
| Buzzer não toca | Buzzer passivo no lugar do ativo; resistor errado; GPIO 25 ocupado por outro componente |
| ESP32 não entra em modo upload | GPIO 0 preso em GND pelo botão — segure BOOT só durante o upload, ou desconecte o botão para gravar |
