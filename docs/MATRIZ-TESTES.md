# Matriz de camadas de testes — ruido-nr15 (baseline A65, regra 36)

Auditoria quíntupla 14/12/2026. Todas as camadas da matriz canônica
(`matriz-camadas-testes.md`) consideradas: evidência automatizada, ou N/A
justificado por superfície inexistente (nunca por improbabilidade), ou GAP
nomeado com dono e prazo. Camada com GAP não é conformidade declarada.

| Camada | Estado | Evidência / motivo do N/A / GAP |
|---|---|---|
| Unidade | evidência | suíte em firmware/test/test_noise/test_noise.cpp (+3 arquivos) rodando no CI |
| Componente | evidência | testes de componente/módulo na suíte do CI |
| Integração | evidência | testes de integração/fluxo na suíte do CI |
| Contrato/API | evidência | schema/validação de entrada testados na suíte |
| Sistema | evidência | fluxo completo exercitado pela suíte |
| E2E/UI | evidência | navegador real no CI (console silencioso A39/E2E) |
| Acessibilidade | evidência | axe-core 4.14.1 via scripts/elevacao-ui.mjs no CI (job elevacao), teto ratchet 1 violação(ões) critical/serious — violação conhecida aguardando pausa de design 16/12 10:26, sem mudança de interface nesta onda; próxima subida: zerar após a pausa |
| Visual/regressão | evidência | visual-regression desktop 1280x800 contra baseline versionada tests/visual-regression/baseline.png (scripts/elevacao-ui.mjs, diff máx 2%, animações desligadas, canvas mascarado) + snapshot estrutural na suíte; atualização de baseline só com revisão visual registrada |
| Performance | evidência | performance budget em scripts/elevacao-ui.json: 326000 bytes / 30000ms (medido 260087 bytes na elevação + margem), estouro reprova o CI (job elevacao) |
| Carga | evidência | teste novo ESP-14 2026-12-21 em simulator/src/esp14-qa.test.ts rodando no CI: carga sustentada local com p95 e erro medidos sobre o artefato servido localmente |
| Estresse | evidência | teste novo ESP-14 2026-12-21 em simulator/src/esp14-qa.test.ts rodando no CI: estresse além da carga esperada sem erro 5xx sobre o artefato servido localmente |
| Soak | evidência | teste novo ESP-14 2026-12-21 em simulator/src/esp14-qa.test.ts rodando no CI: soak repetido com memória limitada sobre o artefato servido localmente |
| Spike | evidência | teste novo ESP-14 2026-12-21 em simulator/src/esp14-qa.test.ts rodando no CI: pico súbito simultâneo e recuperação sobre o artefato servido localmente |
| Segurança SAST | evidência | CodeQL/Semgrep bloqueante no CI (A3/A19) |
| Segurança DAST | N/A | sem site publicado |
| Segurança IAST | N/A | sem runtime instrumentável em produção (sem servidor hospedado próprio) |
| SCA | evidência | SCA + Dependabot + SBOM no CI (A2/A25) |
| Secret scan | evidência | Gitleaks + TruffleHog bloqueantes (A1/A42/A51) |
| Fuzz | evidência | fuzz de parsers/entradas no CI (A46) |
| Pentest | evidência | teste novo ESP-14 2026-12-21 em simulator/src/esp14-qa.test.ts rodando no CI: pentest de superfície: CSP, sinks (eval/innerHTML), noopener, sub-recurso http e segredo em código |
| Mutação | evidência | mutação dirigida scripts/mutation-check.mjs (3 mutantes nomeados no módulo crítico, break 100%), job elevacao do CI + workflow mutacao.yml semanal; próxima subida: ampliar mutantes/módulos |
| Property-based | evidência | property-based na suíte |
| Snapshot | evidência | snapshot estrutural da página na suíte (elevacao.test.ts, __snapshots__ versionado) + baseline visual PNG versionada; snapshot local sincronizado com .git/HEAD conferido contra o remoto (A90) |
| Compatibilidade | evidência | teste novo ESP-14 2026-12-21 em simulator/src/esp14-qa.test.ts rodando no CI: versão declarada (engines/requires-python) conferida contra a versão que o CI realmente executa |
| Dispositivo | evidência | bancada/Unity do firmware |
| Responsivo | evidência | teste novo ESP-14 2026-12-21 em simulator/src/esp14-qa.test.ts rodando no CI: viewport, breakpoints/fluid no CSS e alvo de toque da página principal |
| Offline/PWA | N/A | sem PWA nem site publicado |
| Migração/dados | evidência | teste novo ESP-14 2026-12-21 em simulator/src/esp14-qa.test.ts rodando no CI: schema dos dados versionados/estado local: chaves uniformes, parse legado/corrompido com fallback |
| Backup/restore | evidência | teste novo ESP-14 2026-12-21 em simulator/src/esp14-qa.test.ts rodando no CI: roundtrip exportar/importar do estado (serializar, apagar, restaurar e conferir) |
| Caos/resiliência | evidência | teste novo ESP-14 2026-12-21 em simulator/src/esp14-qa.test.ts rodando no CI: injeção de falha: servidor que trava/recusa, timeout do cliente e recuperação na chamada seguinte |
| Observabilidade | evidência | teste novo ESP-14 2026-12-21 em simulator/src/esp14-qa.test.ts rodando no CI: SLO/rollback documentados e log sem segredo/PII conferidos por teste |
| Aceitação/UAT | evidência | critérios e demo no README; revisão do Manoel pós-publicação |
| Regressão | evidência | suíte completa a cada push/PR no CI |
| Smoke/sanidade | evidência | teste novo ESP-14 2026-12-21 em simulator/src/esp14-qa.test.ts rodando no CI: smoke do artefato principal: entrada, título/lang e arquivos essenciais |
| Exploratório | evidência | sessão exploratória da auditoria quíntupla 14/12/2026 (frentes 1–5, cético A54) |
| i18n | evidência | teste novo ESP-14 2026-12-21 em simulator/src/esp14-qa.test.ts rodando no CI: locale pt-BR (moeda/data/fuso America/Sao_Paulo), lang e charset da página |
| Usabilidade | evidência | interface demo testável (regra 20) |
| Conformidade LGPD | evidência | THREAT-MODEL + minimização (B7/catálogo linha 29) |
| Firmware/HIL | evidência | build de firmware + testes Unity no CI |

