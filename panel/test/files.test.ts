import { afterAll, beforeAll, expect, test } from "bun:test";
import { filePath, parseRef, purgeOldFiles, signDownload, signUpload } from "../lib/files";
import { shotSrc } from "../lib/screenshots";

const realFetch = globalThis.fetch;
const calls: { method: string; url: string; body: unknown }[] = [];
let rows: { path: string; created_at: string }[] = [];

beforeAll(() => {
  process.env.SUPABASE_URL = "https://x.supabase.co";
  process.env.SUPABASE_SECRET_KEY = "sb_secret_abc";
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const body = init.body ? JSON.parse(String(init.body)) : null;
    calls.push({ method: init.method!, url, body });
    expect((init.headers as Record<string, string>).apikey).toBe("sb_secret_abc");
    if (url.includes("/storage/v1/object/upload/sign/")) return Response.json({ url: `/object/upload/sign/factory-files/${url.split("/factory-files/")[1]}?token=t` });
    if (url.includes("/storage/v1/object/sign/")) return Response.json({ signedURL: `/object/sign/factory-files/${url.split("/factory-files/")[1]}?token=d` });
    if (url.includes("/storage/v1/object/factory-files")) return Response.json([]);
    if (init.method === "GET") return Response.json(rows.filter((r) => r.created_at < decodeURIComponent(/created_at=lt\.([^&]+)/.exec(url)![1]!)).map((r) => ({ path: r.path })));
    if (init.method === "POST") rows.push(body);
    if (init.method === "DELETE") rows = [];
    return new Response(null, { status: 201 });
  }) as unknown as typeof fetch;
});
afterAll(() => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SECRET_KEY;
  globalThis.fetch = realFetch;
});

test("only a job's screenshots and transcripts get a path, and references are checked the same way", () => {
  expect(filePath("me/app#12", 2, "screenshot", "abc-1-home.png")).toBe("me/app/12/a2/screenshots/abc-1-home.png");
  expect(filePath("me/app#12", 1, "transcript", "segment-1.jsonl.gz")).toBe("me/app/12/a1/transcripts/segment-1.jsonl.gz");
  for (const bad of [["me/app", 1, "screenshot", "a.png"], ["me/app#1", 0, "screenshot", "a.png"], ["me/app#1", 1, "screenshot", "../a.png"], ["me/app#1", 1, "screenshot", "a.svg"], ["me/app#1", 1, "transcript", "a.txt"]] as const) {
    expect(filePath(bad[0], bad[1], bad[2], bad[3])).toBeNull();
  }
  expect(parseRef("sb:me/app/12/a2/screenshots/abc-1-home.png")).toBe("me/app/12/a2/screenshots/abc-1-home.png");
  expect(parseRef("sb:me/app/12/a2/screenshots/../../x.png")).toBeNull();
  expect(parseRef("sb:other/bucket/thing")).toBeNull();
  expect(shotSrc("sb:me/app/12/a2/screenshots/abc-1-home.png")).toBe("/api/files?p=sb%3Ame%2Fapp%2F12%2Fa2%2Fscreenshots%2Fabc-1-home.png");
});

test("an upload is signed for the machine and recorded, and a download is signed for five minutes", async () => {
  const { upload, ref } = await signUpload("me/app#12", 1, "transcript", "segment-1.jsonl.gz");
  expect(upload).toBe("https://x.supabase.co/storage/v1/object/upload/sign/factory-files/me/app/12/a1/transcripts/segment-1.jsonl.gz?token=t");
  expect(ref).toBe("sb:me/app/12/a1/transcripts/segment-1.jsonl.gz");
  expect(rows.at(-1)).toMatchObject({ path: "me/app/12/a1/transcripts/segment-1.jsonl.gz", job: "me/app#12", kind: "transcript" });
  await expect(signUpload("me/app#12", 1, "screenshot", "x.exe")).rejects.toThrow(/not a file/);
  expect(await signDownload("me/app/12/a1/transcripts/segment-1.jsonl.gz")).toContain("/storage/v1/object/sign/factory-files/me/app/12/a1/transcripts/segment-1.jsonl.gz?token=d");
  expect(calls.at(-1)!.body).toEqual({ expiresIn: 300 });
});

test("files older than 30 days are deleted from the bucket, then their rows", async () => {
  const now = Date.parse("2026-12-08T00:00:00Z");
  rows = [{ path: "me/app/1/a1/screenshots/old.png", created_at: "2026-10-01T00:00:00.000Z" }, { path: "me/app/2/a1/screenshots/new.png", created_at: "2026-12-07T00:00:00.000Z" }];
  calls.length = 0;
  expect(await purgeOldFiles(now)).toBe(1);
  const removed = calls.find((c) => c.method === "DELETE" && c.url.includes("/storage/v1/object/factory-files"));
  expect(removed?.body).toEqual({ prefixes: ["me/app/1/a1/screenshots/old.png"] });
  expect(calls.at(-1)!.url).toContain("/rest/v1/software_factory_files?path=in.");
});
