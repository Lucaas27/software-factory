import { describe, expect, test } from "bun:test";
import { answerPrompt, isQuestionOnly } from "../src/questions";

describe("isQuestionOnly", () => {
  test("plain questions and requests for explanation count as questions", () => {
    expect(isQuestionOnly("Why did the login check fail?")).toBe(true);
    expect(isQuestionOnly("what does the CSV export include")).toBe(true);
    expect(isQuestionOnly("Please explain this more simply, with a concrete example of what each choice means for the product, then ask again.")).toBe(true);
    expect(isQuestionOnly("Do we already have a test for empty lists?")).toBe(true);
  });

  test("decisions, choices and changes are not questions", () => {
    expect(isQuestionOnly("CSV please")).toBe(false);
    expect(isQuestionOnly("use JSON")).toBe(false);
    expect(isQuestionOnly("2")).toBe(false);
    expect(isQuestionOnly("Option 2: XLSX.")).toBe(false);
    expect(isQuestionOnly("You choose. Go with your recommendation.")).toBe(false);
    expect(isQuestionOnly("Sure, why not?")).toBe(false);
    expect(isQuestionOnly("What if we switch to XLSX?")).toBe(false);
    expect(isQuestionOnly("Do it.")).toBe(false);
  });

  test("a question with a change in it is not a question, and empty or long text is not either", () => {
    expect(isQuestionOnly("Why not add a retry? Also make it faster.")).toBe(false);
    expect(isQuestionOnly("Why is `parse()` slow?")).toBe(false);
    expect(isQuestionOnly("   ")).toBe(false);
    expect(isQuestionOnly(`why ${"is it slow ".repeat(60)}?`)).toBe(false);
    expect(isQuestionOnly("The export is missing the header row.")).toBe(false);
  });
});

describe("answerPrompt", () => {
  test("asks the waiting session to answer without changing the work or running a stage", () => {
    const text = answerPrompt("CSV or XLSX?", "What does XLSX cost us?");
    expect(text).toContain("CSV or XLSX?");
    expect(text).toContain("What does XLSX cost us?");
    expect(text).toContain("Do not edit files");
    expect(text).toContain("stage waiting");
  });
});
