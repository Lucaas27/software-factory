import { hostname } from "node:os";
import { loadConfig, secretsSchema } from "./config";
import { join } from "node:path";
import { CONFIG_DIR } from "./config";
import { UnavailableExecutor } from "./executor";
import { LocalExecutor } from "./executors/local";
import { playbook } from "./prompt";
import { readAppFile } from "./github/app-file";
import { RestGitHub } from "./github/rest";
import { Orchestrator } from "./loop";
import { serveWebhooks } from "./webhook";

const config = loadConfig();
const secrets = secretsSchema.parse(process.env);
const name = config.name ?? hostname();
const log = (event: string, fields: Record<string, unknown> = {}) => console.log(JSON.stringify({ at: new Date().toISOString(), event, ...fields }));

const local = new LocalExecutor({
  checkouts: config.checkouts,
  root: CONFIG_DIR,
  mcpCommand: [process.execPath, join(import.meta.dir, "mcp", "server.ts")],
  playbook: playbook(),
  gitIdentity: config.gitIdentity,
  env: secrets.CLAUDE_CODE_OAUTH_TOKEN ? { CLAUDE_CODE_OAUTH_TOKEN: secrets.CLAUDE_CODE_OAUTH_TOKEN } : {},
});
// The Upstash Box executor arrives in milestone 5.
const executors = { local, box: new UnavailableExecutor("Upstash Box jobs aren't available in this version yet") };
const orchestrator = new Orchestrator(RestGitHub.forApp(readAppFile()), config, executors, name, process.env.npm_package_version ?? "0.0.0");

let running = false;
let again = false;
async function tick() {
  if (running) {
    again = true;
    return;
  }
  running = true;
  try {
    do {
      again = false;
      const report = await orchestrator.tick();
      log("tick", report);
    } while (again);
  } catch (error) {
    log("tick:error", { message: (error as Error).message });
  } finally {
    running = false;
  }
}

log("start", { name, placement: config.placement, controlRepo: config.controlRepo });
if (config.placement === "host") {
  if (!secrets.GITHUB_WEBHOOK_SECRET) throw new Error("GITHUB_WEBHOOK_SECRET is required when placement is host");
  serveWebhooks(config.webhook.port, secrets.GITHUB_WEBHOOK_SECRET, (event) => {
    log("webhook", { event });
    void tick();
  });
  log("webhooks", { port: config.webhook.port });
}
if (process.argv.includes("--once")) {
  await tick();
  process.exit(0);
}
void tick();
setInterval(() => void tick(), config.pollSeconds * 1000);
// Stage reports show up within seconds instead of at the next poll.
let pumping = false;
setInterval(async () => {
  if (pumping || running) return;
  pumping = true;
  try {
    const moved = await orchestrator.pump();
    if (moved.length) log("pump", { moved });
  } catch (error) {
    log("pump:error", { message: (error as Error).message });
  } finally {
    pumping = false;
  }
}, 5000);
