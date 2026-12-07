import Link from "next/link";
import { newIdea, newProject } from "@/app/actions";
import { AutoRefresh } from "@/components/auto-refresh";
import { CheckboxField, FormField } from "@/components/panel/form";
import { ago } from "@/components/panel/format";
import { PanelFooter, PanelHeader } from "@/components/panel/header";
import { NativeSelect } from "@/components/panel/native-select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { requireOwner } from "@/lib/auth";
import { IDEA_STATE } from "@/components/panel/idea-state";
import { listIdeas } from "@/lib/ideas";
import { repos } from "@/lib/jobs";

export const dynamic = "force-dynamic";

/** Only links to GitHub's own pages are shown from the URL. */
const githubLink = (url: string | undefined) => (url && url.startsWith("https://github.com/") ? url : null);

export default async function Ideas({ searchParams }: { searchParams: Promise<{ error?: string; fix?: string; fixLabel?: string }> }) {
  await requireOwner();
  const query = await searchParams;
  const fix = githubLink(query.fix);
  const [all, ideas] = await Promise.all([repos(), listIdeas()]);
  const now = Date.now();
  return (
    <>
      <AutoRefresh seconds={15} />
      <PanelHeader title="Ideas" />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 md:p-6">
          {query.error && (
            <Alert variant="error">
              <AlertDescription>
                {query.error.slice(0, 500)}
                {fix && (
                  <>
                    {" "}
                    <a href={fix} className="underline" target="_blank" rel="noreferrer">
                      {(query.fixLabel ?? "Open on GitHub").slice(0, 60)}
                    </a>
                  </>
                )}
              </AlertDescription>
            </Alert>
          )}
          <section className="flex flex-col gap-3 rounded-2xl border p-4">
            <div>
              <h2 className="font-medium">Talk an idea through with the product manager</h2>
              <p className="text-sm text-muted-foreground">
                It reads the repository, asks what it needs to know, then proposes a backlog of issues with acceptance criteria. Nothing is built until you press Build.
              </p>
            </div>
            {all.length === 0 ? (
              <p className="text-muted-foreground">Enable a repository on the Repositories page, or start a new project below.</p>
            ) : (
              <form action={newIdea} className="flex flex-col gap-3">
                <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                  <FormField label="Repository" htmlFor="repo">
                    <NativeSelect id="repo" name="repo" required>
                      {all.map((r) => (
                        <option key={`${r.owner}/${r.repo}`}>{`${r.owner}/${r.repo}`}</option>
                      ))}
                    </NativeSelect>
                  </FormField>
                  <FormField label="Idea" htmlFor="title">
                    <Input id="title" name="title" required maxLength={256} placeholder="Let shop owners export their data" />
                  </FormField>
                </div>
                <FormField label="Tell the PM about it" htmlFor="description">
                  <Textarea id="description" name="description" rows={4} placeholder="Who it's for, the problem, anything you already know you want or don't." />
                </FormField>
                <div>
                  <Button type="submit">Start the conversation</Button>
                </div>
              </form>
            )}
          </section>
          <details className="group rounded-2xl border p-4" open={all.length === 0 || undefined}>
            <summary className="cursor-pointer list-none">
              <h2 className="font-medium">New project</h2>
              <p className="text-sm text-muted-foreground">No code yet? This creates the repository on GitHub, enables it, and starts the idea there. The PM agrees the stack with you first, and the backlog starts with the project setup and CI.</p>
            </summary>
            <form action={newProject} className="mt-3 flex flex-col gap-3">
              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                <FormField label="Repository name" htmlFor="name">
                  <Input id="name" name="name" required maxLength={100} pattern="[A-Za-z0-9._\-]+" placeholder="shop-export" />
                </FormField>
                <FormField label="Idea" htmlFor="project-title">
                  <Input id="project-title" name="title" maxLength={256} placeholder="A tool that lets shop owners export their data" />
                </FormField>
              </div>
              <FormField label="Tell the PM about it" htmlFor="project-description">
                <Textarea id="project-description" name="description" rows={4} placeholder="Who it's for, the problem, and any stack you already have in mind." />
              </FormField>
              <CheckboxField name="private" label="Private repository" defaultChecked />
              <div>
                <Button type="submit">Create the project</Button>
              </div>
            </form>
          </details>
          <ul className="divide-y rounded-2xl border">
            {ideas.length === 0 && <li className="p-6 text-center text-muted-foreground">No ideas yet.</li>}
            {ideas.map((i) => (
              <li key={`${i.repo}#${i.number}`}>
                <Link href={`/ideas/${i.repo}/${i.number}`} className="flex items-center gap-3 px-4 py-3 hover:bg-accent/50">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{i.title}</span>
                    <span className="text-xs text-muted-foreground">
                      {i.repo}#{i.number} · {ago(i.updatedAt, now)}
                    </span>
                  </span>
                  <Badge variant={IDEA_STATE[i.state].variant} size="sm">
                    {IDEA_STATE[i.state].label}
                  </Badge>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <PanelFooter note="Refreshes every 15 s" />
    </>
  );
}