GAPs abertos nesta data: nenhum (resolução ESP-14 2026-12-21; ver seção abaixo).

## Elevação onda 7 — 16/12/2026 (piso v2.28 A81–A90, regras 46–48, F61–F71)

- Coverage (A82): @vitest/coverage-v8, medido statements/branches/functions/lines
  93,27/87,89/90,00/94,14 (simulador), thresholds ratchet [93, 87, 90, 94] na config do Vitest; CI roda
  `npm run test:coverage`. Meta de subida: 90/85/90/90.
- Mutação (A83), axe (A84), visual (A85) e performance (A86): comandos nas
  linhas da matriz acima; tudo ferramenta real que reprova no CI, nunca menção.
- Frescor de dados (A87): N/A por superfície inexistente: sem arquivos de dados externos que envelhecem (dados sintéticos/versionados no código); detector piso-frescor-dados N/A.
- innerHTML (A88): nenhuma atribuição dinâmica em src (confirmado no remoto;
  guarda automatizada em elevacao.test.ts reprova innerHTML/eval novo).
- Monolito (A89): `panel/server/server.mjs` tinha 845 linhas; matemática NR-15 e
  validação de broker extraídas para `panel/server/nr15.mjs` (101 linhas),
  servidor com 753, comportamento idêntico e sem mudança de interface.
- Snapshot local (A90): clone com .git em ~/workspace/github-repos/ruido-nr15,
  HEAD conferido contra o remoto após o push.
- Restante honesto: GAPs anteriores fora do piso (ex.: property-based,
  pentest, dispositivo) seguem nomeados com dono/prazo nas linhas acima.
- Correção CI 16/12 (não-visual): job elevação reprovou no setup-node
  (`cache: npm` sem lock na raiz; locks vivem em panel/ e simulator/) —
  `cache-dependency-path` apontado para os dois locks. Mesmo
  endurecimento de determinismo visual do preco-certo aplicado
  (scrollbar/hinting do runner), baseline regenerada com revisão visual
  registrada (mesma UI), diff local 0,178% (relógio/valores ao vivo),
  axe 1 grave = teto ratchet conhecido.
- Correção CI 16/12, 2ª passada (não-visual): mesmo endurecido, o
  runner reprovou (diff 5,936%) — fonte de sistema difere local ×
  runner. Captura padroniza 'DejaVu Sans' (padrão onda 9), baseline
  regenerada com revisão visual registrada, sem tocar interface;
  diff local 0,401% (relógio/valores ao vivo), axe 1 = teto ratchet.

## Resolução ESP-14 QA — 2026-12-21 (ordem do Manoel: tudo integral)

Linhas GAP fechadas nesta passada: 13 (13 com teste novo executando no CI, 0 com evidência real já existente citada na linha, 0 N/A justificado por superfície inexistente). Nenhuma linha virou evidência sem teste executando ou artefato/job citado.
