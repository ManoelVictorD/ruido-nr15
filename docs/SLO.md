# SLO e recuperação — ruido-nr15 — Dose de ruído ocupacional + relatório NR-15

- **Objetivo:** demonstração/serviço disponível e íntegro; orçamento
  de erro mensal de 1% das verificações de uptime (quando há uptime).
- **Detecção:** workflow de uptime/console do CI; falha abre alerta e
  só fecha com recuperação verificada, nunca por silêncio.
- **Recuperação:** rollback pela release anterior (docs/ROLLBACK.md);
  dado local do usuário não é tocado pela recuperação.
- **Revisão:** SLO e orçamento revistos a cada rotação de especialistas.

## Caixa-preta e caixa-branca em 31/12/2026

Referência: Google SRE Book, capítulo Monitoring Distributed
Systems. Sintoma caixa-preta deste produto: o painel mostrar estado, histórico e relatório para quem acompanha a medição. Sinal
caixa-branca correspondente: a telemetria MQTT, a dose acumulada e os eventos registrados pelo servidor do painel. Chamado imediato só quando o
sintoma atinge quem usa ou quando a causa iminente está nomeada e
bem definida; detalhe interno sem sintoma vai para painel e
registro de investigação, sem chamado por cada variação interna.
Falha escondida por repetição automática conta como causa a
investigar no sinal interno, mesmo com a tela ainda respondendo.

## Quando chamar uma pessoa (ESP-20, 2027-01-01)

Dose de ruído errada vira passivo trabalhista, mas chamado por cada
pico ensina a silenciar o buzzer. Chama-se uma pessoa quando o painel
deixa de medir ou subestima a dose acumulada, quando existe ação
concreta na hora (trocar o microfone, reverter o painel, conferir a
calibração) e quando o dano aparece no relatório NR-15 que alguém vai
assinar. Evento malformado ignorado, MQTT ausente em demonstração e
telemetria atrasada vão para registro e painel.
