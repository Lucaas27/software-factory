#!/usr/bin/env bun
// software-factory orchestrator.
//   run                         Run the orchestrator (the default).
//   join <panel> <token> [--foreground]
//                               Join the factory with a command from the panel, then install a
//                               login service (or, with --foreground, run here; for hosts).
//   uninstall                   Remove the login service.
import { hostname } from "node:os";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { loadEnvFile } from "./env-file";
import { applyPayload, redeem } from "./join";
import { installService, uninstallService } from "./service";

const [command = "run", ...args] = process.argv.slice(2);

if (command === "run" || command === "--once") {
  await import("./index");
} else if (command === "join") {
  const [panelArg, token] = args.filter((a) => !a.startsWith("--"));
  if (!panelArg || !token) throw new Error("usage: join <panel url> <token> [--foreground]");
  const panel = panelArg.replace(/\/$/, "");
  const name = hostname();
  console.log(`Joining ${panel} as ${name}…`);
  const payload = await redeem(panel, token, name);
  loadEnvFile();
  const extra: Record<string, string> = { FACTORY_PANEL_URL: panel, FACTORY_MACHINE_KEY: payload.machineKey };
  if (!payload.secrets.CLAUDE_CODE_OAUTH_TOKEN && !process.env.CLAUDE_CODE_OAUTH_TOKEN && process.stdin.isTTY) {
    console.log("\nThe panel has no Claude token. Jobs here can use your Claude subscription through a long-lived token.");
    if ((prompt("Create one now with `claude setup-token`? [Y/n]") ?? "y").trim().toLowerCase() !== "n") {
      spawnSync("claude", ["setup-token"], { stdio: "inherit" });
      const pasted = (prompt("Paste the token it printed (or press Enter to skip):") ?? "").trim();
      if (pasted) extra.CLAUDE_CODE_OAUTH_TOKEN = pasted;
    }
  }
  applyPayload(payload, extra, name);
  console.log(`Joined. Settings are in ${process.env.FACTORY_CONFIG_DIR ?? "~/.config/software-factory"}.`);
  if (args.includes("--foreground") || payload.placement === "host") {
    await import("./index");
  } else {
    console.log(installService([process.execPath, resolve(process.argv[1]!), "run"]));
  }
} else if (command === "uninstall") {
  console.log(uninstallService());
} else {
  console.error(`unknown command ${command}; use run, join or uninstall`);
  process.exit(2);
}
