import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextResponse, type NextRequest } from "next/server";
import { config } from "@/lib/config";
import { hashToken } from "@/lib/join";

// The orchestrator and its MCP server as single files, built with the panel. Served only to a
// holder of a join token that hasn't expired, so the factory's code stays private.

const FILES = { orchestrator: "orchestrator.js", mcp: "mcp-server.js" } as const;

export async function GET(request: NextRequest) {
  const token = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  const file = request.nextUrl.searchParams.get("file") as keyof typeof FILES | null;
  if (!file || !(file in FILES)) return NextResponse.json({ error: "unknown file" }, { status: 404 });
  const ok = (await config({ fresh: true })).joins.some((j) => j.hash === hashToken(token) && j.expiresAt > Date.now());
  if (!ok) return NextResponse.json({ error: "join token expired" }, { status: 403 });
  const body = readFileSync(join(process.cwd(), ".factory", FILES[file]));
  return new NextResponse(body, { headers: { "content-type": "text/javascript", "cache-control": "no-store" } });
}
