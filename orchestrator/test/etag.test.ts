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
  }) as typeof fetch;
  const first = await githubRequest("tok", "GET", "/etag-test");
  const second = await githubRequest("tok", "GET", "/etag-test");
  const otherToken = await githubRequest("other", "GET", "/etag-test");
  expect(sent).toEqual([null, '"v1"', null]);
  expect(second.json).toEqual(first.json);
  expect(otherToken.json).toEqual({ n: 1 });
});
