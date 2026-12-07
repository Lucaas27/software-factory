import { afterEach, expect, test } from "bun:test";
import { githubRequest } from "../src/github/app";

const realFetch = globalThis.fetch;
afterEach(() => void (globalThis.fetch = realFetch));

test("a repeated GET sends the ETag and reuses the cached answer on 304", async () => {
  const sent: (string | null)[] = [];
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const inm = new Headers(init.headers).get("if-none-match");
    sent.push(inm);
    return inm === '"v1"' ? new Response(null, { status: 304 }) : new Response(JSON.stringify({ n: 1 }), { status: 200, headers: { etag: '"v1"' } });
  }) as unknown as typeof fetch;
  const first = await githubRequest("tok", "GET", "/etag-test");
  const second = await githubRequest("tok", "GET", "/etag-test");
  const otherToken = await githubRequest("other", "GET", "/etag-test");
  expect(sent).toEqual([null, '"v1"', null]);
  expect(second.json).toEqual(first.json);
  expect(otherToken.json).toEqual({ n: 1 });
});

test("after a rate-limit answer, calls stop until the reset without reaching GitHub", async () => {
  let calls = 0;
  const reset = Math.floor(Date.now() / 1000) + 600;
  globalThis.fetch = (async () => {
    calls++;
    return new Response('{"message":"API rate limit exceeded"}', { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(reset) } });
  }) as unknown as typeof fetch;
  const first = await githubRequest("limited", "GET", "/a").catch((e) => e);
  const second = await githubRequest("limited", "GET", "/b").catch((e) => e);
  expect(first.status).toBe(429);
  expect(first.retryAt.getTime()).toBe(reset * 1000);
  expect(second.status).toBe(429);
  expect(calls).toBe(1);
});

test("a 403 that isn't a rate limit is not treated as one", async () => {
  globalThis.fetch = (async () => new Response('{"message":"Resource not accessible by integration"}', { status: 403 })) as unknown as typeof fetch;
  const error = await githubRequest("forbidden", "GET", "/x").catch((e) => e);
  expect(error.status).toBe(403);
  expect(error.retryAt).toBeUndefined();
});
