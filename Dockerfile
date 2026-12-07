# The orchestrator, for an always-on host. compose.yaml runs it next to the panel; on its own,
# mount a volume at /config and run `bootstrap` or `join` (see README).
FROM oven/bun:1.4.4
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates curl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json bun.lock ./
COPY shared/package.json shared/
COPY orchestrator/package.json orchestrator/
COPY panel/package.json panel/
RUN bun install --frozen-lockfile --production --filter @factory/orchestrator --filter @factory/shared
COPY shared shared
COPY orchestrator orchestrator
COPY playbooks playbooks
RUN mkdir -p /config && chown bun:bun /config
# Claude Code refuses to skip permission prompts as root, so the agents run as the bun user.
USER bun
RUN curl -fsSL https://claude.ai/install.sh | bash
ENV PATH=/home/bun/.local/bin:$PATH FACTORY_CONFIG_DIR=/config
VOLUME /config
EXPOSE 4610
CMD ["bun", "orchestrator/src/cli.ts", "run"]
