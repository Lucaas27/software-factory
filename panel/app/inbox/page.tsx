import { ExternalLinkIcon } from "lucide-react";
import Link from "next/link";
import { answer, approveMerge, dismiss, retry } from "@/app/actions";
import { AutoRefresh } from "@/components/auto-refresh";
import { jobHref, StageDot } from "@/components/panel/board";
import { ago } from "@/components/panel/format";
import { PanelFooter, PanelHeader } from "@/components/panel/header";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { requireOwner } from "@/lib/auth";
import { settings as loadSettings } from "@/lib/github";
import { inbox, loadJobs, type InboxItem } from "@/lib/jobs";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

const KIND = {
  question: { label: "Question", tone: "text-warning" },
  review: { label: "Review", tone: "text-primary" },
  failure: { label: "Failed", tone: "text-destructive" },
} as const;

function Item({ item }: { item: InboxItem }) {
  const j = item.job;
  const hidden = (
    <>
      <input type="hidden" name="repo" value={j.repo} />
      <input type="hidden" name="number" value={j.number} />
    </>
  );
  return (
    <li className="flex flex-col gap-2.5 px-4 py-3.5 md:px-5">
      <div className="flex min-w-0 items-center gap-2.5">
        <StageDot stage={j.stage} />
        <span className={cn("shrink-0 text-xs font-semibold", KIND[item.kind].tone)}>{KIND[item.kind].label}</span>
        <Link href={jobHref(j)} prefetch={false} className="min-w-0 flex-1 truncate font-medium hover:underline">
          {j.title}
        </Link>
        <span className="hidden shrink-0 font-mono text-xs text-muted-foreground sm:inline">
          {j.repo}#{j.number}
        </span>
        <span className="shrink-0 text-xs text-faint tabular-nums">{ago(j.updatedAt)}</span>
      </div>
      {item.kind === "question" && (
        <form action={answer} className="flex flex-col gap-2 ps-4.5">
          {hidden}
          <p className="whitespace-pre-wrap rounded-lg border border-warning/40 bg-warning/10 px-3 py-2.5">{item.question}</p>
          <Textarea name="answer" required placeholder="Your answer. It's posted on the issue as you." />
          <div>
            <Button type="submit" size="sm">Answer</Button>
          </div>
        </form>
      )}
      {item.kind === "review" && (
        <div className="flex flex-wrap items-center gap-2 ps-4.5">
          <p className="min-w-0 flex-1 text-muted-foreground">{item.reason}</p>
          {j.status?.pr && (
            <Button render={<a href={`https://github.com/${j.repo}/pull/${j.status.pr}`} target="_blank" rel="noreferrer" />} variant="outline" size="sm">
              PR #{j.status.pr}
              <ExternalLinkIcon />
            </Button>
          )}
          <Button render={<Link href={jobHref(j)} prefetch={false} />} variant="outline" size="sm">
            Request changes
          </Button>
          <form action={approveMerge}>
            {hidden}
            <Button type="submit" size="sm">Approve and merge</Button>
          </form>
        </div>
      )}
      {item.kind === "failure" && (
        <form action={retry} className="flex flex-wrap items-center gap-2 ps-4.5">
          {hidden}
          <p className="min-w-0 flex-1 text-muted-foreground">{item.reason}</p>
          <Button type="submit" formAction={dismiss} variant="outline" size="sm">
            Dismiss
          </Button>
          <Button type="submit" size="sm">Retry</Button>
        </form>
      )}
    </li>
  );
}

export default async function Inbox() {
  await requireOwner();
  const [jobs, settings] = await Promise.all([loadJobs(), loadSettings()]);
  const items = inbox(jobs, Object.fromEntries(Object.entries(settings.repos).map(([k, v]) => [k, v.merge])));
  return (
    <>
      <AutoRefresh />
      <PanelHeader title="Inbox" />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {items.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-1 p-8 text-center">
            <p className="font-medium">Nothing needs you right now</p>
            <p className="text-muted-foreground">Questions from agents, PRs to review and failed jobs show up here.</p>
          </div>
        ) : (
          <ul className="divide-y">
            {items.map((item) => (
              <Item key={`${item.kind}:${item.job.key}`} item={item} />
            ))}
          </ul>
        )}
      </div>
      <PanelFooter summary={`${items.length} waiting on you`} />
    </>
  );
}
