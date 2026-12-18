# ruido-nr15 — Arquitetura

> Método em 4 passos (system-design-primer): contexto → componentes →
> decisões → riscos. Ver também `THREAT-MODEL.md` (ameaças) e
> `docs/nr15.md` (a norma).

## 1. Contexto (a dor validada — 6 perguntas da seção 8)

1. **Quem paga** — o SESMT / técnico de segurança do trabalho de uma
   indústria com ambiente ruidoso (metalúrgica, marcenaria, gráfica,
   construção) ou o gerente de fábrica que responde pelo passivo
   trabalhista.
2. **Qual dor** — "A gente não sabe quanto ruído o pessoal toma no turno —
   só descobre na ação trabalhista ou na fiscalização."
3. **O que ele usa hoje** — nada contínuo: medição pontual com decibelímetro
   (ou app de celular) uma vez por ano, ou dosímetro alugado para a
   avaliação anual. Entre uma medição e outra, o ruído não é medido.
4. **Quanto vale resolver** — uma ação por insalubridade (adicional de 20%
   + retroativos + indenização) custa de milhares a dezenas de milhares
   de reais por trabalhador; uma fiscalização do MTE pode interditar o setor.
5. **Como ele descobre o produto** — busca por "dose de ruído NR-15" /
   "relatório NR-15", GitHub, LinkedIn do autor.
6. **Menor entregável que prova o valor** — simulador + painel com dose em
   tempo real e relatório NR-15 exportável, sem comprar hardware.

## 2. Componentes

```
MAX9814 (microfone)                 Mosquitto (Docker, local)
  └─ ESP32 (PlatformIO, C++) ──MQTT──► ruido-nr15/telemetria (retain)
       ├─ matemática NR-15 + NEN      ruido-nr15/eventos
       ├─ máquina de estados     ──►  ruido-nr15/comando
       ├─ buzzer + LED (decisão local)
       └─ dose acumulada por segundo
                                        │
Painel (Fastify + React) ◄──────────────┘  • dose, NEN, Leq, histórico,
Simulador (TS, mesmos tópicos/formatos) ──►   alertas, relatório NR-15
Modo demonstração (sensor virtual no painel) — o painel abre sem nada
```

| Componente | Responsabilidade | Tecnologia |
|---|---|---|
| Firmware | Amostrar o microfone, calcular nível estimado em dB (sem ponderação A)/dose/NEN, máquina de estados, buzzer/LED, MQTT | ESP32, PlatformIO, Arduino core, PubSubClient |
| Simulador | Sensor virtual (4 cenários) + mesma matemática do firmware, publica nos mesmos tópicos | TypeScript, mqtt.js, Vitest |
| Painel (servidor) | Assina MQTT, modo demonstração embutido, API REST, relatório NR-15, headers de segurança | Node 24, Fastify |
| Painel (UI) | Medidor, dose, histórico, cenários, comandos, eventos, exportação | React 19, Vite |
| Broker | Transporte local de telemetria (sem nuvem, sem conta) | Mosquitto 2 (Docker) |

### Formatos (contrato entre firmware, simulador e painel)

Telemetria (`ruido-nr15/telemetria`, retain):
`{db_a, leq_1min, dose_pct, nen_db, tempo_restante_min, estado, cenario?, ts}`.
O firmware real NÃO envia `cenario` (só simulador/demo), envia `ts` em
millis de uptime e usa sentinela `-1` para "sem leitura/sem limite" — o
painel aceita e normaliza tudo isso (cenário em allowlist quando presente,
campos fora do contrato descartados, payload com teto de 4 KB). `db_a`
mantém o nome por compatibilidade, mas o valor é **dB estimado sem
ponderação A** (o MAX9814 não tem filtro A) — a UI e o relatório rotulam
"dB (est.)"; "dB(A)" só aparece nos limites normativos da NR-15.

Eventos (`ruido-nr15/eventos`):
`{tipo, detalhe, ts}` — tipos: `estado`, `buzzer`, `comando`, `cenario`,
`pico` (nível acima de 115 dB). O painel só aceita tipo em allowlist,
detalhe string limitado e esses três campos; flood é limitado por
rate-limit e a persistência é atômica e agrupada.

Comandos (`ruido-nr15/comando`):
`{acao: "silenciar" | "resetar_dose" | "cenario", valor?, ts}`.

### Máquina de estados

`normal` → `atencao` (80–84,9 dB, nível de ação) → `alerta`
(85–89,9 dB) → `critico` (≥ 90 dB sustentado ou dose ≥ 100%).
`falha` quando o sensor sai da faixa. Subida exige 10 s sustentados
mirando o MESMO estado-alvo (trocar de alvo zera a contagem); descida tem
histerese de 3 dB; `critico` por dose é travado até `resetar_dose`.
Acima de 115 dB a exposição não é permitida sem proteção: a dose acumula
com o teto do último ponto da tabela (115 dB → 7 min), gera evento `pico`
e o relatório marca **não conforme** — um pico de 1 s não trava a dose em
100% pelo turno, mas também nunca vira "conforme". A mesma máquina existe em C++ (`firmware/src/state.*`) e
em TypeScript (`simulator/src/stateMachine.ts`) — os testes conferem os
dois lados com os mesmos casos.

### Persistência

Eventos em `panel/data/events.json` (local, cap de 500, escrita atômica
agrupada). Histórico de telemetria em memória (cap de 300 amostras). O
relatório rotula a **janela real** das amostras retidas (início/fim) e
calcula a dose com o intervalo real entre amostras (firmware publica a
cada 2 s) e o nível exato — a janela não é o turno inteiro. Nada sai da
máquina; nenhum dado pessoal é coletado.

