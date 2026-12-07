import { NextResponse } from "next/server";
import { githubRequest, installationToken } from "@factory/orchestrator/github/app";
import { requireOwner } from "@/lib/auth";
import { config } from "@/lib/config";

export const dynamic = "force-dynamic";

/** The App installation's REST quota. GET /rate_limit itself doesn't count against it. */
export async function GET() {
  await requireOwner();
  const app = (await config()).app;
  if (!app?.installation_id) return NextResponse.json({ error: "not set up" }, { status: 409 });
  const { json } = await githubRequest(await installationToken(app), "GET", "/rate_limit");
  const core = (json as { resources: { core: { limit: number; remaining: number; reset: number } } }).resources.core;
  return NextResponse.json({ limit: core.limit, remaining: core.remaining, resetAt: new Date(core.reset * 1000).toISOString() });
}
