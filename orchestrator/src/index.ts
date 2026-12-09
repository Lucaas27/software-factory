import { existsSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { CONFIG_DIR, loadConfig, secretsSchema } from "./config";
import { loadEnvFile } from "./env-file";
import { installationToken } from "./github/app";
import { applyPayload, fetchRepoSecrets, fetchSync, PanelError, waitForWake } from "./join";
import { listen, type Listener } from "./realtime";
import { jobKey } from "./executor";
import { BoxExecutor } from "./executors/box";
import { upstashBoxApi } from "./executors/box-api";
import { fileCodexAuth } from "./executors/codex-auth";
import { LocalExecutor } from "./executors/local";
import { playbook } from "./prompt";
import { readAppFile } from "./github/app-file";
import { RestGitHub } from "./github/rest";
import { claudeLoginToken, UsageTracker } from "./limits";
import { Orchestrator } from "./loop";
import { PanelControl } from "./panel-control";
import { claudePmRunner } from "./pm-runner";
import { serveWebhooks } from "./webhook";
import { currentBundle, installBuild, shouldUpdate } from "./update";
import { buildVersion } from "@factory/shared";

/** How often this orchestrator asks the panel to save spend history, and how soon after start the first ask is. */
const SPEND_HISTORY_EVERY_MS = 60 * 60_000;
const SPEND_HISTORY_FIRST_MS = 2 * 60_000;
/** How often to ask the panel for the wake number while Realtime delivers wakes as they happen. */
const REALTIME_POLL_MS = 120_000;

loadEnvFile();
const config = loadConfig();
const secrets = secretsSchema.parse(process.env);
const app = readAppFile();
const name = config.name ?? hostname();
const log = (event: string, fields: Record<string, unknown> = {}) => console.log(JSON.stringify({ at: new Date().toISOString(), event, ...fields }));

// Installed from the panel, the orchestrator is one bundled file with mcp-server.js beside it.
const bundledMcp = join(import.meta.dir, "mcp-server.js");
// Mutated in place when a sync brings a new Claude token.
const agentEnv: Record<string, string | undefined> = { CLAUDE_CODE_OAUTH_TOKEN: secrets.CLAUDE_CODE_OAUTH_TOKEN };
const local = new LocalExecutor({
  checkouts: config.checkouts,
  root: CONFIG_DIR,
  mcpCommand: [process.execPath, existsSync(bundledMcp) ? bundledMcp : join(import.meta.dir, "mcp", "server.ts")],
  playbook: playbook(),
  gitIdentity: config.gitIdentity,
  env: agentEnv,
  codexBin: process.env.FACTORY_CODEX_BIN,
  githubToken: () => installationToken(app),
  // Repo secrets come from the panel only, one repo at a time, and stay in memory.
  repoSecrets: process.env.FACTORY_PANEL_URL && process.env.FACTORY_MACHINE_KEY ? (repo) => fetchRepoSecrets(process.env.FACTORY_PANEL_URL!, process.env.FACTORY_MACHINE_KEY!, repo) : undefined,
});
// An Upstash Box is a place this orchestrator sends a job's agent to run, not an orchestrator: it
// still claims the job, watches the agent and does the PR work. The key comes from the panel's Settings.
const bundledMcpFile = existsSync(bundledMcp) ? bundledMcp : null;
const box = new BoxExecutor({
  api: upstashBoxApi(() => process.env.UPSTASH_BOX_API_KEY),
  // A Codex job in a Box runs with a copy of this machine's `codex login`, and takes back what Codex refreshed.
  codexAuth: fileCodexAuth(),
  size: config.box.size,
  root: CONFIG_DIR,
  playbook: playbook(),
  gitIdentity: config.gitIdentity,
  env: agentEnv,
  githubToken: () => installationToken(app),
  repoSecrets: process.env.FACTORY_PANEL_URL && process.env.FACTORY_MACHINE_KEY ? (repo) => fetchRepoSecrets(process.env.FACTORY_PANEL_URL!, process.env.FACTORY_MACHINE_KEY!, repo) : undefined,
  // The Box has no Bun workspace: it gets the MCP server as one bundled file.
  mcpSource: async () => {
    if (bundledMcpFile) return await Bun.file(bundledMcpFile).text();
    const built = await Bun.build({ entrypoints: [join(import.meta.dir, "mcp", "server.ts")], target: "bun" });
    if (!built.success) throw new Error("couldn't bundle the factory MCP server for the Box");
    return await built.outputs[0]!.text();
  },
});
const executors = { local, box };
const bundle = currentBundle();
const startedAt = Date.now();
const panel = process.env.FACTORY_PANEL_URL;
const machineKey = process.env.FACTORY_MACHINE_KEY;
// Joined from a panel: settings, heartbeats and the claim lease live there. Run without one, they
// fall back to the control issue in the control repo.
const panelControl = panel && machineKey ? new PanelControl(panel, machineKey) : undefined;
const version = bundle ? buildVersion(bundle.build) : (process.env.npm_package_version ?? "0.0.0");
const orchestrator = new Orchestrator(RestGitHub.forApp(app), config, executors, name, version, undefined, panelControl, claudePmRunner(local));
// The usage read prefers this machine's full Claude login: the endpoint refuses a setup-token.
orchestrator.usage = new UsageTracker({ claudeToken: () => claudeLoginToken() ?? agentEnv.CLAUDE_CODE_OAUTH_TOKEN ?? process.env.CLAUDE_CODE_OAUTH_TOKEN, log });

// Set when the panel says this machine was removed in Settings: it stops claiming and running work
// (agents already running finish on their own) and stays idle until it is joined again.
let removed = false;
const checkRemoved = (error: unknown) => {
  if (removed || !(error instanceof PanelError) || error.status !== 401) return false;
  removed = true;
  log("removed", { message: error.message });
  return true;
};

let running = false;
/** Whether the 5-second pump is applying run output; set below. */
let pumping = false;
let again = false;
// Bursts of webhooks (a push, its checks, a label) run as one tick, at most every MIN_GAP_MS.
const MIN_GAP_MS = 10_000;
let lastTickAt = 0;
let delayed: ReturnType<typeof setTimeout> | null = null;
async function tick() {
  if (removed) return;
  if (running) {
    again = true;
    return;
  }
  const wait = lastTickAt + MIN_GAP_MS - Date.now();
  if (wait > 0) {
    delayed ??= setTimeout(() => {
      delayed = null;
      void tick();
    }, wait);
    return;
  }
  lastTickAt = Date.now();
  running = true;
  try {
    // A pump that started first finishes first: both apply run output to the same status comments.
    while (pumping) await Bun.sleep(100);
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
// The panel keeps each job's spend in its history on this schedule, so the Spend page keeps counting
// work whose issue GitHub no longer shows. Only a joined orchestrator has a panel to ask.
if (panelControl) {
  const saveSpend = () =>
    panelControl.recordSpend().then(
      (saved) => log("spend:history", { saved }),
      (error: Error) => log("spend:history:error", { message: error.message }),
    );
  setTimeout(() => void saveSpend(), SPEND_HISTORY_FIRST_MS);
  setInterval(() => void saveSpend(), SPEND_HISTORY_EVERY_MS);
}

// Secrets and the App changed in the panel reach this machine within five minutes (job settings come with each wake). A new App or control repo
// needs a fresh start, which the service manager (or Docker's restart policy) gives it.
if (panel && machineKey) {
  setInterval(async () => {
    try {
      const { restart } = applyPayload(await fetchSync(panel, machineKey));
      agentEnv.CLAUDE_CODE_OAUTH_TOKEN = process.env.CLAUDE_CODE_OAUTH_TOKEN;
      if (restart) {
        log("sync:restart");
        process.exit(0);
      }
    } catch (error) {
      if (!checkRemoved(error)) log("sync:error", { message: (error as Error).message });
    }
  }, 5 * 60_000);
}
// GitHub's webhooks land on the panel; holding a request open there wakes this loop within a
// second of a new issue, comment or review, with no public address needed. Polling stays as the fallback.
if (panel && machineKey) {
  void (async () => {
    let seen = -1;
    let pending = null as { build: string; since: number; logged?: boolean } | null;
    // With Supabase the panel also broadcasts each wake; hearing one cuts the pause short, so the
    // panel is asked only every couple of minutes while the subscription is up.
    let listener: Listener | null = null;
    let listening = "";
    let nudge: (() => void) | null = null;
    // Dashboard › Refresh now: read both plans again at once, then wake the loop so the next heartbeat carries them.
    const refreshLimits = () => void orchestrator.usage?.refresh(true).catch(() => {}).finally(() => nudge?.());
    let usageSeen = -1;
    for (;;) {
      try {
        const askedAt = Date.now();
        const { wake, build, update, usage, realtime } = await waitForWake(panel, machineKey, Math.max(seen, 0));
        // The same request, for when Realtime isn't up: a newer time than last seen means someone pressed Refresh now.
        if (usageSeen >= 0 && usage > usageSeen) refreshLimits();
        usageSeen = usage;
        if ((realtime?.topic ?? "") !== listening) {
          listener?.close();
          listening = realtime?.topic ?? "";
          listener = realtime ? listen(realtime, (event) => (event === "refresh-limits" ? refreshLimits() : nudge?.()), { onState: (joined) => log("realtime", { joined }) }) : null;
        }
        if (bundle && build && build !== bundle.build) {
          if (pending?.build !== build) pending = { build, since: Date.now() };
          const state = { bundle, panelBuild: build, requestedAt: update, startedAt, busy: orchestrator.pmBusy || running, jobsBusy: orchestrator.jobsBusy, pendingMs: Date.now() - pending.since };
          if (shouldUpdate(state)) {
            log("update", { from: bundle.build, to: build });
            if (await installBuild(panel, machineKey, bundle, build)) {
              log("update:restart");
              process.exit(0);
            }
            log("update:skipped", { reason: "the panel's build changed while downloading" });
          } else if (!pending.logged) {
            pending.logged = true;
            log("update:waiting", { from: bundle.build, to: build, pmBusy: orchestrator.pmBusy, jobsBusy: orchestrator.jobsBusy, tickRunning: running });
          }
        } else pending = null;
        if (seen >= 0 && wake > seen) {
          log("wake");
          panelControl?.refresh();
          void tick();
        }
        seen = Math.max(seen, wake);
        // A panel on Vercel answers at once (holding requests open would use up the free plan's
        // memory hours), so ask again every 25 seconds rather than in a tight loop.
        const spent = Date.now() - askedAt;
        const pause = listener?.joined() ? REALTIME_POLL_MS : 25_000;
        if (spent < 20_000) {
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, pause - spent);
            nudge = () => {
              clearTimeout(timer);
              resolve();
            };
          });
          nudge = null;
        }
      } catch (error) {
        if (!checkRemoved(error)) log("wake:error", { message: (error as Error).message });
        await Bun.sleep(removed ? 5 * 60_000 : 30_000);
      }
    }
  })();
}
// Stage reports show up within seconds instead of at the next poll.
setInterval(async () => {
  if (pumping || running || removed) return;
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
