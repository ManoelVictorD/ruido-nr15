# ruido-nr15 — Dose de ruído ocupacional + relatório NR-15

> **Ruído ocupacional sem medição vira passivo trabalhista.** Este projeto
> mede a dose de ruído de um ambiente de trabalho (ESP32 + microfone),
> calcula a dose acumulada e o NEN conforme a NR-15 (Anexo 1) e a NHO-01, e
> entrega um relatório exportável — com um simulador que roda o pipeline
> inteiro sem comprar hardware.

## Captura de tela

![Captura de tela da interface do projeto](tests/visual-baselines/desktop.png)

## A dor

A empresa com ambiente ruidoso (indústria, oficina, obra) não mede o ruído
de forma contínua: usa laudo pontual de consultoria (caro) uma vez por ano,
ou nada. Entre uma medição e outra, o ruído não é medido — e a empresa só
descobre o problema na ação trabalhista por insalubridade ou na
fiscalização. Quem paga é o SESMT / técnico de segurança do trabalho ou o
gerente de fábrica que responde pelo passivo. O menor entregável que prova
o valor: dose em tempo real + relatório NR-15 exportável, sem comprar
hardware (simulador).

## ⚠️ Leia antes de usar — medição indicativa, não certificada

**Este projeto NÃO é um dosímetro certificado.** A medição usa um microfone
de prototipagem (MAX9814) sem calibração rastreável. O relatório é um
**auxílio indicativo** para gestão preventiva de ruído e **não substitui a
medição certificada** (dosímetro calibrado, conforme NHO-01) para fins
legais, laudos, perícias ou comprovação de conformidade. Para qualquer
decisão legal, contrate medição com equipamento calibrado e profissional
habilitado. A ressalva está no painel, no relatório e em `docs/nr15.md`.

## O que o projeto faz

- **Firmware ESP32** (PlatformIO, C++): amostra o MAX9814, calcula o nível
  estimado em dB (**sem ponderação A** — o sensor não tem filtro A; a UI
  rotula "dB (est.)"), dose (NR-15, Anexo 1), Leq e NEN (NHO-01), máquina
  de estados com buzzer + LED locais (a decisão de alerta é local —
  funciona sem rede), publica telemetria por MQTT.
- **Painel web** (Fastify + React): dose em tempo real, medidor de nível,
  histórico, eventos, cenários do simulador, comandos (silenciar buzzer,
  zerar dose) e **relatório NR-15** (HTML, CSV, JSON). Abre com o modo
  demonstração embutido — funciona no navegador sem broker e sem hardware.
- **Simulador** (TypeScript): sensor virtual em 4 cenários (escritório,
  chão de fábrica, impactos/prensa, sensor desconectado) que publica nos
  **mesmos tópicos MQTT e formatos do firmware** — o painel não sabe a
  diferença entre o simulador e o ESP32 real.
- **Broker MQTT local** (Mosquitto, Docker): sem nuvem, sem conta. Padrão
  seguro (ESP-09): TLS 8883 + autenticação + ACL em `127.0.0.1` para
  simulador/painel (texto claro anônimo só na bancada explícita
  `docker-compose.bancada.yml`, insegura e sem credencial); no modo
  hardware o broker escuta na LAN com a mesma postura — ver
  `docs/architecture.md`.
- **Relatório NR-15**: exposição por faixa de nível, Leq, NEN, dose total,
  tabela de limites do Anexo 1 e a ressalva de medição não certificada.

## Como usar

### Opção 1 — só o painel (nada para instalar além do Node)

```bash
cd panel
npm ci
npm run build
npm run dev        # http://127.0.0.1:3000 — modo demonstração (sensor virtual)
```

O painel abre no cenário "chão de fábrica". Troque o cenário na interface
(escritório / fábrica / impactos / sensor desconectado) e veja a dose
acumular, o estado subir e o relatório em `/api/report?format=html`.

### Opção 2 — simulador + painel via MQTT (pipeline completo, sem hardware)

```bash
./scripts/gerar-certificados-mqtt.sh        # CA + certificado do broker
./scripts/gerar-senha-mosquitto.sh painel
./scripts/gerar-senha-mosquitto.sh simulador
docker compose up -d                        # Mosquitto TLS (127.0.0.1:8883, auth + ACL)
cd simulator
npm ci
MQTT_BROKER=mqtts://127.0.0.1:8883 MQTT_CA_FILE=../mosquitto/certs/ca.crt MQTT_USER=simulador MQTT_PASS=<senha> npm run sim -- --scenario fabrica
# em outro terminal:
cd ../panel
MQTT_BROKER=mqtts://127.0.0.1:8883 MQTT_CA_FILE=../mosquitto/certs/ca.crt MQTT_USER=painel MQTT_PASS=<senha> npm run dev
```

