import { expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { verifySignature } from "../src/webhook-signature";

test("accepts GitHub's signature and nothing else", () => {
  const sig = `sha256=${createHmac("sha256", "s3cret").update("{}").digest("hex")}`;
  expect(verifySignature("s3cret", "{}", sig)).toBe(true);
  expect(verifySignature("other", "{}", sig)).toBe(false);
  expect(verifySignature("s3cret", "{ }", sig)).toBe(false);
  expect(verifySignature("s3cret", "{}", null)).toBe(false);
});
