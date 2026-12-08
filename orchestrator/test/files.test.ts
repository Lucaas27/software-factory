import { expect, test } from "bun:test";
import { panelFiles } from "../src/files";

test("a file is signed by the panel with the machine key, then sent straight to Storage", async () => {
  const prev = globalThis.fetch;
  const seen: { url: string; method: string; auth?: string }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    seen.push({ url, method: init.method!, auth: (init.headers as Record<string, string>).authorization });
    return Response.json({ upload: "https://x.supabase.co/storage/v1/object/upload/sign/factory-files/p?token=t", ref: "sb:p" });
  }) as unknown as typeof fetch;
  const puts: { url: string; type: string | null }[] = [];
  const files = panelFiles("https://panel.test", "mk", async (url, init) => {
    puts.push({ url, type: (init.headers as Record<string, string>)["content-type"] ?? null });
    return new Response(null, { status: 200 });
  });
  expect(await files.put("me/app#3", 1, "screenshot", "a.png", new Uint8Array([1, 2]), "image/png")).toBe("sb:p");
  globalThis.fetch = prev;
  expect(seen[0]).toEqual({ url: "https://panel.test/api/orchestrator/files", method: "POST", auth: "Bearer mk" });
  expect(puts).toEqual([{ url: "https://x.supabase.co/storage/v1/object/upload/sign/factory-files/p?token=t", type: "image/png" }]);
  expect(files.jobUrl("me/app#3")).toBe("https://panel.test/jobs/me/app/3");
});

test("no Storage on the panel, a failed upload or a huge file all mean null, so the caller keeps the old way", async () => {
  const prev = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({ error: "The panel has no file storage." }, { status: 503 })) as unknown as typeof fetch;
  const files = panelFiles("https://panel.test", "mk", async () => new Response(null, { status: 500 }));
  expect(await files.put("me/app#3", 1, "transcript", "s.jsonl.gz", new Uint8Array([1]), "application/gzip")).toBeNull();
  globalThis.fetch = (async () => Response.json({ upload: "https://x/u", ref: "sb:p" })) as unknown as typeof fetch;
  expect(await files.put("me/app#3", 1, "transcript", "s.jsonl.gz", new Uint8Array([1]), "application/gzip")).toBeNull();
  expect(await files.put("me/app#3", 1, "transcript", "s.jsonl.gz", new Uint8Array(21 * 1024 * 1024), "application/gzip")).toBeNull();
  globalThis.fetch = prev;
});
