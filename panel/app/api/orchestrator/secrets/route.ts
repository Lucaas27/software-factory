import { NextResponse, type NextRequest } from "next/server";
import { config } from "@/lib/config";
import { freshSettings } from "@/lib/github";
import { hashToken } from "@/lib/join";
import { secretsOf } from "@/lib/secrets";

// A joined orchestrator asks for the secrets of one repo when it is about to run that repo's agent.
// Only enabled repos answer, and nothing is logged: the response holds the values.

const noStore = { headers: { "cache-control": "no-store" } };

export async function GET(request: NextRequest) {
  const key = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  const repo = request.nextUrl.searchParams.get("repo") ?? "";
  const c = await config({ fresh: true });
  if (!key || !c.machines.some((m) => m.hash === hashToken(key))) return NextResponse.json({ error: "This orchestrator was removed. Join it again from Settings." }, { status: 401 });
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return NextResponse.json({ error: "expected ?repo=owner/name" }, { status: 400 });
  // A repo the owner switched off gets nothing, even if secrets were left behind.
  if ((await freshSettings()).repos[repo]?.enabled !== true) return NextResponse.json({ secrets: {} }, noStore);
  return NextResponse.json({ secrets: secretsOf(c, repo) }, noStore);
}
