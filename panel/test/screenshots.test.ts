import { expect, test } from "bun:test";
import { shotFile, shotSrc, shotType } from "@/lib/screenshots";

const url = "https://github.com/Lucaas27/sidequest-app/blob/factory-screenshots/issue-73/a1/abc123def456-1-home%20page.png?raw=true";

test("screenshot links on the screenshot branch are served by the panel", () => {
  expect(shotFile(url)).toEqual({ owner: "Lucaas27", repo: "sidequest-app", path: "issue-73/a1/abc123def456-1-home page.png" });
  expect(shotSrc(url)).toBe(`/api/screenshot?u=${encodeURIComponent(url)}`);
});

test("anything else is left alone and never proxied", () => {
  for (const other of [
    "https://github.com/Lucaas27/sidequest-app/blob/main/secrets.png",
    "https://example.com/Lucaas27/r/blob/factory-screenshots/a.png",
    "http://github.com/Lucaas27/r/blob/factory-screenshots/a.png",
    "https://github.com/Lucaas27/r/blob/factory-screenshots/..%2F..%2Fx.png",
    "not a url",
  ]) {
    expect(shotFile(other)).toBeNull();
    expect(shotSrc(other)).toBe(other);
  }
});

test("only image types are served", () => {
  expect(shotType("a/b.PNG")).toBe("image/png");
  expect(shotType("a/b.svg")).toBeNull();
  expect(shotType("a/.env")).toBeNull();
});
