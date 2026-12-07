# The panel, for self-hosting. Build from the repository root:
#   docker build -f panel/Dockerfile .
FROM node:22-slim
COPY --from=oven/bun:1.4.4 /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY package.json bun.lock tsconfig.base.json ./
COPY shared/package.json shared/
COPY orchestrator/package.json orchestrator/
COPY panel/package.json panel/
RUN bun install --frozen-lockfile
COPY shared shared
COPY orchestrator orchestrator
COPY playbooks playbooks
COPY panel panel
RUN bun run --cwd panel build
RUN mkdir -p /data && chown node:node /data
USER node
# Settings live in this file when there's no Vercel Blob store.
ENV NODE_ENV=production FACTORY_PANEL_STORE=/data/panel.json
VOLUME /data
EXPOSE 4600
WORKDIR /app/panel
CMD ["bun", "run", "start"]
