import { supabase, supabaseEnv } from "./store";

// Job files in a private Supabase Storage bucket: screenshots the agent took and gzipped run
// transcripts. Only the panel holds the secret key. A machine asks the panel for a signed upload
// URL with its machine key and sends the bytes straight to Storage; the owner's browser gets a
// signed download URL that lasts five minutes. Every file is deleted 30 days after upload, which
// keeps the bucket well inside the Free plan's 1 GB. Without Supabase none of this runs and the
// orchestrator keeps screenshots on the repo's screenshot branch and transcripts on its disk. With
// Storage, a failed screenshot upload is reported, never put on the branch; screenshots from before
// Storage were copied to the same job paths, and the old screenshot route serves those copies.

export const BUCKET = "factory-files";
const TABLE = "software_factory_files";
export const KEEP_DAYS = 30;
export const FILE_REF = "sb:";

export type FileKind = "screenshot" | "transcript";
export type StoredFile = { path: string; job: string; kind: FileKind; name: string; created_at: string };

const JOB = /^([\w.-]+)\/([\w.-]+)#(\d+)$/;
const NAME = /^[\w][\w.-]{0,120}$/;

/** Where a job's file lives in the bucket: owner/repo/number/a<attempt>/<kind>s/<name>. Null for anything unsafe. */
export function filePath(job: string, attempt: number, kind: FileKind, name: string): string | null {
  const m = JOB.exec(job);
  if (!m || !Number.isInteger(attempt) || attempt < 1 || !NAME.test(name) || name.includes("..")) return null;
  if (kind === "screenshot" && !/\.(png|jpe?g|gif|webp)$/i.test(name)) return null;
  if (kind === "transcript" && !/\.(jsonl|err|log)\.gz$/i.test(name)) return null;
  return `${m[1]}/${m[2]}/${m[3]}/a${attempt}/${kind}s/${name}`;
}

/** A stored path, checked the same way, from a `sb:` reference or a bare path. */
export function parseRef(ref: string): string | null {
  const path = ref.startsWith(FILE_REF) ? ref.slice(FILE_REF.length) : ref;
  const m = /^([\w.-]+)\/([\w.-]+)\/(\d+)\/a(\d+)\/(screenshot|transcript)s\/([^/]+)$/.exec(path);
  if (!m) return null;
  return filePath(`${m[1]}/${m[2]}#${m[3]}`, Number(m[4]), m[5] as FileKind, m[6]!) === path ? path : null;
}

const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");

async function storage(method: "POST" | "DELETE", route: string, body: unknown): Promise<unknown> {
  const env = supabaseEnv()!;
  const res = await fetch(`${env.url}/storage/v1/${route}`, {
    method,
    headers: { apikey: env.key, ...(env.key.startsWith("sb_") ? {} : { authorization: `Bearer ${env.key}` }), "content-type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Supabase Storage ${method} ${route.split("/")[1] ?? route} failed: ${res.status} ${(await res.text().catch(() => "")).slice(0, 200)}`);
  return res.json().catch(() => null);
}

export const usingFiles = () => supabaseEnv() !== null;

/** A one-time URL the machine PUTs the file's bytes to (valid two hours), and the reference to keep. */
export async function signUpload(job: string, attempt: number, kind: FileKind, name: string): Promise<{ upload: string; ref: string }> {
  const path = filePath(job, attempt, kind, name);
  if (!path) throw new Error("not a file the factory keeps");
  const body = (await storage("POST", `object/upload/sign/${BUCKET}/${encodePath(path)}`, {})) as { url?: string } | null;
  if (!body?.url) throw new Error("Supabase Storage gave no upload URL");
  await supabase("POST", "?on_conflict=path", { path, job, kind, name, created_at: new Date().toISOString() }, "resolution=merge-duplicates,return=minimal", TABLE);
  // Old files go now and then, so the bucket never holds more than the last 30 days.
  if (Math.random() < 0.05) await purgeOldFiles().catch((err) => console.error("file purge failed:", (err as Error).message));
  return { upload: `${supabaseEnv()!.url}/storage/v1${body.url}`, ref: `${FILE_REF}${path}` };
}

/** A download URL for the owner's browser, valid five minutes. */
export async function signDownload(path: string, seconds = 300): Promise<string> {
  const body = (await storage("POST", `object/sign/${BUCKET}/${encodePath(path)}`, { expiresIn: seconds })) as { signedURL?: string } | null;
  if (!body?.signedURL) throw new Error("Supabase Storage gave no download URL");
  return `${supabaseEnv()!.url}/storage/v1${body.signedURL}`;
}

/** The files kept for one job, oldest first. */
export async function filesOf(job: string, kind?: FileKind): Promise<StoredFile[]> {
  const rows = (await supabase("GET", `?job=eq.${encodeURIComponent(job)}${kind ? `&kind=eq.${kind}` : ""}&select=path,job,kind,name,created_at&order=path.asc`, undefined, undefined, TABLE)) as StoredFile[] | null;
  return rows ?? [];
}

/** Deletes files uploaded more than KEEP_DAYS ago, objects first, then their rows. */
export async function purgeOldFiles(now = Date.now()): Promise<number> {
  const before = new Date(now - KEEP_DAYS * 86_400_000).toISOString();
  const rows = (await supabase("GET", `?created_at=lt.${encodeURIComponent(before)}&select=path&limit=500`, undefined, undefined, TABLE)) as { path: string }[] | null;
  const paths = (rows ?? []).map((r) => r.path);
  if (!paths.length) return 0;
  await storage("DELETE", `object/${BUCKET}`, { prefixes: paths });
  await supabase("DELETE", `?path=in.${encodeURIComponent(`(${paths.map((p) => `"${p}"`).join(",")})`)}`, undefined, "return=minimal", TABLE);
  return paths.length;
}
