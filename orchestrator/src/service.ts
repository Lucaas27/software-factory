// Installs the orchestrator as a login service on this computer: launchd on macOS, systemd --user
// on Linux. Secrets stay in orchestrator.env, which the orchestrator reads itself at start.
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { CONFIG_DIR } from "./config";

const LABEL = "dev.software-factory.orchestrator";
const LOG_DIR = join(CONFIG_DIR, "logs");
const plistPath = () => join(homedir(), "Library", "LaunchAgents", `${LABEL}.plist`);
const unitPath = () => join(homedir(), ".config", "systemd", "user", "software-factory.service");
const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** `command` is the full argv that runs the orchestrator, such as [bun, orchestrator.js, "run"]. */
export function installService(command: string[]): string {
  mkdirSync(LOG_DIR, { recursive: true });
  const env = { PATH: process.env.PATH ?? "/usr/bin:/bin", FACTORY_CONFIG_DIR: CONFIG_DIR };
  if (process.platform === "darwin") {
    const plist = plistPath();
    try {
      execFileSync("launchctl", ["unload", plist], { stdio: "ignore" });
    } catch {}
    mkdirSync(join(plist, ".."), { recursive: true });
    const log = join(LOG_DIR, "orchestrator.log");
    writeFileSync(
      plist,
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${LABEL}</string>
<key>ProgramArguments</key><array>${command.map((c) => `<string>${xml(c)}</string>`).join("")}</array>
<key>EnvironmentVariables</key><dict>${Object.entries(env).map(([k, v]) => `<key>${k}</key><string>${xml(v)}</string>`).join("")}</dict>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
<key>StandardOutPath</key><string>${xml(log)}</string>
<key>StandardErrorPath</key><string>${xml(log)}</string>
</dict></plist>
`,
    );
    execFileSync("launchctl", ["load", plist]);
    return `Installed as a login service. Log: ${log}`;
  }
  if (process.platform === "linux") {
    const unit = unitPath();
    mkdirSync(join(unit, ".."), { recursive: true });
    const quote = (s: string) => (/[\s"\\]/.test(s) ? JSON.stringify(s) : s);
    writeFileSync(
      unit,
      `[Unit]
Description=software-factory orchestrator
After=network-online.target

[Service]
${Object.entries(env).map(([k, v]) => `Environment=${quote(`${k}=${v}`)}`).join("\n")}
ExecStart=${command.map(quote).join(" ")}
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
`,
    );
    execFileSync("systemctl", ["--user", "daemon-reload"]);
    execFileSync("systemctl", ["--user", "enable", "--now", "software-factory"]);
    execFileSync("systemctl", ["--user", "restart", "software-factory"]);
    return "Installed as a user service. Logs: journalctl --user -u software-factory -f";
  }
  throw new Error(`no service installer for ${process.platform}; run the orchestrator with --foreground instead`);
}

export function uninstallService(): string {
  if (process.platform === "darwin") {
    try {
      execFileSync("launchctl", ["unload", plistPath()], { stdio: "ignore" });
    } catch {}
    rmSync(plistPath(), { force: true });
  } else if (process.platform === "linux") {
    try {
      execFileSync("systemctl", ["--user", "disable", "--now", "software-factory"], { stdio: "ignore" });
    } catch {}
    rmSync(unitPath(), { force: true });
  }
  return "Uninstalled the service.";
}
