import { call } from "./join";

// Job files the panel keeps in Supabase Storage: screenshots and gzipped run transcripts. The panel
// signs a one-time upload URL for this machine (it alone holds the Supabase key) and the bytes go
// straight to Storage. Any failure returns null, and callers keep the file the old way.

export type FileKind = "screenshot" | "transcript";

export interface JobFiles {
  /** Uploads one file and returns its `sb:` reference, or null when the panel can't keep it. */
  put(job: string, attempt: number, kind: FileKind, name: string, bytes: Uint8Array, contentType: string): Promise<string | null>;
  /** The job's page in the panel, where stored screenshots and transcripts show. */
  jobUrl(job: string): string;
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** Largest file sent; the bucket refuses bigger ones anyway. */
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

export function panelFiles(panel: string, machineKey: string, fetcher: Fetch = fetch): JobFiles {
  return {
    async put(job, attempt, kind, name, bytes, contentType) {
      if (bytes.byteLength > MAX_UPLOAD_BYTES) return null;
      try {
        const signed = (await call(`${panel}/api/orchestrator/files`, {
          method: "POST",
          headers: { authorization: `Bearer ${machineKey}`, "content-type": "application/json" },
          body: JSON.stringify({ job, attempt, kind, name }),
        })) as { upload?: unknown; ref?: unknown };
        if (typeof signed.upload !== "string" || typeof signed.ref !== "string") return null;
        const res = await fetcher(signed.upload, { method: "PUT", headers: { "content-type": contentType }, body: new Blob([bytes as BlobPart], { type: contentType }), signal: AbortSignal.timeout(60_000) });
        if (!res.ok) throw new Error(`upload answered ${res.status}`);
        return signed.ref;
      } catch (error) {
        console.error(JSON.stringify({ at: new Date().toISOString(), event: "file:upload-failed", job, kind, name, message: (error as Error).message }));
        return null;
      }
    },
    jobUrl(job) {
      const m = /^([^/]+)\/([^#]+)#(\d+)$/.exec(job);
      return m ? `${panel.replace(/\/$/, "")}/jobs/${m[1]}/${m[2]}/${m[3]}` : panel;
    },
  };
}
