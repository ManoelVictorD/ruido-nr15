# ruido-nr15 — Modelo de ameaças (THREAT-MODEL)

> Categoria do projeto (baseline): **firmware/IoT + site/painel local sem
> dados de usuário**. Vale a seção 1 (A1–A39) + seção 3 (sites estáticos /
> painéis locais, com adaptações) + as adaptações de firmware da baseline.
> A seção 2 (back-end com dados de usuário) é **N/A** — não há conta, login,
> banco de dados de usuário nem dado pessoal (ver a tabela de N/A abaixo).
> Não há exceções a itens obrigatórios neste projeto (nenhuma exceção foi
> pedida ao Manoel nem concedida — registrar exceção não é cumprir).

## 1. Ativos ("joias da coroa")

| Ativo | Onde vive | Impacto se comprometido |
|---|---|---|
| Credenciais de Wi-Fi do firmware | `firmware/src/secrets.h` (nunca commitado) | Acesso à rede local da fábrica |
| Integridade da dose acumulada | Memória do ESP32 + histórico do painel | Dose zerada/falsificada esconde exposição acima do limite — risco à saúde do trabalhador e passivo trabalhista |
| Integridade da telemetria MQTT | Broker Mosquitto local | Leitura falsa no painel (falsa sensação de segurança) |
| Código do repositório + CI | GitHub + Actions | Supply-chain: código malicioso no firmware ou no painel |
| Eventos do painel | `panel/data/events.json` (local) | Histórico de alertas alterado/apagado |

## 2. Atores e vetores

| Ator | Vetor | Controle |
|---|---|---|
| Atacante na rede local | Publica telemetria falsa no MQTT; envia `resetar_dose` para apagar a dose do turno | Broker só em `127.0.0.1` (loopback) por padrão; expor exige autenticação + ACL (documentado no `mosquitto/mosquitto.conf`); telemetria validada por tipo/faixa no painel (estado fora da allowlist é descartado) |
| Atacante na rede local | Acessa o painel sem autenticação e zera a dose / muda o cenário | Painel só em `127.0.0.1` por padrão; expor exige reverse proxy com autenticação (sem auth embutida por decisão — painel local, como o gas-seguro) |
| Atacante remoto (internet) | Explora o painel ou o broker expostos | Nenhum dos dois é exposto por padrão (loopback); sem porta pública, não há superfície remota |
| Desenvolvedor/contribuidor | Commita segredo por engano; dependência vulnerável/maliciosa; workflow comprometido | Gitleaks bloqueante (histórico completo) + secret scanning + push protection; `npm audit --audit-level=high` bloqueante; checagem A36 (versões comprometidas conhecidas) no CI; Dependabot alerts + security updates; actions.lock + verificação no CI (A34); Actions por tag semântica completa + lockfile (A17/A34); imagens Docker por digest `@sha256:` |
| Atacante com acesso físico | Lê o `secrets.h` do ESP32; desliga o sensor | Acesso físico ao ESP32 não é mitigado em software (fora do escopo — o ESP32 fica no setor monitorado); o fail-safe cobre o sensor desconectado (estado `falha`, nunca falso "normal") |
| Operador distraído | Confia no relatório como se fosse laudo | Ressalva de medição não certificada em 4 lugares (README, painel, relatório, `docs/nr15.md`); o relatório diz "indicativo" em todas as páginas |

## 3. Controles por camada (baseline)

