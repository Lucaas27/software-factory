import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { config } from "@/lib/config";
import { signUpload, usingFiles } from "@/lib/files";
import { hashToken } from "@/lib/join";

// A joined orchestrator asks here for a signed URL to upload one job file (a screenshot or a gzipped
// transcript) straight to Supabase Storage. The machine never holds the Supabase key. 503 means the
// panel has no Storage, and the orchestrator keeps the file the old way.

const noStore = { headers: { "cache-control": "no-store" } };
const body = z.object({
  job: z.string().regex(/^[\w.-]+\/[\w.-]+#\d+$/),
  attempt: z.number().int().min(1),
  kind: z.enum(["screenshot", "transcript"]),
  name: z.string().min(1).max(121),
});

export async function POST(request: NextRequest) {
  const key = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  if (!key || !(await config()).machines.some((m) => m.hash === hashToken(key))) return NextResponse.json({ error: "This orchestrator was removed. Join it again from Settings." }, { status: 401 });
  if (!usingFiles()) return NextResponse.json({ error: "The panel has no file storage." }, { status: 503 });
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "expected { job, attempt, kind, name }" }, { status: 400 });
  const { job, attempt, kind, name } = parsed.data;
  try {
    return NextResponse.json(await signUpload(job, attempt, kind, name), noStore);
  } catch (error) {
    const message = (error as Error).message;
    return NextResponse.json({ error: message }, { status: message === "not a file the factory keeps" ? 400 : 503 });
  }
}
