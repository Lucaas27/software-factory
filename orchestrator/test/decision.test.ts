import { expect, test } from "bun:test";
import { decisionOf, parseStatus, renderDecision, statusSchema } from "@factory/shared";
import { reportSchema } from "../src/mcp/report";

const decision = {
  verdict: "test_first",
  changed: "Adds a script that builds the app and installs it on your phone.",
  steps: [{ do: "Run the release script on your Mac once", expect: "The app appears on your phone" }],
  verified: ["Script passes its dry run"],
  unverified: ["A real Xcode build on a Mac"],
  risk: { merge: "A broken script only affects your own install.", hold: "No way to install on your phone yet." },
  why: "Only you can run the Mac build.",
};
const pr = (over: Record<string, unknown> = {}, rec = "handover") => ({
  stage: "pr",
  summary: "Opened",
  prUrl: "https://github.com/o/r/pull/1",
  assessment: { recommendation: rec, confident: false, interpretation: "x", browser: { checked: false, tool: "", pages: [], notChecked: "no UI in this change" }, decision: { ...decision, ...over } },
});

test("a pr report needs a structured decision", () => {
  expect(reportSchema.safeParse(pr()).success).toBe(true);
  const missing = pr() as { assessment: Record<string, unknown> };
  delete missing.assessment.decision;
  expect(reportSchema.safeParse(missing).success).toBe(false);
});

test("the verdict must agree with the recommendation and the steps", () => {
  expect(reportSchema.safeParse(pr({ verdict: "needs_changes" }, "merge")).success).toBe(false);
  expect(reportSchema.safeParse(pr({ verdict: "safe" }, "handover")).success).toBe(false);
  expect(reportSchema.safeParse(pr({ verdict: "test_first", steps: [] }, "merge")).success).toBe(false);
  expect(reportSchema.safeParse(pr({ verdict: "safe", steps: [] }, "merge")).success).toBe(true);
});

test("fields are short", () => {
  expect(reportSchema.safeParse(pr({ changed: "x".repeat(400) })).success).toBe(false);
  expect(reportSchema.safeParse(pr({ verified: Array(6).fill("ok") })).success).toBe(false);
});

test("an assessment stored without a decision still reads, through a fallback", () => {
  const base = { version: 1, attempt: 1, branch: "b", harness: "claude", model: "m", executor: "local", orchestrator: "mac", pr: 7, updatedAt: "t" };
  const old = statusSchema.parse({
    ...base,
    assessment: { recommendation: "handover", confident: false, reason: "Xcode can't run here", interpretation: "Release script", acceptance: [{ criterion: "dry run works", met: false }, { criterion: "no auto run", met: true }] },
  }) as { assessment: Parameters<typeof decisionOf>[0] };
  expect(old.assessment).toBeDefined();
  const d = decisionOf(old.assessment);
  expect(d.legacy).toBe(true);
  expect(d.verdict).toBe("needs_changes");
  expect(d.why).toBe("Xcode can't run here");
  expect(d.unverified).toEqual(["dry run works"]);
  expect(decisionOf({ ...old.assessment, decision: decision as never }).legacy).toBe(false);
});

test("the issue comment text leads with the verdict", () => {
  const text = renderDecision(decision as never);
  expect(text.startsWith("**Merge after you test it.**")).toBe(true);
  expect(text).toContain("1. Run the release script on your Mac once (expect: The app appears on your phone)");
  expect(text).toContain("✗ A real Xcode build on a Mac");
  expect(text).toContain("**If you wait:**");
  void parseStatus;
});
