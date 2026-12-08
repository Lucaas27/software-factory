import { expect, test } from "bun:test";
import { askProblem, askSchema, choiceAnswer, renderAsk } from "../src/ask";

const ask = askSchema.parse({
  summary: "Which way should we find the nearest destination?",
  options: [
    { label: "Nearest centre point", consequence: "Works now, but a point near a border may get the wrong destination." },
    { label: "Wait for boundary data", consequence: "Exact, but the feature is blocked until you supply data." },
  ],
  recommended: 1,
  reason: "It ships today and is easy to change later.",
  fallback: "use the nearest centre point",
});

test("an ask renders as readable text with numbered options and the recommendation", () => {
  const text = renderAsk(ask);
  expect(text).toContain("1. **Nearest centre point** (recommended):");
  expect(text).toContain("2. **Wait for boundary data**:");
  expect(text).toContain("My recommendation is option 1");
  expect(text).toContain('"you choose"');
});

test("an ask needs two or three options and a recommendation that points at one", () => {
  expect(askSchema.safeParse({ ...ask, options: [ask.options[0]] }).success).toBe(false);
  expect(askProblem({ ...ask, recommended: 3 })).not.toBeNull();
  expect(askProblem(ask)).toBeNull();
});

test("button presses become answers the agent can act on", () => {
  expect(choiceAnswer(ask, { pick: 2 })).toBe("Option 2: Wait for boundary data.");
  expect(choiceAnswer(ask, "choose")).toContain("option 1, Nearest centre point");
  expect(choiceAnswer(ask, "explain")).toContain("explain this more simply");
  expect(choiceAnswer(ask, { pick: 1 }, " also log it ")).toBe("Option 1: Nearest centre point.\n\nalso log it");
});
