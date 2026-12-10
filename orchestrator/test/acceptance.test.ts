import { expect, test } from "bun:test";
import { reworks } from "@factory/shared";
import { reportSchema } from "../src/mcp/report";

const decision = { verdict: "safe", changed: "Adds CSV export.", risk: { merge: "Low.", hold: "No export yet." }, why: "Tested." };

const pr = (met: boolean, recommendation: "merge" | "handover") => ({
  stage: "pr",
  summary: "Opened",
  prUrl: "https://github.com/o/r/pull/1",
  assessment: { recommendation, confident: true, interpretation: "x", browser: { checked: false, tool: "", pages: [], notChecked: "no UI in this change" }, decision: recommendation === "merge" ? decision : { ...decision, verdict: "needs_changes" }, acceptance: [{ criterion: "exports CSV", met, evidence: "test export.csv" }] },
});

test("the agent can't recommend merging with an unmet acceptance criterion", () => {
  expect(reportSchema.safeParse(pr(true, "merge")).success).toBe(true);
  expect(reportSchema.safeParse(pr(false, "handover")).success).toBe(true);
  const refused = reportSchema.safeParse(pr(false, "merge"));
  expect(refused.success).toBe(false);
  expect(refused.error?.issues[0]?.message).toContain("report implementing");
});

test("rounds back from verifying to implementing are counted", () => {
  const t = (...stages: string[]) => ({ timeline: stages.map((stage) => ({ stage, at: "", summary: "" })) }) as Parameters<typeof reworks>[0];
  expect(reworks(t("triage", "implementing", "verifying", "pr"))).toBe(0);
  expect(reworks(t("implementing", "verifying", "implementing", "verifying", "implementing", "verifying"))).toBe(2);
});

test("the send-back count starts at zero in each attempt", () => {
  const entry = (stage: string, summary = "") => ({ stage, at: "", summary });
  const failedAttempt = [entry("queued", "Attempt 1"), entry("implementing"), entry("verifying"), entry("implementing"), entry("verifying"), entry("implementing"), entry("verifying"), entry("implementing"), entry("verifying")];
  const nextAttempt = [...failedAttempt, entry("queued", "Attempt 2"), entry("implementing"), entry("verifying"), entry("implementing")];
  expect(reworks({ timeline: failedAttempt } as Parameters<typeof reworks>[0])).toBe(3);
  expect(reworks({ timeline: nextAttempt } as Parameters<typeof reworks>[0])).toBe(1);
});

test("Retry anyway restarts the send-back count for the next attempt only", () => {
  const entry = (stage: string, summary = "") => ({ stage, at: "", summary });
  const reset = entry("queued", "Send-back count reset by the owner (Retry anyway) · Attempt 8");
  const old = [entry("implementing"), entry("verifying"), entry("implementing"), entry("verifying"), entry("implementing"), entry("verifying"), entry("implementing"), entry("verifying")];
  const status = { timeline: [...old, reset, entry("implementing"), entry("verifying")] } as Parameters<typeof reworks>[0];
  expect(reworks(status)).toBe(0);
  const again = { timeline: [...status.timeline, entry("implementing"), entry("verifying"), entry("implementing")] } as Parameters<typeof reworks>[0];
  expect(reworks(again)).toBe(2);
});

test("a browser check needs screenshots, and skipping one needs the reason", () => {
  const base = pr(true, "merge").assessment;
  const checked = { ...pr(true, "merge"), assessment: { ...base, browser: { checked: true, tool: "playwright", pages: ["/"], notChecked: "" } } };
  expect(reportSchema.safeParse(checked).success).toBe(false);
  expect(reportSchema.safeParse({ ...checked, assessment: { ...checked.assessment, screenshots: [{ file: "a.png", caption: "home" }] } }).success).toBe(true);
  const silent = { ...pr(true, "merge"), assessment: { ...base, browser: { checked: false, tool: "", pages: [], notChecked: "" } } };
  expect(reportSchema.safeParse(silent).success).toBe(false);
});
