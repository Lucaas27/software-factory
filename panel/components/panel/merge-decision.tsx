import { ExternalLinkIcon } from "lucide-react";
import { approveMerge, explainMerge, requestChanges } from "@/app/actions";
import { SubmitButton } from "@/components/submit-button";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { decisionOf, VERDICT_TEXT, type Status, type Verdict } from "@factory/shared";
import { cn } from "@/lib/utils";

const TONE: Record<Verdict, { box: string; head: string }> = {
  safe: { box: "border-success/40 bg-success/10", head: "text-success" },
  test_first: { box: "border-warning/40 bg-warning/10", head: "text-warning" },
  needs_changes: { box: "border-destructive/40 bg-destructive/10", head: "text-destructive" },
};

/** The merge decision in plain words: verdict, what changed, what the owner must do, what was checked, the risk, and the buttons. */
export function MergeDecision({
  assessment,
  repo,
  number,
  pr,
  state,
}: {
  assessment: NonNullable<Status["assessment"]> | null;
  repo: string;
  number: number;
  pr?: number | null;
  /** Once the owner has acted, the buttons give way to a line saying so. */
  state: "open" | "approved" | "changes";
}) {
  const hidden = (
    <>
      <input type="hidden" name="repo" value={repo} />
      <input type="hidden" name="number" value={number} />
    </>
  );
  if (!assessment) return <p className="text-muted-foreground">No assessment from the agent. Open the PR to judge it.</p>;
  const d = decisionOf(assessment);
  const tone = TONE[d.verdict];
  return (
    <div className="flex flex-col gap-3 ps-4.5">
      <div className={cn("flex flex-col gap-1 rounded-lg border px-3 py-2.5", tone.box)}>
        <p className={cn("text-sm font-semibold", tone.head)}>{VERDICT_TEXT[d.verdict]}</p>
        <p>{d.why}</p>
      </div>
      <p>{d.changed}</p>
      {d.steps.length > 0 && (
        <div className="flex flex-col gap-1">
          <p className="text-xs font-semibold text-muted-foreground">What you need to do</p>
          <ol className="flex list-decimal flex-col gap-1 ps-5">
            {d.steps.map((s) => (
              <li key={s.do}>
                {s.do}
                <span className="block text-xs text-muted-foreground">You should see: {s.expect}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
      {(d.verified.length > 0 || d.unverified.length > 0) && (
        <div className="flex flex-col gap-1">
          <p className="text-xs font-semibold text-muted-foreground">{d.legacy ? "Requirements" : "What the factory checked"}</p>
          <ul className="flex flex-col gap-1">
            {d.verified.map((v) => (
              <li key={v} className="flex gap-2">
                <span className="text-success" aria-label="Checked">✓</span>
                {v}
              </li>
            ))}
            {d.unverified.map((v) => (
              <li key={v} className="flex gap-2">
                <span className="text-destructive" aria-label="Not checked">✗</span>
                {v}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="grid gap-2 text-xs sm:grid-cols-2">
        <p className="rounded-md border px-2.5 py-2"><b className="block text-muted-foreground">If you merge now</b>{d.risk.merge}</p>
        <p className="rounded-md border px-2.5 py-2"><b className="block text-muted-foreground">If you wait</b>{d.risk.hold}</p>
      </div>
      {state === "approved" ? (
        <p className="text-muted-foreground">Merge approved. The factory merges it in a moment.</p>
      ) : state === "changes" ? (
        <p className="text-muted-foreground">Sent back. The agent picks it up in a moment.</p>
      ) : (
        <form action={requestChanges} className="flex flex-col gap-2">
          {hidden}
          <Textarea name="note" required placeholder="What should change? Needed to send back. Optional for Merge or Explain." />
          <div className="flex flex-wrap items-center gap-2">
            <SubmitButton size="sm" formAction={approveMerge} formNoValidate>
              Merge
            </SubmitButton>
            <SubmitButton size="sm" variant="outline">
              Don&apos;t merge, send back
            </SubmitButton>
            <SubmitButton size="sm" variant="ghost" formAction={explainMerge} formNoValidate>
              Ask agent to explain
            </SubmitButton>
            {pr && (
              <Button render={<a href={`https://github.com/${repo}/pull/${pr}`} target="_blank" rel="noreferrer" />} variant="ghost" size="sm" className="ms-auto">
                PR #{pr}
                <ExternalLinkIcon />
              </Button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}