| Item | Status | Evidência |
|---|---|---|
| A1 Gitleaks bloqueante (histórico completo) | ✅ PASSA | Job `gitleaks` no CI (`fetch-depth: 0`); secret scanning + push protection habilitados no repo |
| A2 `npm audit --audit-level=high` bloqueante | ✅ PASSA | Jobs `audit` no CI (painel + simulador); Trivy fs HIGH/CRITICAL bloqueante |
| A3 SAST bloqueante (Semgrep ERROR + SARIF) | ✅ PASSA | Job `sast` (Semgrep `--config auto --severity ERROR --error` + upload SARIF ao code scanning) |
| A4 Dependabot alerts + security updates | ✅ PASSA | Habilitado no repo (verificação pós-publicação) + `dependabot.yml` |
| A5 Secret scanning + push protection | ✅ PASSA | Habilitado no repo (verificação pós-publicação) |
| A6 HTTPS em tudo | ✅ PASSA | Nenhuma URL `http://` fora `localhost`/`127.0.0.1` (verificado por grep) |
| A7 Security headers | ✅ PASSA | Headers em toda resposta do Fastify (CSP restritiva sem `unsafe-inline`, `frame-ancestors 'none'` **por header**, nosniff, `X-Frame-Options: DENY`, Referrer-Policy, Permissions-Policy, COOP); teste de headers no `server.test.mjs` |
| A8 Erro sem vazar informação | ✅ PASSA | Error handler genérico; teste de 404 sem stack trace |
| A9 Validação de entrada | ✅ PASSA | Comandos/cenários em allowlist; telemetria MQTT validada (tipo, faixa, estado em allowlist); payload MQTT do firmware limitado a 128 bytes; testes de rejeição |
| A10 Resiliência a dado ruim | ✅ PASSA | Telemetria/evento malformado descartado sem quebrar; testes cobrem JSON quebrado, estado inválido, valores fora de faixa |
| A11 Logs sem dados sensíveis | ✅ PASSA | Mosquitto só loga erro/aviso; painel sem log de credencial; nenhum `console.log` de dado |
| A12 CI verde no main | ✅ PASSA | Verificado pós-publicação (run do CI no HEAD) |
| A13 README + SECURITY.md | ✅ PASSA | Ambos na raiz; SECURITY.md com canal de reporte |
| A14 Dependências atualizadas, nada EOL | ✅ PASSA | Node 24, React 19, Vite 6, Fastify 5, PlatformIO com `espressif32@6.10.0` fixado |
| A15 Branch protection no main | ✅ PASSA | Ativada pós-publicação (status checks do CI exigidos, sem exigir PR) |
| A16 Dependency review em PRs | ✅ PASSA | Job `dependency-review` (falha em HIGH) |
| A17 Actions por SHA / imagens por digest | ✅ PASSA | Actions por tag semântica completa + lockfile (A34 — sucessor do pin por SHA para `uses:`); **imagens por digest `@sha256:`** (Dockerfile `node:24.24.0-alpine`, compose `eclipse-mosquitto:2.0.21`) |
| A18 OSSF Scorecard | ✅ PASSA | Workflow `scorecard.yml` (publica SARIF) |
| A19 SARIF enviado ao code scanning | ✅ PASSA | Semgrep + Trivy + Scorecard enviam SARIF |
| A20 Timeout e limite de payload | ✅ PASSA | `bodyLimit` 1 MB, `connectionTimeout` 30 s no Fastify |
| A21 Teste adversário com IA | ✅ PASSA | Ver §5 abaixo (vetores tentados e resultados) |
| A22 Resiliência e previsibilidade | ✅ PASSA | Estado explícito com log de transições (eventos); erro tratado; ambiente reproduzível por `npm ci` + `docker compose` (setup por script, não manual) |
| A23 Permissões mínimas do CI | ✅ PASSA | `contents: read` no topo; `security-events: write` só nos jobs de SARIF |
| A24 Segurança de container | ✅ PASSA | Imagem mínima (`node:24.24.0-alpine`), processo não-root (`USER node`), sem segredo na imagem, Trivy na imagem via fs scan |
| A25 SBOM + proveniência | ✅ PASSA | Job Trivy gera `sbom.cyclonedx.json` e publica como artefato do CI |
| A26 Plano de resposta a incidente | ✅ PASSA | `SECURITY.md` (quem age, conter, prazo P0 24 h, comunicar, registrar) |
| A27 Segurança de domínio | N/A | Sem domínio próprio neste projeto |
| A28 Monitoramento e alerta | N/A (P2) | Painel local sem uptime externo; alertas do GitHub (Dependabot, code scanning) cobrem o repo |
| A29 PWA / service worker | N/A | Não é PWA — não há service worker |
| A30 Mapa OWASP Top 10:2025 + API 2023 | ✅ PASSA | Ver §4 abaixo |
| A31 Security Advisor + teste A/B | N/A | Sem Supabase/banco — não há migration |
| A32 Runtime com patch vigente | ✅ PASSA | Node ≥ 24.24.0 (CI usa Node 24.24.0; `engines` fixado); Python 3.12 no CI (firmware) |
| A33 Descompactação segura | N/A | Nenhuma extração de tar/zip no código |
| A34 Texto não confiável nunca alimenta shell/agente + lockfile | ✅ PASSA | Nenhum workflow usa `pull_request_target` nem interpola texto de issue/PR em `run:`; `actions.lock` presente e verificado localmente (`--verify-local`: cobertura completa) e no CI (`verify-lockfile.yml`) |
| A35 Contas de bot / GitHub Apps | N/A | Nenhum bot/App com escrita neste repo |
| A36 Pacotes maliciosos (MAL-*) | ✅ PASSA | Lockfiles sem as versões comprometidas (verificado por grep); Dependabot alerts habilitados; `npm ci` no CI (nunca `npm install` sem lockfile) |
| A37 Gate de regressão de RLS | N/A | Sem Supabase |
| A38 Ferramentas de acesso remoto | N/A | Nenhuma ferramenta de acesso remoto neste projeto |
| A39 Console do navegador silencioso | ✅ PASSA | Verificado por leitura REAL do console com Playwright headless: **0 mensagens** (ver §6) |
| A49 Canary token (tripwire de detecção) | ✅ PLANTADA 11/12 | URL: https://canarytokens.com/articles/stuff/boto8ga398bpfeetkflvp5dvk/payments.js, alerta para victorduarterabelo@gmail.com (tipo URL, nunca credencial) |

