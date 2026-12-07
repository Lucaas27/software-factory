import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "factory-join-"));
process.env.FACTORY_CONFIG_DIR = dir;
process.env.FACTORY_GITHUB_APP = join(dir, "github-app.json");
const { parseEnv } = await import("../src/env-file");
const { applyPayload } = await import("../src/join");

const payload = {
  placement: "machine" as const,
  owners: ["lucaas27"],
  controlRepo: "Lucaas27/software-factory",
  app: { id: 1, slug: "factory", client_id: "c", client_secret: "s", webhook_secret: "w", pem: "PEM", installation_id: 9 },
  gitIdentity: { name: "Lucaas27", email: "1+Lucaas27@users.noreply.github.com" },
  secrets: { CLAUDE_CODE_OAUTH_TOKEN: null, UPSTASH_BOX_API_KEY: "box-key", GITHUB_WEBHOOK_SECRET: null },
};

test("parseEnv reads KEY=value lines and drops quotes and comments", () => {
  expect(parseEnv('# c\nA=1\nB="two words"\n\nC=\'x=y\'\nbad\n')).toEqual({ A: "1", B: "two words", C: "x=y" });
});

test("applyPayload writes private files and keeps local-only settings", () => {
  writeFileSync(join(dir, "config.json"), JSON.stringify({ owners: ["old"], controlRepo: "a/b", checkouts: { "a/b": "/src/b" } }));
  writeFileSync(join(dir, "orchestrator.env"), 'CLAUDE_CODE_OAUTH_TOKEN="typed-at-join"\n');
  expect(applyPayload(payload, { FACTORY_MACHINE_KEY: "k" }, "laptop").restart).toBe(true);
  const config = JSON.parse(readFileSync(join(dir, "config.json"), "utf8"));
  expect(config).toMatchObject({ owners: ["lucaas27"], controlRepo: "Lucaas27/software-factory", checkouts: { "a/b": "/src/b" }, name: "laptop" });
  const env = parseEnv(readFileSync(join(dir, "orchestrator.env"), "utf8"));
  // The panel holds no Claude token, so the one typed at join stays.
  expect(env).toEqual({ CLAUDE_CODE_OAUTH_TOKEN: "typed-at-join", FACTORY_MACHINE_KEY: "k", UPSTASH_BOX_API_KEY: "box-key" });
  expect(statSync(join(dir, "orchestrator.env")).mode & 0o777).toBe(0o600);
  expect(statSync(join(dir, "github-app.json")).mode & 0o777).toBe(0o600);
  // The same payload again changes nothing that needs a restart.
  expect(applyPayload(payload).restart).toBe(false);
});

test("a payload without a control repo joins, and keeps one already configured", () => {
  writeFileSync(join(dir, "config.json"), JSON.stringify({ owners: ["lucaas27"], controlRepo: "a/b" }));
  applyPayload({ ...payload, controlRepo: null });
  expect(JSON.parse(readFileSync(join(dir, "config.json"), "utf8")).controlRepo).toBe("a/b");
  writeFileSync(join(dir, "config.json"), JSON.stringify({ owners: ["lucaas27"] }));
  applyPayload({ ...payload, controlRepo: null });
  expect(JSON.parse(readFileSync(join(dir, "config.json"), "utf8")).controlRepo).toBeUndefined();
});
