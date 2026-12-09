import { expect, test } from "bun:test";
import { issueExcerpt, keyLabels } from "../lib/issue-text";

test("excerpt drops hidden comments, code and markdown marks", () => {
  const body = "<!-- hidden -->## Goal\n\nMake **jobs** show `details`.\n```\ncode block\n```\nDone.";
  expect(issueExcerpt(body)).toBe("Goal Make jobs show details. Done.");
});

test("excerpt is capped with an ellipsis and empty for no body", () => {
  expect(issueExcerpt(undefined)).toBe("");
  const long = issueExcerpt("word ".repeat(100), 20);
  expect(long.endsWith("…")).toBe(true);
  expect(long.length).toBe(20);
});

test("key labels hide factory control labels and tags", () => {
  expect(keyLabels(["factory", "factory:queued", "harness:codex", "model:x", "effort:high", "bug", "docs"])).toEqual(["bug", "docs"]);
});