## 4. Mapa OWASP (A30)

### OWASP Top 10:2025 (web — painel)

| Categoria | Achado / cobertura |
|---|---|
| A01 Broken Access Control | Painel local (loopback) por desenho; sem auth embutida — expor exige reverse proxy com auth (documentado). Nenhum recurso de outro usuário existe (sem multiusuário). |
| A02 Security Misconfiguration | Headers (A7), broker loopback, sem segredo em config, CI com verificações. |
| A03 Software Supply Chain Failures | Lockfiles, `npm audit`, Trivy, Dependabot, actions.lock, imagens por digest (A2/A16/A17/A34/A36). |
| A04 Cryptographic Failures | Sem dado sensível armazenado; sem senha no sistema; TLS N/A (loopback local). |
| A05 Injection | Sem SQL; XSS mitigado (React escapa; relatório HTML com `escapeHtml` + estado em allowlist); comando MQTT do firmware com buffer limitado. |
| A06 Insecure Design | Fail-safe por desenho (sensor ruim = `falha`, nunca falso "normal"); decisão de alerta local (não depende da rede). |
| A07 Authentication Failures | N/A — sem login (painel local). Expor exige auth no proxy (documentado). |
| A08 Software or Data Integrity Failures | SBOM (A25), lockfiles, actions.lock, CI bloqueante. |
| A09 Security Logging and Alerting Failures | Eventos append-only com cap (A6 adaptado — sem dado pessoal); logs sem segredo (A11). |
| A10 Mishandling of Exceptional Conditions | **Falha fechada**: telemetria inválida é descartada (não aceita); erro em validação resulta em 400, nunca em liberação; sensor ruim = `falha`, nunca "normal". |

### OWASP API Security Top 10:2023 (API do painel)

BOLA/IDOR: N/A (sem recurso por usuário). Autenticação: N/A (loopback).
Rate limiting: o painel é local e mono-usuário por desenho; sem endpoint
público. Validação de entrada (BOLA de massa): comandos em allowlist, body
limitado a 1 MB. SSRF: o painel não busca URL fornecida pelo usuário.

## 5. Teste adversário (A21) — vetores tentados antes da publicação

Executado localmente em 2026-12-09 contra o painel em modo demonstração
e contra o servidor com telemetria injetada:

| # | Vetor | Resultado |
|---|---|---|
| 1 | XSS via `estado` na telemetria MQTT (`<script>alert(1)</script>`) | **Bloqueado** — estado fora da allowlist é descartado; o relatório usa `escapeHtml` |
| 2 | Telemetria com `db_a: 999`, `dose_pct: -5`, `dose_pct: "42"` | **Bloqueado** — validação de tipo/faixa descarta; painel não quebra |
| 3 | JSON malformado no tópico de telemetria/eventos | **Bloqueado** — descartado, painel continua (A10) |
| 4 | Comando `acao: "apagar_tudo"` / cenário `"lua"` | **Bloqueado** — 400 com erro genérico |
| 5 | Relatório com `format=pdf` | **Bloqueado** — 400 |
| 6 | Payload MQTT > 128 bytes no firmware | **Bloqueado** — comando ignorado (buffer limitado) |
| 7 | Rota `/api/nao-existe` | 404 genérico, sem stack trace |
| 8 | Headers de segurança ausentes | **Nenhum** — CSP, nosniff, X-Frame-Options, Referrer-Policy e Permissions-Policy presentes em toda resposta (teste automatizado) |
| 9 | `resetar_dose` via MQTT sem autenticação no broker | **Possível em loopback** — aceito por desenho (broker local sem auth, só loopback). Mitigação: nunca expor o broker sem autenticação + ACL (documentado). Vetor remoto: nenhum (sem porta pública) |
| 10 | Falsificação de leitura (telemetria falsa no broker) | **Possível em loopback** — mesma mitigação do item 9. O painel valida formato, mas não autentica a origem (o MQTT local não tem auth por desenho) |

