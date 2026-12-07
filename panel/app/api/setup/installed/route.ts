import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { appJwt, githubRequest } from "@factory/orchestrator/github/app";
import { config, updateConfig } from "@/lib/config";

export async function GET(request: NextRequest) {
  const id = Number(request.nextUrl.searchParams.get("installation_id"));
  const app = (await config()).app;
  if (!app) return NextResponse.redirect(new URL("/setup", request.url));
  if (!Number.isInteger(id) || id <= 0) return new NextResponse("missing installation_id", { status: 400 });
  const { json } = await githubRequest(appJwt(app), "GET", `/app/installations/${id}`);
  const installation = z.object({ app_id: z.number() }).parse(json);
  if (installation.app_id !== app.id) return new NextResponse("That installation belongs to another app.", { status: 400 });
  await updateConfig((c) => void (c.app = { ...c.app!, installation_id: id }));
  return NextResponse.redirect(new URL("/login?next=/setup", request.url));
}
