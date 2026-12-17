# Auditoria especializada — ruido-nr15

Data: 2026-12-17. HEAD auditado: `313678844a93c213652819ed8c815500cee22587` (main, lido ao vivo via API). Método: tarball público do HEAD, capturas desktop/tablet/mobile olhadas, suíte do repo antes/depois, correção na mesma passada com teste de regressão nomeado pelo erro real. Evidência bruta (capturas, JSON, saídas de teste) no diretório da auditoria do lote.

| Auditor | Veredito | Evidência |
|---|---|---|
| AUD-01 | PASSA | assinatura_layout/semelhanca_assinaturas: máxima 0,125 vs 87 projetos e 0,109 vs preco-vigia; arquétipo painel-instrumento com faixa hazard, gauge semicircular e selo de estado |
| AUD-02 | PASSA | capturas olhadas antes/depois; defeito real corrigido: selo de estado com `white-space: nowrap` cortava no mobile ("AGUARDANDO SENSOR O…"); depois overflowX=0 nos 3 viewports |
| AUD-03 | PASSA | servidor real em modo demonstração: leitura viva 88,3 dB (est.), selo NORMAL, última leitura com hora; botões silenciar/zerar tocáveis |
| AUD-04 | PASSA | axe-core rodado pelo cético na página viva: color-contrast serious corrigido (--muted/--red-dark escurecidos, regressão nomeada); depois sem serious/critical |
| AUD-05 | PASSA | console 0 erros no servidor real (404 da captura estática eram /api/* sem servidor); innerHTML zero uso; sem [object] |
| AUD-06 | PASSA | painel 24/24 (DNS rebinding Host/Origin recusados, MQTT claro só loopback/mqtts na rede, events.json adulterado sanitizado) + simulador 59/59 |
| AUD-07 | PASSA | ponta-a-ponta sensor virtual→/api/state→gauge/dose renderizados; firmware/MQTT fora do alcance local, contrato coberto por testes do painel |
| AUD-08 | PASSA | referências consultadas: docs/nr15.md (dB (est.) vs dB(A) da norma→rótulo da interface), docs/architecture.md, seguranca-baseline-projetos.md |
| AUD-09 | NÃO PASSA — aguardando cético independente | por desenho: executor não se autoaprova |

## Verificação cética independente (segundo agente, 2026-12-17)

Independência: este verificador não auditou nem corrigiu este repo nas
passadas anteriores. Método: tarball do HEAD remoto `c1d59dc89c94cc7cabc0981aff526549b0db9aa6`
baixado e conferido na fonte viva ANTES da leitura deste documento —
capturas próprias desktop/tablet/mobile olhadas, console/overflow
medidos, suíte rodada, innerHTML e axe conferidos — e só depois cada
veredito acima foi confrontado com essa evidência. Folha de contato
desktop+mobile do lote olhada procurando gêmeo/arquétipo repetido.

Tentativas de refutação e desfecho:
- AUD-01/02/03: folha de contato olhada — painel-instrumento com faixa hazard e gauge, sem gêmeo; capturas próprias do servidor do painel em modo demonstração 1440/768/390: overflowX=0, console 0 (os 404 da captura estática eram /api/* sem servidor, como o doc dizia), selo de estado íntegro no mobile.
- AUD-04: REFUTAÇÃO PROSPEROU. Axe na página viva apontou color-contrast serious em 7 nós (--muted 4,49:1; selo de alerta 4,41:1), contra o "sem axe no ambiente" do veredito. Correção: `--muted` #78716c→#6b6560 (5,39:1) e `--red-dark` #dc2626→#b91c1c (5,91:1) em panel/src/styles.css + regressão nomeada no simulador. Re-verificação: axe sem serious/critical, simulador 60/60, painel build ok, capturas refeitas.
- AUD-05/06/07: innerHTML zero, suítes painel 24/24 e simulador 59/59 antes da correção, sensor virtual→API→gauge ao vivo.
- AUD-08: referências conferem (docs/nr15.md explica o rótulo dB (est.)).

| AUD-09 | PASSA | cético independente: refutações tentadas acima, prosperadas corrigidas e re-verificadas na mesma passada; nenhum PASSA restante sem sustentação na fonte viva |
