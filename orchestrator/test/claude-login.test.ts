import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claudeLoginToken } from "../src/limits";

test("the machine's full Claude login supplies the usage token", () => {
  const dir = mkdtempSync(join(tmpdir(), "login-"));
  const file = join(dir, ".credentials.json");
  writeFileSync(file, JSON.stringify({ claudeAiOauth: { accessToken: "tok-123" } }));
  expect(claudeLoginToken(file)).toBe("tok-123");
});

test("no login file, or one without a token, gives no token", () => {
  const dir = mkdtempSync(join(tmpdir(), "login-"));
  expect(claudeLoginToken(join(dir, "missing.json"))).toBeNull();
  const file = join(dir, "empty.json");
  writeFileSync(file, "{}");
  expect(claudeLoginToken(file)).toBeNull();
});
