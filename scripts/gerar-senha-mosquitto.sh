#!/usr/bin/env bash
# ruido-nr15 — cria/atualiza um usuário no arquivo de senhas do Mosquitto.
# Uso: ./scripts/gerar-senha-mosquitto.sh [usuario]   (padrão: painel)
# Rode uma vez por papel: painel, simulador (e firmware, no broker da LAN).
# O arquivo mosquitto/passwd NÃO é commitado (.gitignore).
# Precisa do `mosquitto_passwd` local ou do Docker.
set -euo pipefail

USER_NAME="${1:-painel}"
PASSWD_FILE="$(cd "$(dirname "$0")/.." && pwd)/mosquitto/passwd"

# -c só na criação: rodar de novo para outro papel não apaga os demais.
CREATE_FLAG=""
if [ ! -f "$PASSWD_FILE" ]; then CREATE_FLAG="-c"; fi

if command -v mosquitto_passwd >/dev/null 2>&1; then
  mosquitto_passwd $CREATE_FLAG "$PASSWD_FILE" "$USER_NAME"
elif command -v docker >/dev/null 2>&1; then
  docker run --rm -v "$(dirname "$PASSWD_FILE"):/mosquitto/config" \
    eclipse-mosquitto:2.0.21 mosquitto_passwd $CREATE_FLAG /mosquitto/config/passwd "$USER_NAME"
else
  echo "ERRO: instale mosquitto_passwd ou Docker para gerar a senha." >&2
  exit 1
fi

# Legível pelo usuário mosquitto do contêiner (só hashes com salt,
# montado ro, gitignored): sem isso o broker não sobe.
chmod 644 "$PASSWD_FILE"
echo "Senha criada para o usuário '$USER_NAME' em mosquitto/passwd (não commitado)."
echo "Use MQTT_USER=$USER_NAME e MQTT_PASS=<a senha> no painel/simulador (nunca commite)."
