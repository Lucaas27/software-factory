import { currentSession, requireSameOrigin } from "@/lib/auth";
import { broadcast, WAKE } from "@/lib/realtime";
import { requestUsageRefresh } from "@/lib/wake";

export const dynamic = "force-dynamic";
export const maxDuration = 15;

/**
 * Spend › Refresh now: every machine reads both plans' usage again, over Realtime and, as a fallback,
 * on its next ask. A route rather than a server action, so a slow answer can't hold up the page's
 * own refreshes (Next runs server actions and refreshes one after another).
 */
export async function POST() {
  if (!(await currentSession())) return new Response("Sign in first.", { status: 401 });
  try {
    await requireSameOrigin();
  } catch {
    return new Response("cross-site request refused", { status: 403 });
  }
  await requestUsageRefresh();
  await broadcast(WAKE, "refresh-limits", {});
  return new Response(null, { status: 204 });
}