Nenhum vetor burlado sem correção ou mitigação documentada.

## 6. Console do navegador (A39)

Verificado por leitura REAL do console com Playwright headless
(`chromium_headless_shell`): painel carregado, interação básica (troca de
cenário, comandos, abrir relatório) — **0 mensagens** de qualquer nível.
Evidência: log completo da verificação no relatório de entrega do builder.

## 7. Itens N/A (com motivo)

| Item | Motivo |
|---|---|
| B1–B32 (back-end com dados de usuário) | Não há conta, login, banco de dados nem dado pessoal. O painel é local, mono-usuário, sem persistência além de eventos de metadados. Se o projeto ganhar login ou dado de usuário, muda de categoria e a seção 2 passa a valer integralmente |
| A27, A28, A29, A31, A33, A35, A37, A38 | Sem domínio, sem uptime externo, sem PWA/service worker, sem Supabase, sem extração de arquivo, sem bot/App com escrita, sem RLS, sem ferramenta de acesso remoto |
| Imagem do Scorecard | A `ossf/scorecard-action` usa imagem `ghcr.io/ossf/scorecard-action:v2.6.0` por tag (dentro da action, não no meu workflow) — limitação conhecida da ferramenta de lockfile (imagens de container não são travadas pelo lockfile). As imagens que EU escolho (Dockerfile, compose) estão por digest `@sha256:` |

## 8. Decisões de segurança registradas

- **Sem autenticação no painel** — painel local (loopback) por desenho;
  expor exige reverse proxy com autenticação. Alternativa descartada:
  login + senha no painel (complexidade sem ganho em uso local).
- **Broker Mosquitto sem autenticação em loopback** — a autenticação é o
  próprio loopback. Expor exige `password_file` + ACL (instruções no
  `mosquitto/mosquitto.conf`).
- **Âmbar funcional `#D97706`** — cor de aviso nos estados intermediários
  (atenção/alerta). Não é cor de marca; sem ela, os três níveis de risco
  ficariam indistinguíveis. Registrado no README.
- **Lockfile gerado à mão com valores verificados** — o `gh actions-lock`
  local não tinha token para github.com (o PAT do conector não é exposto
  ao agente). Cada valor foi conferido na API autenticada em 2026-12-09;
  a cobertura foi validada com `gh actions-lock --verify-local` e a
  proveniência é verificada no CI (`verify-lockfile.yml`). **Lição
  registrada em 2026-12-09:** os manifests das actions compostas fixam
  as dependências transitivas por SHA completo — as entradas transitivas
  do lockfile têm que ser chaveadas pelo SHA (`owner/repo@<sha40>`, com
  `ref` = tag), não pela tag; a primeira versão do lockfile, com chaves
  por tag, fez o job do Trivy falhar no setup ("lockfile missing pin
  for ...@<sha>") e o `--verify` reprovar. Corrigido na mesma passada
  (ver cabeçalho do `actions.lock`).
- **Dependências do simulador atualizadas em 2026-12-09** — o Dependabot
  abriu 5 alertas no push inicial (2 CRITICAL em `tinypool` 1.1.1 via
  vitest 3.2.7 + 3 MEDIUM em `vitest`/`@vitest/mocker`). Corrigido com
  o upgrade vitest 3.2.7 → 4.1.12 (npm 11; o npm 10 local falha com
  `Cannot read properties of null (reading 'edgesOut')` nesse grafo):
  o vitest 4 não depende mais do `tinypool`, que saiu da árvore; os
  49 testes passam e o `npm audit` do CI ficou limpo.
- **Frame-buster**: o painel é servido pelo Fastify com `frame-ancestors
  'none'` por header (A7) — não há meta CSP com diretiva válida só por
  header (A39).