Bancada rápida **insegura** (texto claro anônimo só em loopback, sem
credencial, só simulador — nunca instalação):
`docker compose -f docker-compose.bancada.yml up -d` e
`MQTT_BROKER=mqtt://localhost:1883` nos dois comandos acima.

### Opção 3 — hardware real (ESP32 + MAX9814)

1. Monte conforme `docs/fiacao.md` e `docs/bom.md`.
2. Copie `firmware/src/secrets.h.example` para `firmware/src/secrets.h` e
   preencha Wi-Fi, broker e a credencial MQTT do firmware — **nunca
   commite o `secrets.h`**.
3. `cd firmware && pio run -t upload` (e `pio device monitor` para ver os logs).
4. Calibre o offset conforme `docs/calibracao.md`.
5. Suba um broker **alcançável pelo ESP32 na LAN, com autenticação + ACL**
   (o Mosquitto loopback do `docker compose` é só para simulador/painel na
   mesma máquina — o ESP32 não o alcança; passo a passo em
   `docs/architecture.md`, "Dois modos de broker") e o painel com
   `MQTT_BROKER` apontando para ele (credencial na URL, ex.:
   `mqtts://` + usuário + `:` + senha + `@192.168.0.100:8883` (montada em pedaços, nunca literal com senha no repo) — a URL nunca aparece no
   health nem em log).

## A matemática (NR-15, Anexo 1 + NHO-01)

- **Limite de tolerância**: 85 dB(A) por 8 h; a cada +5 dB(A), o tempo
  máximo cai pela metade (taxa de troca de 5 dB). O projeto usa a **tabela
  do Anexo 1** como referência (com interpolação log-linear), não a fórmula
  pura — a fórmula diverge até ~7% em alguns pontos.
- **Dose**: `D(%) = 100 × Σ (Ci / Ti)`. Dose ≥ 100% = limite ultrapassado.
- **NEN** (NHO-01): nível equivalente da jornada normalizado para 8 h.
- **Nível de ação**: 80 dB(A) (NR-09) — acima dele, ações preventivas.
- Detalhes e a tabela completa: `docs/nr15.md`.

## Máquina de estados

`normal` → `atencao` (80–84,9 dB) → `alerta` (85–89,9 dB) →
`critico` (≥ 90 dB sustentado ou dose ≥ 100%). `falha` quando o sensor
sai da faixa — nunca falso "normal". Subida exige 10 s sustentados
mirando o mesmo estado-alvo; descida tem histerese de 3 dB; `critico` por
dose é travado até `resetar_dose`. Acima de 115 dB: evento de pico, dose
com teto tabelado e relatório **não conforme** (nunca "conforme"). A mesma máquina existe em C++ (`firmware/src/state.*`) e
em TypeScript (`simulator/src/stateMachine.ts`).

## Stack

| Camada | Tecnologia |
|---|---|
| Firmware | ESP32, PlatformIO (Arduino core), PubSubClient 2.8 |
| Simulador | TypeScript, mqtt.js, Vitest |
| Painel (servidor) | Node 24, Fastify 5, @fastify/static |
| Painel (UI) | React 19, Vite 6 |
| Broker | Mosquitto 2 (Docker, só loopback) |
| CI | Gitleaks, npm audit, Semgrep, Trivy, CodeQL SARIF, OSSF Scorecard, dependency review, actions.lock |

## Testes

```bash
cd simulator && npm test        # testes Vitest (NR-15, máquina de estados, simulador)
cd ../panel && npm test          # testes do servidor (Node test runner)
cd ../firmware && pio test -e native   # testes Unity (mesma matemática, em C++)
```

O CI roda tudo isso + Gitleaks (histórico completo) + `npm audit
--audit-level=high` + Semgrep (ERROR bloqueia) + Trivy fs (HIGH/CRITICAL)
+ build do firmware ESP32 — todos bloqueantes.

## Segurança

- Nenhum segredo no código (Gitleaks bloqueante; `secrets.h` no
  `.gitignore`; credenciais só em variável de ambiente).
- Painel só em `127.0.0.1` por padrão; headers de segurança em toda
  resposta (CSP restritiva, `frame-ancestors 'none'` por header);
  `bodyLimit` 1 MB, timeout 30 s; erros genéricos sem stack trace.
