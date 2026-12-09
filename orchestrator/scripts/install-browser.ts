// Installs Playwright and Chromium once, outside the repo, so factory runs can take UI screenshots
// without installing a browser each time. The factory playbook looks in the same place.
//   bun run install:browser
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Where the browser install lives: FACTORY_BROWSER_DIR, else ~/.cache/software-factory/browser. */
export function browserDir(env: Record<string, string | undefined> = process.env, home = homedir()): string {
  return env.FACTORY_BROWSER_DIR?.trim() || join(home, ".cache", "software-factory", "browser");
}

/** The Playwright command and the browsers folder a run should use. */
export function browserPaths(dir: string) {
  return { playwright: join(dir, "node_modules", ".bin", "playwright"), browsers: join(dir, "browsers") };
}

async function run(cmd: string[], env: Record<string, string | undefined>, cwd?: string) {
  const proc = Bun.spawn(cmd, { env: env as Record<string, string>, cwd, stdout: "inherit", stderr: "inherit" });
  const code = await proc.exited;
  if (code !== 0) throw new Error(`${cmd.join(" ")} exited with ${code}`);
}

if (import.meta.main) {
  const dir = browserDir();
  const paths = browserPaths(dir);
  mkdirSync(dir, { recursive: true });
  const env = { ...process.env, PLAYWRIGHT_BROWSERS_PATH: paths.browsers };
  await run(["npm", "install", "--prefix", dir, "--no-save", "playwright"], env);
  await run([paths.playwright, "install", "chromium"], env);
  // System libraries need root; a failure here only means the browser may not start on this machine.
  try {
    await run([paths.playwright, "install-deps", "chromium"], env);
  } catch (error) {
    console.warn(`${(error as Error).message}. Run it as root once if the browser fails to start.`);
  }
  console.log(`Playwright ready: ${paths.playwright} (browsers in ${paths.browsers})`);
}
