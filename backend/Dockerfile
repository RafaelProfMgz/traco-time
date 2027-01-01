# syntax=docker/dockerfile:1

# Cliente do MinIO, usado só pelo serviço minio-init do Compose (cria o bucket local).
FROM cgr.dev/chainguard/minio-client@sha256:39d3d6910f9c1c303113cdd2c8e2f51143df84f91d05ed812628ec18324d54b4 AS minio-client
FROM alpine:3.24 AS minio-init
COPY --from=minio-client /usr/bin/mc /usr/bin/mc

FROM node:26-bookworm-slim AS build
WORKDIR /app
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
# O Node 25+ não traz o corepack: instalado na versão fixa para respeitar o packageManager.
RUN npm install --global corepack@0.36.0 && corepack enable
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY tsconfig.json ./
COPY src ./src
RUN pnpm build && pnpm prune --prod

FROM node:26-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
USER node
EXPOSE 8000
HEALTHCHECK --interval=10s --timeout=3s CMD ["node", "-e", "fetch('http://127.0.0.1:8000/health').then(r=>{if(!r.ok)process.exitCode=1}).catch(()=>{process.exitCode=1})"]
# Padrão: API. Worker: "node dist/src/worker/main.js". Comandos: "node dist/src/comandos/<nome>.js".
CMD ["node", "dist/src/main.js"]
