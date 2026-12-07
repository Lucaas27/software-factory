import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const path = join(mkdtempSync(join(tmpdir(), "panel-config-")), "panel.json");
process.env.FACTORY_PANEL_STORE = path;
const { config, updateConfig } = await import("../lib/config");

test("the first read creates a private store with a session key", async () => {
  const c = await config();
  expect(c.sessionSecret.length).toBeGreaterThan(30);
  expect(statSync(path).mode & 0o777).toBe(0o600);
});

test("updateConfig keeps changes made by mutating the draft", async () => {
  await updateConfig((c) => void (c.controlRepo = "Lucaas27/software-factory"));
  expect(JSON.parse(readFileSync(path, "utf8")).controlRepo).toBe("Lucaas27/software-factory");
  expect((await config()).controlRepo).toBe("Lucaas27/software-factory");
});
