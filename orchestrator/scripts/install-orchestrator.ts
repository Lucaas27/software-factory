// Installs the orchestrator as a user service on this machine: launchd on macOS, systemd --user on Linux.
//   bun run install:orchestrator [--uninstall]
// Secrets come from ~/.config/software-factory/orchestrator.env (mode 600), which the service loads.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { CONFIG_DIR } from "../src/config";

const uninstall = process.argv.includes("--uninstall");
const entry = resolve(import.meta.dir, "..", "src", "index.ts");
const bun = process.execPath;
const envFile = join(CONFIG_DIR, "orchestrator.env");
const logDir = join(CONFIG_DIR, "logs");
mkdirSync(logDir, { recursive: true });

if (!uninstall && !existsSync(envFile)) {
  writeFileSync(envFile, "# CLAUDE_CODE_OAUTH_TOKEN=\n# UPSTASH_BOX_API_KEY=\n# GITHUB_WEBHOOK_SECRET=\n", { mode: 0o600 });
  console.log(`created ${envFile}; put your secrets there`);
}

if (process.platform === "darwin") {
  const label = "dev.software-factory.orchestrator";
  const plist = join(homedir(), "Library", "LaunchAgents", `${label}.plist`);
  try {
    execFileSync("launchctl", ["unload", plist], { stdio: "ignore" });
  } catch {}
  if (uninstall) {
    rmSync(plist, { force: true });
    console.log("uninstalled");
    process.exit(0);
  }
  // launchd has no env-file option, so a tiny shell wrapper sources it.
  writeFileSync(
    plist,
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array><string>/bin/sh</string><string>-c</string><string>set -a; . "${envFile}"; set +a; exec "${bun}" "${entry}"</string></array>
<key>EnvironmentVariables</key><dict><key>PATH</key><string>${process.env.PATH}</string></dict>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
<key>StandardOutPath</key><string>${join(logDir, "orchestrator.log")}</string>
<key>StandardErrorPath</key><string>${join(logDir, "orchestrator.log")}</string>
</dict></plist>
`,
  );
  execFileSync("launchctl", ["load", plist]);
  console.log(`installed ${label}; log: ${join(logDir, "orchestrator.log")}`);
} else if (process.platform === "linux") {
  const unit = join(homedir(), ".config", "systemd", "user", "software-factory.service");
  if (uninstall) {
    try {
      execFileSync("systemctl", ["--user", "disable", "--now", "software-factory"], { stdio: "ignore" });
    } catch {}
    rmSync(unit, { force: true });
    console.log("uninstalled");
    process.exit(0);
  }
  mkdirSync(join(unit, ".."), { recursive: true });
  writeFileSync(
    unit,
    `[Unit]
Description=software-factory orchestrator
After=network-online.target

[Service]
EnvironmentFile=${envFile}
Environment=PATH=${process.env.PATH}
ExecStart=${bun} ${entry}
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
`,
  );
  execFileSync("systemctl", ["--user", "daemon-reload"]);
  execFileSync("systemctl", ["--user", "enable", "--now", "software-factory"]);
  console.log("installed software-factory.service; logs: journalctl --user -u software-factory -f");
} else {
  throw new Error(`no service installer for ${process.platform}; run bun run orchestrator in a terminal instead`);
}
