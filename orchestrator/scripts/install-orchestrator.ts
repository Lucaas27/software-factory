// Installs the orchestrator from this checkout as a login service (launchd or systemd --user).
//   bun run install:orchestrator [--uninstall]
// `join` does this for you; use this script when you run the orchestrator from source.
import { resolve } from "node:path";
import { installService, uninstallService } from "../src/service";

if (process.argv.includes("--uninstall")) console.log(uninstallService());
else console.log(installService([process.execPath, resolve(import.meta.dir, "..", "src", "cli.ts"), "run"]));
