# ruido-nr15 — Calibração do sensor

> Leia isto antes de confiar em qualquer número do painel: o microfone
> MAX9814 é um sensor de prototipagem, sem calibração rastreável. A
> calibração abaixo deixa a leitura *indicativa* — próxima da realidade
> num ambiente conhecido — mas NUNCA a transforma em medição certificada.
> Para fins legais, laudo ou perícia, use dosímetro calibrado (NHO-01)
> e profissional habilitado.

## O que é o offset

O firmware converte a tensão RMS do microfone em nível estimado em dB
(**sem ponderação A** — não há filtro A no MAX9814, então o rótulo do
painel é "dB (est.)", nunca dB(A) medido) assim:

```
dB (estimado) = 20 × log10(Vrms) + offset
```

O `offset` (`kDbOffset`, em `firmware/src/main.cpp`, padrão `94.0`) é o
valor que falta para a conta bater com a realidade. Ele depende do ganho
do módulo, da sensibilidade do microfone e da montagem — por isso cada
instalação tem o seu.

## Como calibrar (método de 5 minutos)

1. Coloque um decibelímetro de referência (ou um app de celular calibrado,
   ex.: NIOSH SLM) ao lado do MAX9814, no mesmo ambiente.
2. Gere um som estável e conhecido — uma conversa alta, um rádio, uma
   furadeira ligada: qualquer fonte constante por 30 segundos.
3. Anote o valor do instrumento de referência (`Lref`, ex.: 82 dB(A)).
4. Leia o valor que o painel mostra (`Lpainel`, ex.: 74 dB(A)).
5. Ajuste: `offset_novo = offset_atual + (Lref − Lpainel)`.
   No exemplo: `94,0 + (82 − 74) = 102,0`.
6. Altere `kDbOffset` em `firmware/src/main.cpp`, recompile e reenvie
   (`pio run -t upload`). Repita a medição para confirmar (diferença
   esperada: ±2 dB num ambiente estável).

## Limites honestos da calibração

- **Um ponto só.** A calibração acima ajusta um único nível. O MAX9814
  tem AGC (controle automático de ganho): em ambientes muito silenciosos
  ele amplifica, em ambientes muito altos ele comprime. A leitura é mais
  confiável perto do nível onde foi calibrada (ex.: calibre a 85 dB(A)
  se o ambiente é uma fábrica — é o nível que importa para a NR-15).
- **Deriva.** Temperatura, umidade e envelhecimento do microfone mudam o
  offset. Recalibre a cada 3 meses ou sempre que o ambiente mudar.
- **Frequência.** O MAX9814 não tem ponderação A de verdade (filtro que
  imita o ouvido humano): o valor é uma *estimativa* em dB sem ponderação,
  não uma medição em dB(A). Sons muito graves ou muito agudos são medidos
  com mais erro.
- **Picos.** O AGC amortece picos curtos: um impacto de 120 dB(C) pode
  aparecer como 105 dB (est.) no painel. É por isso que o relatório não
  avalia o Anexo 2 (ruído de impacto) — só registra os picos.

## Sem decibelímetro?

Sem referência, não há como calibrar: o painel continua funcionando, mas
a leitura é apenas relativa ("subiu/desceu", "passou de 85"). Use o
simulador para conhecer o comportamento do sistema e calibre quando tiver
acesso a um instrumento — nem que seja o app NIOSH SLM (gratuito, iOS),
que é o app de medição mais próximo de um instrumento de referência.
