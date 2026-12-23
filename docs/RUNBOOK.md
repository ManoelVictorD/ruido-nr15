# Runbook de operação: ruido-nr15

Superfície: dose de ruído ocupacional e relatório NR-15: firmware ESP32 com microfone, broker Mosquitto com TLS e autenticação pelo Compose, painel Fastify e React em `panel/` na porta 3000 em modo demonstração com sensor virtual, e simulador em `simulator/` que roda o pipeline sem hardware. Sem Pages público.

Este runbook é o procedimento de incidente deste projeto (ESP-20,
observabilidade e incidente), derivado do README, dos workflows, de
`docs/SLO.md`, de `docs/ROLLBACK.md` e da resposta a incidente do
próprio repositório. O objetivo de disponibilidade e o orçamento de
erro estão em `docs/SLO.md`. Canário A49: nunca acessar.

## Sintomas e primeiros sinais

- Painel sem dose ao vivo, estado preso em falha ou relatório NR-15 que não exporta.
- Dose acumulada ou NEN divergente do cálculo conferido à mão para a mesma série.
- Sensor ou simulador sem publicar, broker recusando conexão ou certificado vencido.

## Onde olhar: logs, métricas e health

- Painel: `cd panel`, `npm ci`, `npm run build`, `npm run dev` em http://127.0.0.1:3000 no modo demonstração.
- Testes: `cd simulator && npm test`, `cd panel && npm test` e `cd firmware && pio test -e native`.
- Broker: `docker compose ps` e logs do Mosquitto; certificados e senhas pelos scripts em `scripts/`, nunca versionados.
- Actions: `ci.yml`, `fuzz.yml`, `mutação.yml` e `verify-lockfile.yml`.
- Alerta nunca fecha por silêncio: só fecha com a recuperação
  verificada ao vivo, do mesmo jeito que quem usa veria.

## Diagnóstico passo a passo

1. Separe a camada: simulador reproduz o pipeline inteiro sem hardware; se ele acerta e o painel erra, o defeito é do painel ou do broker.
2. Confira dose e NEN contra `docs/nr15.md` e `docs/calibração.md` com a mesma série de entrada.
3. Se o sensor não publica, confira TLS, usuário e ACL do broker antes de trocar firmware.
4. Registre camada, versão, série usada e sintoma exato.

## Mitigação

- Painel quebrado: volte para a última versão boa do painel sem apagar histórico de medição.
- Cálculo errado já relatado: corrija, adicione regressão no simulador e registre no `CHANGELOG.md` o período afetado; relatório emitido não se reescreve em silêncio.
- Certificado ou senha comprometidos: gere novos pelos scripts e rotacione no broker, no painel e no simulador.
- Contenha antes de corrigir a causa: serviço de pé com a última
  versão boa vale mais que diagnóstico rápido com o serviço fora.

## Rollback

O procedimento completo está em `docs/ROLLBACK.md`. Resumo de
incidente: identifique a última release ou tag boa, restaure o
artefato dela sem tocar dado de usuário, verifique a superfície ao
vivo e a suíte verde, e só entao investigue a versão quebrada fora
do ar. Rollback não é correção: a causa volta como item rastreado
com teste de regressão antes de republicar.

## Alerta por taxa de queima do orçamento de erro

O orçamento de erro mensal é o de `docs/SLO.md`. Taxa de queima de
14,4x em janela de 1 h com confirmação de 5 min é página imediata:
o orçamento do mês acaba em cerca de 2 dias nesse ritmo. Taxa de
6x em janela de 6 h com confirmação de 30 min é alerta no mesmo
dia: o orçamento acaba em cerca de 5 dias. Queima lenta abaixo
disso entra como item rastreado com dono e prazo, nunca como ruído
ignorado.

## Escalação

Mantenedor Manoel Victor Duarte. Problema por issue com template, sem dado pessoal nem segredo; segurança pelo relato privado em `SECURITY.md`.

## Pós-incidente

Registre linha do tempo, causa raiz, impacto e a correção com teste
de regressão que reprova sem ela. Atualize `CHANGELOG.md` quando o
comportamento publicado mudou e este runbook quando o procedimento
aprendido for diferente do escrito. Feche só com a recuperação
verificada ao vivo e a suíte verde no HEAD final.
