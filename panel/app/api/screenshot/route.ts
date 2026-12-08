import { installationToken } from "@factory/orchestrator/github/app";
import { SCREENSHOT_BRANCH } from "@factory/orchestrator/screenshots";
import { currentSession } from "@/lib/auth";
import { config } from "@/lib/config";
import { signDownload, usingFiles } from "@/lib/files";
import { legacyPath, shotFile, shotType } from "@/lib/screenshots";

export const dynamic = "force-dynamic";

/** A job's screenshot from before Storage: its copy in Storage, or else the repo's screenshot branch read with the App's token. Owner only. */
export async function GET(request: Request) {
  if (!(await currentSession())) return new Response("Sign in first.", { status: 401 });
  const file = shotFile(new URL(request.url).searchParams.get("u") ?? "");
  const type = file && shotType(file.path);
  if (!file || !type) return new Response("Not a screenshot.", { status: 400 });
  // Screenshots from before Storage were copied into it at the same job path; serve that copy.
  const stored = usingFiles() ? legacyPath(file) : null;
  if (stored) {
    try {
      return Response.redirect(await signDownload(stored), 302);
    } catch {
      // not copied: fall back to the branch, if it is still there
    }
  }
  const app = (await config()).app;
  if (!app?.installation_id) return new Response("The factory isn't set up yet.", { status: 409 });
  const path = file.path.split("/").map(encodeURIComponent).join("/");
  const res = await fetch(`https://api.github.com/repos/${encodeURIComponent(file.owner)}/${encodeURIComponent(file.repo)}/contents/${path}?ref=${SCREENSHOT_BRANCH}`, {
    headers: { authorization: `Bearer ${await installationToken(app)}`, accept: "application/vnd.github.raw", "x-github-api-version": "2022-11-28" },
    cache: "no-store",
  });
  if (!res.ok) return new Response("Screenshot not found.", { status: res.status === 404 ? 404 : 502 });
  // Paths carry the attempt and commit, so a file never changes once written.
  return new Response(res.body, {
    headers: { "content-type": type, "cache-control": "private, max-age=86400, immutable", "x-content-type-options": "nosniff" },
  });
}
