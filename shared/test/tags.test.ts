import { describe, expect, test } from "bun:test";
import { tagLabelsOf, tagProblems, withTags } from "../src/labels";

describe("tag problems", () => {
  test("usable tags raise nothing", () => {
    expect(tagProblems(["harness:codex", "runs-on:box", "model:gpt-6.2-sol", "effort:high"], "claude")).toEqual([]);
    expect(tagProblems(["bug", "factory"], "claude")).toEqual([]);
  });

  test("an unknown harness, place or effort is named", () => {
    const problems = tagProblems(["harness:mars", "runs-on:moon", "effort:turbo"], "claude");
    expect(problems.some((p) => p.startsWith("harness:mars is not"))).toBe(true);
    expect(problems.some((p) => p.startsWith("runs-on:moon is not"))).toBe(true);
    expect(problems.some((p) => p.startsWith("effort:turbo is not"))).toBe(true);
  });

  test("a model must belong to the harness the job runs on", () => {
    expect(tagProblems(["model:claude-opus-5-5"], "claude")).toEqual([]);
    expect(tagProblems(["model:claude-opus-5-5"], "codex")[0]).toStartWith("model:claude-opus-5-5 is not a codex model");
    expect(tagProblems(["harness:codex", "model:claude-opus-5-5"], "claude")[0]).toStartWith("model:claude-opus-5-5 is not a codex model");
    expect(tagProblems(["model:gpt-9-imaginary"], "claude")[0]).toStartWith("model:gpt-9-imaginary is not a claude model");
  });

  test("an effort Codex lacks is named when the job runs on Codex", () => {
    expect(tagProblems(["harness:codex", "effort:max"], "claude")[0]).toStartWith("effort:max is not an effort codex accepts");
    expect(tagProblems(["effort:max"], "claude")).toEqual([]);
  });

  test("two labels of one kind are named", () => {
    expect(tagProblems(["harness:codex", "harness:claude"], "claude")).toEqual(["2 harness: labels disagree, so the default applies."]);
  });

  test("tagLabelsOf keeps only the tag labels", () => {
    expect(tagLabelsOf(["factory", "bug", "effort:low", "runs-on:box", "merge:handover"])).toEqual(["effort:low", "runs-on:box"]);
  });
});

describe("withTags", () => {
  test("replaces each kind and drops an empty one", () => {
    expect(withTags(["factory", "factory:queued", "effort:low", "runs-on:box"], { harness: "codex", executor: "", effort: "high" })).toEqual([
      "factory",
      "factory:queued",
      "harness:codex",
      "effort:high",
    ]);
  });
  test("leaves a job that has started alone", () => {
    const labels = ["factory", "factory:implementing", "effort:low"];
    expect(withTags(labels, { effort: "high" })).toEqual(labels);
  });
});
