import { currentSession } from "@/lib/auth";
import { parseRef, signDownload, usingFiles } from "@/lib/files";

export const dynamic = "force-dynamic";

/**
 * A job file from the Storage bucket, for the owner only. Screenshots redirect to a five-minute
 * signed URL; transcripts are unzipped here and shown as text.
 */
export async function GET(request: Request) {
  if (!(await currentSession())) return new Response("Sign in first.", { status: 401 });
  if (!usingFiles()) return new Response("The panel has no file storage.", { status: 404 });
  const path = parseRef(new URL(request.url).searchParams.get("p") ?? "");
  if (!path) return new Response("Not a job file.", { status: 400 });
  let url: string;
  try {
    url = await signDownload(path);
  } catch {
    return new Response("File not found. Files are kept for 30 days.", { status: 404 });
  }
  if (path.includes("/screenshots/")) return Response.redirect(url, 302);
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok || !res.body) return new Response("File not found. Files are kept for 30 days.", { status: 404 });
  return new Response(res.body.pipeThrough(new DecompressionStream("gzip")), {
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff" },
  });
}
