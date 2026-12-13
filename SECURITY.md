# Política de segurança — ruido-nr15

## Como reportar uma vulnerabilidade

**Não abra uma issue pública** para vulnerabilidades. Reporte por um destes
canais:

- **GitHub Security Advisories** (preferido): aba *Security → Report a
  vulnerability* neste repositório.
- **E-mail**: victorduarterabelo@gmail.com, com o assunto
  `[ruido-nr15] vulnerabilidade`.

Inclua: o que você encontrou, onde (arquivo/linha ou rota), como reproduzir
e o impacto que você estima. Se for um problema no firmware, diga se ele
exige acesso físico ao ESP32 ou se pode ser explorado pela rede.

## Prazos de resposta

- Confirmação de recebimento: até **2 dias úteis**.
- Avaliação e plano de correção: até **7 dias úteis**.
- Correção de vulnerabilidade crítica: até **24 h** após a confirmação
  (baseline A26).

## Escopo

Este projeto é um protótipo de medição **indicativa** de ruído ocupacional:

- **Em escopo**: painel web (Fastify + React), simulador, firmware ESP32,
  broker Mosquitto local, workflows de CI, dependências.
- **Fora de escopo**: o sensor MAX9814 em si (hardware de prototipagem —
  a limitação de precisão é documentada, não é uma vulnerabilidade), e
  qualquer instalação que exponha o painel ou o broker na rede sem a
  autenticação documentada no `THREAT-MODEL.md` (isso é configuração
  insegura do operador, não defeito do projeto).

## O que o projeto faz com dados

- **Nenhum dado pessoal é coletado.** O painel registra só metadados de
  eventos (tipo, detalhe, timestamp) em `panel/data/events.json`, local,
  sem nuvem e sem conta.
- Nenhuma telemetria sai da máquina onde o painel roda (o broker é local,
  só loopback por padrão).
- Logs não contêm segredos nem dados pessoais (baseline A11).

## Boas práticas para quem instala

- Nunca exponha o painel (`127.0.0.1` por padrão) na rede sem
  `PANEL_TOKEN` configurado (o comando só aceita loopback ou token) — e,
  para exposição além da LAN, use reverse proxy com autenticação. Broker
  Mosquitto na rede (modo hardware) exige autenticação + ACL por tópico,
  com TLS de preferência (ver `THREAT-MODEL.md` e `docs/architecture.md`).
- Nunca commite `firmware/src/secrets.h` — use o
  `secrets.h.example` como modelo.
- Recalibre o sensor a cada 3 meses (ver `docs/calibracao.md`).
- Lembre-se: o relatório é indicativo e não substitui a medição
  certificada (ver o aviso no README).
