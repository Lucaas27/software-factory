<<<<<<< HEAD
import { hostname } from "node:os";
import { loadConfig, secretsSchema } from "./config";
import { NullExecutor } from "./executor";
import { readAppFile } from "./github/app";
import { RestGitHub } from "./github/rest";
import { Orchestrator } from "./loop";
import { serveWebhooks } from "./webhook";

const config = loadConfig();
const secrets = secretsSchema.parse(process.env);
const name = config.name ?? hostname();
const log = (event: string, fields: Record<string, unknown> = {}) => console.log(JSON.stringify({ at: new Date().toISOString(), event, ...fields }));

// Milestone 3 replaces the NullExecutor with the local Claude Code executor.
const orchestrator = new Orchestrator(new RestGitHub(readAppFile()), config, new NullExecutor(), name, process.env.npm_package_version ?? "0.0.0");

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
=======
import { loadConfig } from "./config";

// The orchestrator's entry point. Milestone 2 adds the issue source and the claim loop.
const config = loadConfig();
console.log(JSON.stringify({ event: "start", placement: config.placement, controlRepo: config.controlRepo }));
>>>>>>> origin/main
