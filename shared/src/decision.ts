import { z } from "zod";

// The merge decision as the owner reads it: a verdict, what changed, what they must do, what the
// factory already checked, and the risk either way. The agent fills it in `report_stage`; the panel
// and the issue comment render the same data. Old stored assessments have none: `decisionOf` builds
// one from their free text.

export const VERDICTS = ["safe", "test_first", "needs_changes"] as const;
export type Verdict = (typeof VERDICTS)[number];

export const VERDICT_TEXT: Record<Verdict, string> = {
  safe: "Safe to merge",
  test_first: "Merge after you test it",
  needs_changes: "Do not merge, needs changes",
};

export const decisionSchema = z.object({
  verdict: z.enum(VERDICTS),
  /** What the PR changes for the user, 1-3 plain sentences. */
  changed: z.string().min(1).max(350),
  /** Only what the owner must do, in order. Empty when nothing is needed. */
  steps: z.array(z.object({ do: z.string().min(1).max(200), expect: z.string().min(1).max(200) })).max(4).default([]),
  /** What the factory already checked, in plain words. */
  verified: z.array(z.string().min(1).max(140)).max(5).default([]),
  /** What it could not check. */
  unverified: z.array(z.string().min(1).max(140)).max(5).default([]),
  risk: z.object({ merge: z.string().min(1).max(220), hold: z.string().min(1).max(220) }),
  /** Why the verdict, one sentence. */
  why: z.string().min(1).max(250),
});
export type Decision = z.infer<typeof decisionSchema>;

export const decisionProblem = (d: Decision, recommendation: "merge" | "handover"): string | null => {
  if (d.verdict === "needs_changes" && recommendation === "merge") return "verdict needs_changes goes with recommendation handover";
  if (d.verdict === "safe" && recommendation === "handover") return "recommendation handover can't have verdict safe: use test_first or needs_changes";
  if (d.verdict === "test_first" && d.steps.length === 0) return "test_first needs at least one step for the owner";
  return null;
};

type Legacy = {
  recommendation: "merge" | "handover";
  confident: boolean;
  reason?: string | null;
  interpretation: string;
  acceptance?: { criterion: string; met: boolean; evidence?: string }[];
  decision?: Decision | null;
};

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** The stored decision, or one built from an older assessment's free text. `legacy` marks the fallback. */
export function decisionOf(a: Legacy): Decision & { legacy: boolean } {
  if (a.decision) return { ...a.decision, legacy: false };
  const acc = a.acceptance ?? [];
  const safe = a.recommendation === "merge" && a.confident;
  const verdict: Verdict = safe ? "safe" : a.recommendation === "merge" ? "test_first" : acc.some((c) => !c.met) ? "needs_changes" : "test_first";
  return {
    verdict,
    changed: clip(a.interpretation || "No summary from the agent.", 350),
    steps: [],
    verified: acc.filter((c) => c.met).slice(0, 5).map((c) => clip(c.criterion, 140)),
    unverified: acc.filter((c) => !c.met).slice(0, 5).map((c) => clip(c.criterion, 140)),
    risk: {
      merge: "Not stated by the agent. Open the PR to judge.",
      hold: "The change stays unmerged.",
    },
    why: clip(a.reason || (safe ? "The agent is confident." : "The agent isn't confident."), 250),
    legacy: true,
  };
}

/** The decision as markdown, for the issue comment. */
export function renderDecision(d: Decision): string {
  const list = (xs: string[], mark: string) => xs.map((x) => `- ${mark} ${x}`).join("\n");
  return [
    `**${VERDICT_TEXT[d.verdict]}.** ${d.why}`,
    d.changed,
    d.steps.length ? `**You need to:**\n${d.steps.map((s, i) => `${i + 1}. ${s.do} (expect: ${s.expect})`).join("\n")}` : "",
    d.verified.length ? `**Already checked:**\n${list(d.verified, "✓")}` : "",
    d.unverified.length ? `**Not checked:**\n${list(d.unverified, "✗")}` : "",
    `**If you merge now:** ${d.risk.merge}\n**If you wait:** ${d.risk.hold}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

// The browser check the agent ran on the UI it changed (Playwright CLI, screenshots attached to the
// job). A UI change without one is never merged automatically; `notChecked` says plainly what the
// owner is trusting without a look.
export const browserCheckSchema = z.object({
  checked: z.boolean(),
  /** The tool and version used, e.g. "playwright 1.x CLI". Empty when nothing was run. */
  tool: z.string().max(80).default(""),
  /** The pages or states that were looked at, in plain words. */
  pages: z.array(z.string().min(1).max(140)).max(10).default([]),
  /** When not checked: what was not looked at and why, in plain words. */
  notChecked: z.string().max(300).default(""),
});
export type BrowserCheck = z.infer<typeof browserCheckSchema>;
