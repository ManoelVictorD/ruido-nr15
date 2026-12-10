# ruido-nr15 — painel (Fastify + React).
# Imagem mínima, processo não-root, sem segredo na imagem.
FROM node:24.24.0-alpine@sha256:0b019592717d952c939500c73f855a8441f7b6d0b9ad4b4cdcaf086c7de477c4

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY server ./server
COPY dist ./dist

USER node
EXPOSE 3000
ENV PORT=3000 HOST=0.0.0.0
CMD ["node", "server/server.mjs"]
