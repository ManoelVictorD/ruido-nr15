# ruido-nr15 — Lista de materiais (BOM)

> Preços variam por loja e por época — os valores NÃO estão listados aqui
> de propósito: consulte a loja antes de comprar. Todos os itens são
> encontrados em lojas de eletrônica brasileiras (FilipeFlop, RoboCore,
> Usinainfo, Mercado Livre, AliExpress).

## Essencial (v1)

| # | Item | Especificação | Qtd. | Para quê |
|---|---|---|---|---|
| 1 | ESP32 DevKit v1 | ESP32-WROOM-32, USB micro ou USB-C, 30 pinos | 1 | Microcontrolador: amostra o microfone, calcula dose/NEN, MQTT |
| 2 | Microfone MAX9814 | Módulo com AGC, saída analógica | 1 | Sensor de ruído (saída analógica com AGC — permite estimar o nível em dB, sem ponderação A) |
| 3 | Buzzer ativo 5 V | Com oscilador interno (toca com nível alto) | 1 | Alerta sonoro local quando o estado é crítico |
| 4 | LED 5 mm | Vermelho (alerta) | 1 | Indicação visual do estado |
| 5 | Resistor 220 Ω | 1/4 W | 2 | Proteção do GPIO 25 (buzzer) e do GPIO 2 (LED) |
| 6 | Botão push-button | NA (normalmente aberto), 6×6 mm | 1 | Silenciar o buzzer por 5 min (físico) |
| 7 | Protoboard 400 pontos | — | 1 | Montagem sem solda |
| 8 | Jumpers macho-macho | Kit variado | ~12 | Ligações |
| 9 | Cabo USB de dados | Micro-USB ou USB-C, conforme a placa | 1 | Alimentação + upload do firmware |
| 10 | Fonte USB 5 V / 1 A | Carregador de celular comum | 1 | Alimentação em operação (o ESP32 + MAX9814 consomem < 300 mA) |

## Opcional (recomendado)

| # | Item | Especificação | Qtd. | Para quê |
|---|---|---|---|---|
| 11 | Decibelímetro de referência | Qualquer modelo com certificado ou app calibrado | 1 | Calibração do offset (ver `docs/calibracao.md`) — sem ele, a medição é ainda mais indicativa |
| 12 | Capacitor cerâmico 100 nF | — | 1 | Filtro entre OUT e GND se a leitura oscilar sem som |
| 13 | Caixa de montagem | Plástica, com abertura para o microfone | 1 | Proteger o circuito no chão de fábrica (o microfone precisa ficar exposto ao som) |

## O que NÃO comprar

- **KY-038 no lugar do MAX9814** — ele só entrega um limiar digital
  (alto/baixo), não a amplitude do som. Sem amplitude não há estimativa de nível em dB.
- **Buzzer passivo** — precisa de sinal PWM para tocar; o firmware usa
  nível alto simples. Se só tiver o passivo, troque o componente.
- **ESP32-CAM ou ESP32-S2 sem ADC1 livre** — o firmware usa o ADC1
  (GPIO 34) porque o ADC2 não funciona com Wi-Fi ligado.

## Sem hardware? Use o simulador

O projeto roda o pipeline inteiro sem comprar nada: o simulador
(`simulator/`) publica a mesma telemetria nos mesmos tópicos MQTT, e o
painel tem um modo demonstração embutido (sensor virtual). Veja o README.
