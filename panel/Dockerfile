# ruido-nr15 — painel (Fastify + React).
# Imagem mínima, processo não-root, sem segredo na imagem.
FROM node:24-alpine@sha256:c20202e30389495313c0525dea9595a486ff2b09dda6bdf40bf95706e2498a54

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY server ./server
COPY dist ./dist

USER node
EXPOSE 3000
ENV PORT=3000 HOST=0.0.0.0
CMD ["node", "server/server.mjs"]
