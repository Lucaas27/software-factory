# The orchestrator for an always-on host. Mount the config dir (config.json, github-app.json)
# at /config and pass secrets as environment variables.
FROM oven/bun:1.4.4
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
RUN bun add -g @anthropic-ai/claude-code
WORKDIR /app
COPY package.json bun.lock ./
COPY shared/package.json shared/
COPY orchestrator/package.json orchestrator/
RUN bun install --frozen-lockfile --production
COPY shared shared
COPY orchestrator orchestrator
COPY playbooks playbooks
ENV FACTORY_CONFIG_DIR=/config
EXPOSE 4610
CMD ["bun", "orchestrator/src/cli.ts", "run"]
