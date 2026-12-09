import { describe, expect, test } from "bun:test";
import { isPrioritised, overridesOf, prioritiseLabels, retryLabels, stageOf, waitingForClaim, withStage, ACTION_LABELS } from "../src/labels";

describe("stage labels", () => {
  test("a factory issue with no stage waits for a claim", () => {
    expect(waitingForClaim(["factory"])).toBe(true);
    expect(waitingForClaim(["factory", "factory:triage"])).toBe(false);
    expect(waitingForClaim(["bug"])).toBe(false);
  });
  test("reads the one stage label", () => {
    expect(stageOf(["bug", "factory", "factory:triage"])).toBe("triage");
    expect(stageOf(["bug"])).toBeNull();
  });
  test("refuses two stage labels", () => {
    expect(() => stageOf(["factory:triage", "factory:pr"])).toThrow();
  });
  test("moving stage replaces only the stage label", () => {
    expect(withStage(["bug", "factory", "factory:triage", "factory:merge-approved"], "pr").sort()).toEqual(
      ["bug", "factory", "factory:merge-approved", "factory:pr"].sort(),
    );
  });
});

describe("retry", () => {
  test("a failed job goes back to queued: no stage, trigger on, dismissal cleared", () => {
    const after = retryLabels(["bug", "factory:failed", "factory:dismissed"]);
    expect(stageOf(after)).toBeNull();
    expect(waitingForClaim(after)).toBe(true);
    expect(after).toContain("factory:retry");
    expect(after).not.toContain("factory:dismissed");
    expect(after.filter((l) => l === "factory")).toHaveLength(1);
  });
  test("a stopped job is queued the same way", () => {
    expect(waitingForClaim(retryLabels(["factory:stopped"]))).toBe(true);
  });
  test("other stages are left alone", () => {
    expect(stageOf(retryLabels(["factory", "factory:implementing"]))).toBe("implementing");
  });
});

describe("overrides", () => {
  test("reads each kind", () => {
    expect(overridesOf(["harness:codex", "runs-on:box", "model:gpt-5.5", "merge:handover"])).toEqual({
      harness: "codex",
      executor: "box",
      model: "gpt-5.5",
      handover: true,
    });
  });
  test("two of a kind or an unknown value fall back to the default", () => {
    const o = overridesOf(["harness:codex", "harness:claude", "runs-on:mars"]);
    expect(o.harness).toBeUndefined();
    expect(o.executor).toBeUndefined();
  });
});

describe("priority", () => {
  test("prioritising adds the flag once and keeps the queue state", () => {
    const after = prioritiseLabels(["factory", "bug"]);
    expect(isPrioritised(after)).toBe(true);
    expect(waitingForClaim(after)).toBe(true);
    expect(prioritiseLabels(after).filter((l) => l === ACTION_LABELS.prioritise)).toHaveLength(1);
  });
  test("an unprioritised issue has no flag", () => {
    expect(isPrioritised(["factory"])).toBe(false);
  });
});
