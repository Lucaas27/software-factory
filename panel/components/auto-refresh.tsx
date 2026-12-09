"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { listen, type RealtimeInfo } from "@factory/orchestrator/realtime";
import { trailingRefresh } from "@/lib/trailing";

/**
 * Re-renders the page from the panel's snapshot. The panel's webhook tells this page over Realtime
 * when GitHub changed something, so it updates within a second or two. Without Realtime, or while
 * the subscription is down, it polls every `seconds`. While Realtime is up, the poll is only a
 * backstop every `liveSeconds`, which also catches a message that was lost. Hidden tabs don't refresh.
 */
export function AutoRefresh({ seconds = 20, liveSeconds = 60, realtime }: { seconds?: number; liveSeconds?: number; realtime?: RealtimeInfo | null }) {
  const router = useRouter();
  // The page re-renders with a new object; subscribe again only when the values change.
  const { url, key, topic } = realtime ?? {};
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    const soon = trailingRefresh(refresh);
    let joined = false;
    let wasDown = false;
    const listener =
      url && key && topic
        ? listen(
            { url, key, topic },
            () => soon.poke(),
            {
              onState: (up) => {
                joined = up;
                // Anything sent while the subscription was down is picked up by one fresh read.
                if (up && wasDown) soon.poke();
                if (!up) wasDown = true;
              },
            },
          )
        : null;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      refresh();
      timer = setTimeout(tick, (joined ? liveSeconds : seconds) * 1000);
    };
    timer = setTimeout(tick, seconds * 1000);
    // Coming back to a tab shows what changed while it was in the background.
    const onVisible = () => {
      if (document.visibilityState === "visible") soon.poke();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      clearTimeout(timer);
      soon.close();
      listener?.close();
    };
  }, [router, seconds, liveSeconds, url, key, topic]);
  return null;
}
