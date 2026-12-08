import { SCREENSHOT_BRANCH } from "@factory/orchestrator/screenshots";
import { filePath } from "./files";

export type ShotFile = { owner: string; repo: string; path: string };

/**
 * The file behind a screenshot URL the orchestrator stored (github.com/o/r/blob/factory-screenshots/…).
 * Null for anything else, so the proxy never serves other branches or hosts.
 */
export function shotFile(url: string): ShotFile | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.hostname !== "github.com") return null;
  const parts = u.pathname.split("/").slice(1);
  const [owner, repo, blob, branch, ...rest] = parts;
  if (!owner || !repo || blob !== "blob" || branch !== SCREENSHOT_BRANCH || !rest.length) return null;
  let path: string[];
  try {
    path = rest.map((p) => decodeURIComponent(p));
  } catch {
    return null;
  }
  if (path.some((p) => !p || p === "." || p === ".." || p.includes("/"))) return null;
  return { owner, repo, path: path.join("/") };
}

/**
 * Where the panel shows a screenshot from. A private repo's github.com link only works with a GitHub
 * sign-in cookie, which browsers don't send for images on another site, so the panel serves it.
 */
export function shotSrc(url: string): string {
  // `sb:<path>`: kept in the panel's Supabase Storage bucket, served with a short-lived signed URL.
  if (url.startsWith("sb:")) return `/api/files?p=${encodeURIComponent(url)}`;
  return shotFile(url) ? `/api/screenshot?u=${encodeURIComponent(url)}` : url;
}

const TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };

/** Only images are served, whatever the file holds. */
export function shotType(path: string): string | null {
  return TYPES[path.split(".").pop()?.toLowerCase() ?? ""] ?? null;
}

/** Where a branch screenshot (issue-<n>/a<attempt>/<name>) sits in Storage: the same path a new upload gets. */
export function legacyPath(file: ShotFile): string | null {
  const m = /^issue-(\d+)\/a(\d+)\/([^/]+)$/.exec(file.path);
  return m ? filePath(`${file.owner}/${file.repo}#${m[1]}`, Number(m[2]), "screenshot", m[3]!) : null;
}
