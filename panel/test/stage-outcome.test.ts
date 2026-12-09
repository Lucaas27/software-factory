import { expect, test } from "bun:test";
import { stageOutcomes } from "../lib/stage-outcome";

type Entry = Parameters<typeof stageOutcomes>[0][number];
const e = (stage: string, summary = ""): Entry => ({ stage, at: "2026-12-09T10:00:00Z", summary }) as Entry;

test("a stage that moves on passed, and a verifying that sent the work back names the reason", () => {
  const out = stageOutcomes([
    e("triage"),
    e("implementing"),
    e("verifying"),
    e("implementing", "The login test fails"),
    e("verifying"),
    e("pr", "PR #12 opened"),
  ]);
  expect(out[0]).toEqual({ tone: "good", text: "Passed, moved to Implementing" });
  expect(out[2]).toEqual({ tone: "warn", text: "Sent back to implementing: The login test fails" });
  expect(out[4]).toEqual({ tone: "good", text: "Passed, moved to PR · CI" });
  expect(out[5]).toEqual({ tone: "info", text: "PR open, waiting on CI and the merge decision: PR #12 opened" });
});

test("a question, its answer, and a failure each say what happened", () => {
  const out = stageOutcomes([e("implementing"), e("waiting", "Which database?"), e("triage", "Answered"), e("implementing"), e("failed", "Box start failed")]);
  expect(out[0]).toEqual({ tone: "wait", text: "Asked you: Which database?" });
  expect(out[1]).toEqual({ tone: "info", text: "Answered, resumed" });
  expect(out[2]).toEqual({ tone: "good", text: "Passed, moved to Implementing" });
  expect(out[3]).toEqual({ tone: "bad", text: "Failed: Box start failed" });
  expect(out[4]).toEqual({ tone: "bad", text: "Failed: Box start failed" });
});

test("the current stage shows the usage-limit reset time while paused, and nothing once it has passed", () => {
  const now = Date.parse("2026-12-09T10:00:00Z");
  expect(stageOutcomes([e("implementing")], "2026-12-09T12:30:00.000Z", now)[0]).toEqual({
    tone: "wait",
    text: "Paused: the Claude usage limit, resumes at 12:30 UTC",
  });
  expect(stageOutcomes([e("implementing")], "2026-12-09T09:00:00.000Z", now)[0]).toEqual({ tone: "info", text: "In progress" });
});

test("queued, merged and stopped entries", () => {
  const out = stageOutcomes([e("queued"), e("pr", "PR #3"), e("done", "PR #3 merged")]);
  expect(out[0]).toEqual({ tone: "info", text: "Started, moved to PR · CI" });
  expect(out[1]).toEqual({ tone: "good", text: "PR #3 merged" });
  expect(out[2]).toEqual({ tone: "good", text: "PR #3 merged" });
  expect(stageOutcomes([e("stopped", "Issue closed")])[0]).toEqual({ tone: "neutral", text: "Stopped: Issue closed" });
});

test("a note that already starts with the outcome's word is not repeated", () => {
  expect(stageOutcomes([e("implementing"), e("paused", "Paused: a slot is needed")])[0]).toEqual({ tone: "wait", text: "Paused: a slot is needed" });
  expect(stageOutcomes([e("implementing"), e("failed", "Failed: out of disk")])[0]).toEqual({ tone: "bad", text: "Failed: out of disk" });
});

test("a passed stage shows what it did to pass, from the next entry's result", () => {
  const withResult = (stage: string, result: string) => ({ ...e(stage), result }) as Entry;
  const out = stageOutcomes([e("implementing"), withResult("verifying", "All 3 checks pass; the login fix has a test.")]);
  expect(out[0]).toEqual({ tone: "good", text: "Passed, moved to Verifying", detail: "All 3 checks pass; the login fix has a test." });
  expect(stageOutcomes([e("implementing"), e("verifying")])[0]).toEqual({ tone: "good", text: "Passed, moved to Verifying" });
});
