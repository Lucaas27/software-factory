import type { HarnessLimits, Heartbeat } from "@factory/orchestrator/control";

export type PlanView = { limits: HarnessLimits; machine: string };
/** Why a plan has no reading, from the machines that tried. */
export type PlanNotes = { claude: string | null };

/** Each plan's newest reading across machines: the plans are per account, so the freshest wins. */
export function latestLimits(beats: readonly Heartbeat[]): { claude: PlanView | null; codex: PlanView | null } {
  const pick = (key: "claude" | "codex"): PlanView | null => {
    let best: PlanView | null = null;
    for (const b of beats) {
      const l = b.limits?.[key];
      if (l && (!best || l.at > best.limits.at)) best = { limits: l, machine: b.name };
    }
    return best;
  };
  return { claude: pick("claude"), codex: pick("codex") };
}

/** How full a window is, in words, for the meter's label: never colour alone. */
export function level(usedPct: number): "ok" | "high" | "full" {
  return usedPct >= 100 ? "full" : usedPct >= 80 ? "high" : "ok";
}

/** The newest machine's explanation for a missing Claude reading, e.g. that its usage endpoint is rate limiting it. */
export function planNotes(beats: readonly Heartbeat[]): PlanNotes {
  const withNote = [...beats].filter((b) => b.limits?.claudeNote).sort((a, b) => b.at.localeCompare(a.at))[0];
  return { claude: withNote?.limits?.claudeNote ?? null };
}
