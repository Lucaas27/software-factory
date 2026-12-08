import { afterEach, expect, test } from "bun:test";
import { configSchema } from "../lib/config";
import { dropSecret, putSecret, seal, secretNames, secretsOf, open } from "../lib/secrets";

const fresh = () => configSchema.parse({ sessionSecret: "session-key-for-tests" });
afterEach(() => {
  delete process.env.FACTORY_SECRETS_KEY;
});

test("secrets are sealed in the store and come back whole", () => {
  const c = fresh();
  putSecret(c, "Lucaas27/sidequest-app", "VIATOR_API_KEY", "viator-secret-123");
  const stored = JSON.stringify(c);
  expect(stored).not.toContain("viator-secret-123");
  expect(secretNames(c, "Lucaas27/sidequest-app")).toEqual(["VIATOR_API_KEY"]);
  expect(secretsOf(c, "Lucaas27/sidequest-app")).toEqual({ VIATOR_API_KEY: "viator-secret-123" });
});

test("a repo only ever gets its own secrets", () => {
  const c = fresh();
  putSecret(c, "Lucaas27/a", "KEY_A", "value-of-a");
  putSecret(c, "Lucaas27/b", "KEY_B", "value-of-b");
  expect(secretsOf(c, "Lucaas27/a")).toEqual({ KEY_A: "value-of-a" });
  expect(secretsOf(c, "Lucaas27/b")).toEqual({ KEY_B: "value-of-b" });
  expect(secretsOf(c, "Lucaas27/other")).toEqual({});
});

test("each seal differs, and a different key can't open it", () => {
  const c = fresh();
  expect(seal(c, "same")).not.toBe(seal(c, "same"));
  const sealed = seal(c, "same");
  expect(open(c, sealed)).toBe("same");
  expect(() => open({ sessionSecret: "another" }, sealed)).toThrow();
  // Change the first character of the ciphertext, which always alters decoded bytes (the last one may only hold padding bits).
  const parts = sealed.split(".");
  parts[3] = (parts[3]![0] === "A" ? "B" : "A") + parts[3]!.slice(1);
  const tampered = parts.join(".");
  expect(() => open(c, tampered)).toThrow();
});

test("FACTORY_SECRETS_KEY, when set, is the key instead of the store's own", () => {
  const c = fresh();
  process.env.FACTORY_SECRETS_KEY = "kept-outside-the-store";
  const sealed = seal(c, "v");
  expect(open(c, sealed)).toBe("v");
  delete process.env.FACTORY_SECRETS_KEY;
  expect(() => open(c, sealed)).toThrow();
});

test("a secret that no longer opens is skipped rather than breaking the others", () => {
  const c = fresh();
  putSecret(c, "Lucaas27/a", "GOOD_KEY", "good-value");
  c.repoSecrets["Lucaas27/a"]!.BROKEN = "v1.x.y.z";
  expect(secretsOf(c, "Lucaas27/a")).toEqual({ GOOD_KEY: "good-value" });
});

test("bad or reserved names and empty values are refused; removing the last secret drops the repo", () => {
  const c = fresh();
  expect(() => putSecret(c, "Lucaas27/a", "lower", "v")).toThrow("valid");
  expect(() => putSecret(c, "Lucaas27/a", "GITHUB_TOKEN", "v")).toThrow("reserved");
  expect(() => putSecret(c, "Lucaas27/a", "CLAUDE_CODE_OAUTH_TOKEN", "v")).toThrow("reserved");
  expect(() => putSecret(c, "Lucaas27/a", "OK_KEY", "")).toThrow("needs a value");
  putSecret(c, "Lucaas27/a", "OK_KEY", "value");
  dropSecret(c, "Lucaas27/a", "OK_KEY");
  expect(c.repoSecrets).toEqual({});
});
