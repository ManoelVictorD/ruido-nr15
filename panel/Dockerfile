# ruido-nr15 — painel (Fastify + React).
# Imagem mínima, processo não-root, sem segredo na imagem.
FROM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33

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