- Comando (`POST /api/command`) só de loopback ou com `PANEL_TOKEN`
  (header `x-panel-token`), com rate-limit e checagem de Origin. No
  Docker o painel escuta em `0.0.0.0` dentro do contêiner: configure
  `PANEL_TOKEN` para comandar fora do loopback e declare os nomes/IPs
  aceitos em `PANEL_ALLOWED_HOSTS` (allowlist de Host/Origin anti-DNS-
  rebinding; por padrão só `127.0.0.1`/`localhost`/`::1`). MQTT no
  padrão seguro: `mqtts://` (TLS 8883 + CA via `MQTT_CA_FILE`,
  fail-closed sem CA) é o padrão; texto claro (`mqtt://`) só na
  bancada loopback explícita e sem credencial na URL. `/api/health` e logs
  nunca expõem a URL do broker (pode conter credencial).
- Toda entrada validada (comandos e cenários em allowlist; telemetria
  MQTT validada por tipo/faixa — estado fora da allowlist é descartado;
  relatório HTML com escape).
- Broker Mosquitto no padrão seguro (TLS 8883 + autenticação + ACL por
  tópico) em loopback no modo simulador e na LAN no modo hardware;
  texto claro anônimo só na bancada explícita. Firmware TLS-obrigatório
  com parser de comando estrito (ver `mosquitto/acl.example`,
  `docs/architecture.md` e
  `THREAT-MODEL.md`).
- Ver `SECURITY.md` (como reportar vulnerabilidade) e `THREAT-MODEL.md`
  (ameaças, controles e o mapa OWASP Top 10:2025).
- **Canary token (A49):** tripwire de detecção — https://canarytokens.com/articles/stuff/boto8ga398bpfeetkflvp5dvk/payments.js — se alguém acessar essa URL, um alerta vai para o e-mail de monitoramento do mantenedor.

## Identidade visual

Paleta própria do projeto (nunca a da Armadaine): primária grafite quente
`#292524`, secundária vermelho de alerta `#EF4444`, fundo `#FAF7F5`,
texto `#1C1917`. O âmbar `#D97706` aparece só como cor funcional de aviso
nos estados intermediários (atenção/alerta) — sem ele, os três níveis de
risco ficariam indistinguíveis; não é cor de marca.

## Fontes

- NR-15, Anexo 1 — limites de tolerância para ruído contínuo ou
  intermitente (Portaria MTb n.º 3.214/1978, com atualizações).
- NHO-01 — Procedimento Técnico: Avaliação da Exposição Ocupacional ao
  Ruído (Fundacentro) — NEN e dose.
- NR-09 — nível de ação de 80 dB(A).
- Validação da dor (6 perguntas): análise de mercado do programa
  (2026-12-07, §3.6) — empresa com ambiente ruidoso; usa hoje laudo
  pontual caro ou nada; descobre buscando "medição ruído NR-15".

## Referências do arsenal usadas

- **home-assistant/core** — referência de IoT local-first: controle
  local e privacidade em primeiro lugar (o painel e o broker não usam
  nuvem nem conta).
- **semgrep/semgrep** — SAST no CI (ERROR bloqueia, SARIF no code scanning).
- **gitleaks/gitleaks** — varredura de segredos no código e no histórico.
- **aquasecurity/trivy** — varredura de dependências/filesystem + SBOM.
- **ossf/scorecard-action** — postura de segurança da cadeia de suprimentos.
- **github/gh-actions-lock** — lockfile de Actions (A34).

## Limites honestos

- Sensor caseiro ≠ dosímetro certificado (ver o aviso no topo).
- Ruído de impacto (Anexo 2, limite de 130 dB(C)) está fora do escopo da
  v1: os picos são registrados, mas o relatório não avalia conformidade
  com o Anexo 2.
- Dose acumulada em memória: reiniciar o ESP32 zera a dose do turno;
  persistência em flash é v2.
- Sem WhatsApp na v1 (alerta por WhatsApp é evolução documentada no roadmap).

## Roadmap

- [ ] Alerta no WhatsApp (cenário crítico / dose ≥ 100%)
- [ ] Persistência da dose em flash (sobrevive a reinício do ESP32)
- [x] Autenticação no Mosquitto + ACL por tópico e TLS opcional no firmware (modo hardware na LAN)
- [ ] Avaliação de ruído de impacto (Anexo 2) no relatório
- [ ] Multi-setor (um ESP32 por setor, dose por trabalhador/turno)

## Licença

MIT — ver `LICENSE`.



Matriz de camadas de testes (baseline A65): [docs/MATRIZ-TESTES.md](docs/MATRIZ-TESTES.md).