### Dois modos de broker (não confundir)

1. **Simulador/painel na mesma máquina (padrão seguro, ESP-09)** — o
   `docker-compose.yml` sobe o Mosquitto em `127.0.0.1:8883` com TLS,
   `allow_anonymous false`, `password_file` + `acl_file`
   (`mosquitto/acl.example`). Gere CA/certificado e as senhas dos
   papéis `painel`/`simulador` com `scripts/gerar-certificados-mqtt.sh`
   e `scripts/gerar-senha-mosquitto.sh`; sem eles o broker não sobe
   (fail-closed). Painel/simulador usam `mqtts://127.0.0.1:8883` +
   `MQTT_CA_FILE` + `MQTT_USER`/`MQTT_PASS` (sem CA, recusam conectar).
   Bancada **insegura** explícita: `docker-compose.bancada.yml` sobe
   texto claro anônimo só em `127.0.0.1:1883`, sem credencial — só
   para teste local; o ESP32 **não** alcança loopback e só fala TLS,
   então comando de bancada nunca chega ao hardware.
2. **Hardware real (ESP32 na LAN)** — o broker precisa escutar na rede
   local com a **mesma postura**: TLS na 8883, `allow_anonymous false`,
   `password_file` + `acl_file` (firmware só publica
   telemetria/eventos e escuta comando; painel faz o inverso) —
   anônimo/texto claro na LAN permitiria injetar telemetria falsa e
   `resetar_dose`. No firmware, preencha `MQTT_USERNAME`/`MQTT_PASSWORD`
   e `MQTT_USE_TLS 1` + `MQTT_CA_CERT` no `secrets.h` (sem CA o
   firmware se recusa a conectar). No painel/simulador, `MQTT_BROKER`
   `mqtts://192.168.0.100:8883` + `MQTT_CA_FILE` + `MQTT_USER`/
   `MQTT_PASS` — credencial nunca em URL em texto claro nem em log
   (só host mascarado).

## 3. Decisões (registro)

| Decisão | Alternativa descartada | Motivo |
|---|---|---|
| Tabela do Anexo 1 como referência legal (+ interpolação log-linear) | Fórmula pura de taxa de troca (5 dB) | A tabela é a referência legal; a fórmula diverge até ~7% em alguns pontos (ex.: 88 dB = 300 min na tabela vs 316,7 na fórmula) |
| Dose por segundo (dt = 1 s) | Dose por faixa de 1 dB | Mais preciso com nível oscilante; custo desprezível |
| MQTT local (Mosquitto), sem nuvem | Broker em nuvem / HTTP polling | Custo zero, privacidade, funciona offline; o painel não depende de conta |
| Painel com modo demonstração embutido | Exigir broker para abrir o painel | A interface tem que abrir e funcionar no navegador sem nada instalado (regra 20) |
| Fastify em vez de Express | Express | Body limit e timeout nativos, performance, validação explícita |
| React sem biblioteca de componentes | shadcn/ui, MUI | O painel é pequeno; componentes próprios mantêm o controle total do visual industrial (modelo shadcn: possuir o código) |
| Comando do painel com token/loopback | Login + senha / sem proteção | `POST /api/command` só de loopback ou com `PANEL_TOKEN` (header `x-panel-token`), com rate-limit e checagem de Origin; no Docker (`HOST=0.0.0.0`) configure `PANEL_TOKEN`. Leitura continua local por padrão |
| MAX9814 em vez de KY-038 | KY-038 (comparador) | O MAX9814 dá saída analógica com AGC — permite estimar o nível em dB (sem ponderação A); o KY-038 só dá limiar digital |
| Sem WhatsApp na v1 | Alerta no WhatsApp (como o gas-seguro) | Escopo v1: dose + relatório; alerta por WhatsApp é evolução documentada no roadmap |

## 4. Riscos

- **Sensor caseiro ≠ dosímetro certificado** — o maior risco do projeto é
  a falsa sensação de segurança. Mitigado: ressalva em 4 lugares (README,
  painel, relatório, docs) + calibração documentada + o relatório diz
  "indicativo" em todas as páginas.
- **Calibração deriva com temperatura/umidade** — o offset precisa de
  recalibração periódica; documentado em `docs/calibracao.md`.
- **Ruído impulsivo vs contínuo** — a NR-15 trata ruído de impacto no
  Anexo 2 (limite 130 dB(C) de pico). A v1 mede ruído contínuo/intermitente
  (Anexo 1); picos são registrados, mas o relatório não cobre o Anexo 2.
- **Broker na rede local** — padrão seguro nos dois modos (TLS 8883 +
  usuário/senha + ACL por tópico; firmware TLS-obrigatório).
  `allow_anonymous` só existe na bancada explícita em loopback
  (`docker-compose.bancada.yml`, insegura, sem credencial, só
  simulador). Comando MQTT passa por parser JSON estrito.
- **Dose acumulada em memória** — reiniciar o ESP32 zera a dose do turno;
  o painel mantém o histórico em memória. Persistência em flash é v2.

## 5. Disponibilidade (system-design-primer, em números)

O painel é local: disponibilidade = a da máquina onde roda. O firmware
decide localmente (buzzer/LED) mesmo sem rede — a função de segurança não
depende de nenhum componente de rede. O broker é o único ponto de falha
da telemetria; sem ele, o painel cai para o modo demonstração e o firmware
continua alertando localmente.
