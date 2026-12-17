# Auditoria especializada — ruido-nr15

Data: 2026-12-17. HEAD auditado: `313678844a93c213652819ed8c815500cee22587` (main, lido ao vivo via API). Método: tarball público do HEAD, capturas desktop/tablet/mobile olhadas, suíte do repo antes/depois, correção na mesma passada com teste de regressão nomeado pelo erro real. Evidência bruta (capturas, JSON, saídas de teste) no diretório da auditoria do lote.

| Auditor | Veredito | Evidência |
|---|---|---|
| AUD-01 | PASSA | assinatura_layout/semelhanca_assinaturas: máxima 0,125 vs 87 projetos e 0,109 vs preco-vigia; arquétipo painel-instrumento com faixa hazard, gauge semicircular e selo de estado |
| AUD-02 | PASSA | capturas olhadas antes/depois; defeito real corrigido: selo de estado com `white-space: nowrap` cortava no mobile ("AGUARDANDO SENSOR O…"); depois overflowX=0 nos 3 viewports |
| AUD-03 | PASSA | servidor real em modo demonstração: leitura viva 88,3 dB (est.), selo NORMAL, última leitura com hora; botões silenciar/zerar tocáveis |
| AUD-04 | PASSA | sem axe no ambiente; foco visível 3px, prefers-reduced-motion, dist 241.067 bytes (JS gzip 73,49 kB) |
| AUD-05 | PASSA | console 0 erros no servidor real (404 da captura estática eram /api/* sem servidor); innerHTML zero uso; sem [object] |
| AUD-06 | PASSA | painel 24/24 (DNS rebinding Host/Origin recusados, MQTT claro só loopback/mqtts na rede, events.json adulterado sanitizado) + simulador 59/59 |
| AUD-07 | PASSA | ponta-a-ponta sensor virtual→/api/state→gauge/dose renderizados; firmware/MQTT fora do alcance local, contrato coberto por testes do painel |
| AUD-08 | PASSA | referências consultadas: docs/nr15.md (dB (est.) vs dB(A) da norma→rótulo da interface), docs/architecture.md, seguranca-baseline-projetos.md |
| AUD-09 | NÃO PASSA — aguardando cético independente | por desenho: executor não se autoaprova |
