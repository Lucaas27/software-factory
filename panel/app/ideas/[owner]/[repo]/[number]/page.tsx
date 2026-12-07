import { ArrowLeftIcon, ExternalLinkIcon } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { buildBacklog, closeIdea, createIdeaBacklog, replyToIdea } from "@/app/actions";
import { AutoRefresh } from "@/components/auto-refresh";
import { IDEA_STATE } from "@/components/panel/idea-state";
import { PanelFooter, PanelHeader } from "@/components/panel/header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { requireOwner } from "@/lib/auth";
import { loadIdea } from "@/lib/ideas";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function IdeaPage({ params }: { params: Promise<{ owner: string; repo: string; number: string }> }) {
  await requireOwner();
  const p = await params;
  const idea = await loadIdea({ owner: p.owner, repo: p.repo }, Number(p.number));
  if (!idea) notFound();
  const hidden = (
    <>
      <input type="hidden" name="repo" value={idea.repo} />
      <input type="hidden" name="number" value={idea.number} />
    </>
  );
  const toBuild = idea.created.filter((c) => c.open && !c.building);
  return (
    <>
      <AutoRefresh seconds={idea.state === "thinking" ? 5 : 20} />
      <PanelHeader title="Idea" />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4 md:p-6">
          <div className="flex items-start gap-3">
            <Link href="/ideas" aria-label="All ideas" className="mt-1 text-muted-foreground hover:text-foreground">
              <ArrowLeftIcon className="size-4" />
            </Link>
            <div className="min-w-0 flex-1">
              <h1 className="text-lg font-semibold">{idea.title}</h1>
              <p className="text-xs text-muted-foreground">
                <a href={idea.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline">
                  {idea.repo}#{idea.number} <ExternalLinkIcon className="size-3" />
                </a>
              </p>
            </div>
            <Badge variant={IDEA_STATE[idea.state].variant} size="sm">
              {IDEA_STATE[idea.state].label}
            </Badge>
          </div>

          <ol className="flex flex-col gap-3">
            {idea.messages
              .filter((m, i) => i > 0 || m.body.trim())
              .map((m, i) => (
                <li key={i} className={cn("flex", m.from === "owner" ? "justify-end" : "justify-start")}>
                  <div className={cn("max-w-[85%] rounded-2xl border px-3.5 py-2.5", m.from === "owner" ? "bg-primary/8" : "bg-muted/40")}>
                    <div className="mb-1 text-xs font-medium text-muted-foreground">{m.from === "pm" ? "Product manager" : m.author}</div>
                    <div className="whitespace-pre-wrap text-sm">{m.body}</div>
                  </div>
                </li>
              ))}
            {idea.state === "thinking" && (
              <li className="flex justify-start">
                <div className="rounded-2xl border bg-muted/40 px-3.5 py-2.5 text-sm text-muted-foreground">
                  <span className="me-2 inline-block size-1.5 animate-pulse rounded-full bg-info" />
                  Reading the code and thinking…
                </div>
              </li>
            )}
          </ol>

          {idea.proposed && (
            <section className="flex flex-col gap-3 rounded-2xl border border-success/40 bg-success/5 p-4">
              <h2 className="font-medium">Proposed backlog</h2>
              <ol className="flex flex-col gap-2 text-sm">
                {idea.proposed.map((b, i) => (
                  <li key={i}>
                    <span className="font-medium">
                      {i + 1}. {b.title}
                    </span>{" "}
                    <span className="text-xs text-muted-foreground">{b.type}</span>
                    <ul className="ms-5 list-disc text-muted-foreground">
                      {b.acceptance.map((a, j) => (
                        <li key={j}>{a}</li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ol>
              <form action={createIdeaBacklog}>
                {hidden}
                <Button type="submit" size="sm">
                  Create {idea.proposed.length} {idea.proposed.length === 1 ? "issue" : "issues"}
                </Button>
              </form>
              <p className="text-xs text-muted-foreground">They&apos;re filed as you, without the factory label. Ask for changes below instead if the plan isn&apos;t right.</p>
            </section>
          )}

          {idea.created.length > 0 && (
            <section className="flex flex-col gap-2 rounded-2xl border p-4">
              <div className="flex items-center gap-2">
                <h2 className="flex-1 font-medium">Backlog</h2>
                {toBuild.length > 1 && (
                  <form action={buildBacklog}>
                    <input type="hidden" name="repo" value={idea.repo} />
                    {toBuild.map((c) => (
                      <input key={c.number} type="hidden" name="issue" value={c.number} />
                    ))}
                    <Button type="submit" size="sm">
                      Build all {toBuild.length}
                    </Button>
                  </form>
                )}
              </div>
              <ul className="divide-y">
                {idea.created.map((c) => (
                  <li key={c.number} className="flex items-center gap-3 py-2">
                    <span className="min-w-0 flex-1 truncate">
                      <span className="text-muted-foreground">#{c.number}</span> {c.title}
                    </span>
                    {c.building || c.stage ? (
                      <Link href={`/jobs/${idea.repo}/${c.number}`} className="text-xs text-muted-foreground hover:underline">
                        {c.stage ?? "queued"}
                      </Link>
                    ) : c.open ? (
                      <form action={buildBacklog}>
                        <input type="hidden" name="repo" value={idea.repo} />
                        <input type="hidden" name="issue" value={c.number} />
                        <Button type="submit" variant="outline" size="sm">
                          Build
                        </Button>
                      </form>
                    ) : (
                      <span className="text-xs text-muted-foreground">closed</span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {idea.open && (
            <form action={replyToIdea} className="flex flex-col gap-2">
              {hidden}
              <Textarea name="message" required rows={4} placeholder={idea.proposed ? "Ask for changes to the plan, or answer its questions" : "Reply to the product manager"} />
              <div className="flex items-center gap-2">
                <Button type="submit" size="sm">
                  Send
                </Button>
                <Button type="submit" formAction={closeIdea} formNoValidate variant="ghost" size="sm">
                  Close idea
                </Button>
              </div>
            </form>
          )}
        </div>
      </div>
      <PanelFooter note={idea.state === "thinking" ? "Refreshes every 5 s" : "Refreshes every 20 s"} summary="Messages are comments on the GitHub issue" />
    </>
  );
}
