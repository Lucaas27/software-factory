import { currentSession } from "@/lib/auth";
import { parseRef, signDownload, usingFiles } from "@/lib/files";

export const dynamic = "force-dynamic";

/** A job screenshot from the Storage bucket, for the owner only. Redirects to a five-minute signed URL. */
export async function GET(request: Request) {
  if (!(await currentSession())) return new Response("Sign in first.", { status: 401 });
  if (!usingFiles()) return new Response("The panel has no file storage.", { status: 404 });
  const path = parseRef(new URL(request.url).searchParams.get("p") ?? "");
  if (!path) return new Response("Not a job file.", { status: 400 });
  try {
    return Response.redirect(await signDownload(path), 302);
  } catch {
    return new Response("File not found. Files are kept for 30 days.", { status: 404 });
  }
}
