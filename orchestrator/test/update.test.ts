import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildId } from "@factory/shared";
import { currentBundle, installBuild, shouldUpdate, DEFER_MS } from "../src/update";

const enc = (s: string) => new TextEncoder().encode(s);

function installed(orchestrator = "old orchestrator", mcp = "old mcp") {
  const dir = mkdtempSync(join(tmpdir(), "factory-update-"));
  writeFileSync(join(dir, "orchestrator.js"), orchestrator);
  writeFileSync(join(dir, "mcp-server.js"), mcp);
  return dir;
}

const serving = (files: Record<string, string>) => async (url: string) => new Response(files[new URL(url).searchParams.get("file")!] ?? "", { status: 200 });

test("only a bundle installed from the panel can update itself", () => {
  const dir = installed();
  expect(currentBundle(join(dir, "orchestrator.js"))).toEqual({ dir, build: buildId(enc("old orchestrator"), enc("old mcp")) });
  expect(currentBundle("/app/orchestrator/src/cli.ts")).toBeNull();
  expect(currentBundle(join(mkdtempSync(join(tmpdir(), "x-")), "orchestrator.js"))).toBeNull();
});

test("installs the panel's build and refuses one that doesn't hash to it", async () => {
  const dir = installed();
  const bundle = currentBundle(join(dir, "orchestrator.js"))!;
  const want = buildId(enc("new orchestrator"), enc("new mcp"));
  expect(await installBuild("https://p", "k", bundle, "not-it", serving({ orchestrator: "new orchestrator", mcp: "new mcp" }))).toBe(false);
  expect(readFileSync(join(dir, "orchestrator.js"), "utf8")).toBe("old orchestrator");
  expect(await installBuild("https://p", "k", bundle, want, serving({ orchestrator: "new orchestrator", mcp: "new mcp" }))).toBe(true);
  expect(readFileSync(join(dir, "orchestrator.js"), "utf8")).toBe("new orchestrator");
  expect(currentBundle(join(dir, "orchestrator.js"))!.build).toBe(want);
});

test("updates when idle, or mid-job only when asked after this process started", () => {
  const bundle = { dir: "/x", build: "aaa" };
  const base = { bundle, panelBuild: "bbb", requestedAt: 0, startedAt: 1000, busy: false };
  expect(shouldUpdate(base)).toBe(true);
  expect(shouldUpdate({ ...base, panelBuild: "aaa" })).toBe(false);
  expect(shouldUpdate({ ...base, panelBuild: null })).toBe(false);
  expect(shouldUpdate({ ...base, bundle: null })).toBe(false);
  expect(shouldUpdate({ ...base, busy: true })).toBe(false);
  expect(shouldUpdate({ ...base, busy: true, requestedAt: 500 })).toBe(false);
  expect(shouldUpdate({ ...base, busy: true, requestedAt: 2000 })).toBe(true);
});

test("a newer build doesn't wait forever for running jobs, only for a tick or PM turn", () => {
  const base = { bundle: { dir: "/x", build: "aaa" }, panelBuild: "bbb", requestedAt: 0, startedAt: 1000, busy: false, jobsBusy: true };
  expect(shouldUpdate({ ...base, pendingMs: 60_000 })).toBe(false);
  expect(shouldUpdate({ ...base, pendingMs: DEFER_MS })).toBe(true);
  expect(shouldUpdate({ ...base, pendingMs: DEFER_MS, busy: true })).toBe(false);
  expect(shouldUpdate({ ...base, jobsBusy: false })).toBe(true);
});
