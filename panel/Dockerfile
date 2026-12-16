# ruido-nr15 — painel (Fastify + React).
# Imagem mínima, processo não-root, sem segredo na imagem.
FROM node:26.14.0-alpine@sha256:454d0b047f8c94058fee4e5c4c05c6ff84eb61989321c334cbb6f343f295a9eb

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY server ./server
COPY dist ./dist

USER node
EXPOSE 3000
# Dentro do contêiner o painel escuta em 0.0.0.0 (senão o -p do Docker não
# alcança o processo). Comando (POST /api/command) fora do loopback só é
# aceito com PANEL_TOKEN configurado — defina-o ao publicar a porta:
#   docker run -e PANEL_TOKEN=<segredo> -p 127.0.0.1:3000:3000 ...
# Sem PANEL_TOKEN, comandos vindos da rede são recusados (403).
ENV PORT=3000 HOST=0.0.0.0
CMD ["node", "server/server.mjs"]
