import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requireOwner } from "@/lib/auth";
import { activity } from "@/lib/runtime-control";

// The job page's live view polls this for what the agent is doing.

const query = z.object({ job: z.string().regex(/^[\w.-]+\/[\w.-]+#\d+$/), attempt: z.coerce.number().int().min(1) });

export async function GET(request: NextRequest) {
  await requireOwner();
  const q = query.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!q.success) return NextResponse.json({ error: "expected job and attempt" }, { status: 400 });
  return NextResponse.json({ lines: await activity(q.data.job, q.data.attempt) }, { headers: { "cache-control": "no-store" } });
}
