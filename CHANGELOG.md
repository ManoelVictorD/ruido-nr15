# Changelog

## [Não lançado]

### Adicionado
- Elevações ESP-01–21 aplicadas (2026-12-18): molde universal de especialistas, catálogo de boas práticas por disciplina, release fechada com SBOM/atestação, acessibilidade de teclado e transversal de repositório.

Todas as mudanças relevantes deste projeto são registradas aqui
(formato inspirado em Keep a Changelog; datas em America/Sao_Paulo).

## [Não publicado]

### Segurança

- **Broker padrão alinhado ao firmware (ESP-09, 2026-12-18):** o
  firmware já exigia TLS 8883 + CA + credencial, mas o broker de
  exemplo era anônimo em texto claro (`127.0.0.1:1883`) — divergência
  que vira armadilha se o bind mudar. Agora o padrão
  (`mosquitto/mosquitto.conf` + `docker-compose.yml`) é TLS 8883 em
  loopback com `allow_anonymous false`, `password_file` e ACL por
  tópico, fail-closed sem certificados/senha (scripts novos
  `gerar-certificados-mqtt.sh`/`gerar-senha-mosquitto.sh`). Texto claro
  anônimo só na bancada explícita (`docker-compose.bancada.yml` +
  `mosquitto.bancada.conf`, rotulada insegura, sem credencial real; o
  ESP32 não alcança loopback e só fala TLS). Painel e simulador ganham
  `MQTT_CA_FILE`/`MQTT_USER`/`MQTT_PASS`, recusam `mqtts://` sem CA e
  credencial em URL `mqtt://` em texto claro. Regressões em
  `panel/server/firmware-tls.test.mjs` e nos testes de
  `validateBrokerUrl`.
