import { ChevronLeftIcon, ChevronRightIcon, ExternalLinkIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { addIssueForm, removeSecret, saveSecret, setRepoPausedForm } from "@/app/actions";
import { CheckboxField, FormField } from "@/components/panel/form";
import { PanelFooter, PanelHeader } from "@/components/panel/header";
import { NativeSelect } from "@/components/panel/native-select";
import { RepoForm } from "@/components/panel/repo-form";
import { RepoSearch } from "@/components/panel/repo-search";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { parseRepo } from "@factory/orchestrator/github/port";
import { requireOwner } from "@/lib/auth";
import { config } from "@/lib/config";
import { appGitHub, appSlug, envExample, installedRepos, settings as loadSettings } from "@/lib/github";
import { secretNames } from "@/lib/secrets";
import { TRIGGER_LABEL, parseEnvExample, stageOf } from "@factory/shared";
import { Input } from "@/components/ui/input";
import { listRepos, parseRepoQuery, repoHref, type RepoShow } from "@/lib/repo-list";

export const dynamic = "force-dynamic";

const SHOW: { value: RepoShow; label: string }[] = [
  { value: "all", label: "All" },
  { value: "enabled", label: "Enabled" },
  { value: "off", label: "Off" },
];

export default async function Repositories({ searchParams }: { searchParams: Promise<{ q?: string; show?: string; page?: string; hint?: string }> }) {
  await requireOwner();
  const params = await searchParams;
  const query = parseRepoQuery(params);
  const [all, settings, slug, cfg] = await Promise.all([installedRepos(), loadSettings(), appSlug(), config()]);
  // "Check .env.example" reads one repo's file, so it only runs for the repo asked about.
  const hint = params.hint && all.some((r) => `${r.owner}/${r.repo}` === params.hint) ? params.hint : null;
  const hinted = hint ? await envExample(hint).catch(() => null) : null;
  const isEnabled = (name: string) => settings.repos[name]?.enabled === true;
  const list = listRepos(all, isEnabled, query);
  // How much of each shown, enabled repo's backlog the factory has: read live, only for this page.
  const gh = await appGitHub();
  const counts = new Map<string, { open: number; inFactory: number } | null>(
    await Promise.all(
      list.items
        .filter((i) => i.on)
        .map(async ({ name }) => {
          try {
            const open = await gh.openIssues(parseRepo(name));
            const inFactory = open.filter((i) => i.labels.includes(TRIGGER_LABEL) || safeStage(i.labels)).length;
            return [name, { open: open.length, inFactory }] as const;
          } catch {
            return [name, null] as const;
          }
        }),
    ),
  );
  const enabled = all.filter((r) => isEnabled(`${r.owner}/${r.repo}`)).length;
  return (
    <>
      <PanelHeader
        title="Repositories"
        actions={
          <Button render={<a href={`https://github.com/apps/${slug}/installations/new`} />} variant="outline" size="sm">
            Grant access to more
            <ExternalLinkIcon />
          </Button>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <p className="border-b px-4 py-3 text-muted-foreground md:px-5">
          Repositories the factory&apos;s GitHub App can reach. The factory only works in enabled ones. Labels on an issue beat these settings, which beat Settings.
        </p>
        <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2 md:px-5">
          <RepoSearch className="w-full sm:w-72" />
          <nav aria-label="Show" className="flex gap-1">
            {SHOW.map((o) => (
              <Button
                key={o.value}
                render={<Link href={repoHref(query, { show: o.value, page: 1 })} prefetch={false} />}
                variant={query.show === o.value ? "secondary" : "ghost"}
                size="sm"
                aria-current={query.show === o.value ? "page" : undefined}
              >
                {o.label}
              </Button>
            ))}
          </nav>
        </div>
        {list.total === 0 && (
          <p className="px-4 py-8 text-center text-muted-foreground md:px-5">
            {query.q ? <>No repositories match &ldquo;{query.q}&rdquo;.</> : "No repositories here."}
          </p>
        )}
        <ul className="divide-y">
          {list.items.map(({ name, on }) => {
            const s = settings.repos[name];
            return (
              <li key={name}>
                <details className="group" open={on}>
                  <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 hover:bg-accent/50 md:px-5">
                    <span className={on ? "size-2 rounded-full bg-success" : "size-2 rounded-full bg-faint"} />
                    <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
                    {counts.get(name) && (
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {counts.get(name)!.inFactory} of {counts.get(name)!.open} open issues in the factory
                      </span>
                    )}
                    <Badge variant={on ? "success" : "outline"} size="sm">
                      {on ? "enabled" : "off"}
                    </Badge>
                    {on && s?.paused && (
                      <Badge variant="warning" size="sm">
                        queue paused
                      </Badge>
                    )}
                  </summary>
                  <RepoForm repo={name} className="flex flex-col gap-4 px-4 pb-4 ps-9 md:px-5 md:ps-10">
                    <CheckboxField name="enabled" label="Enabled" defaultChecked={on} description="The factory claims labelled issues here and gets woken by its webhooks." />
                    <div className="grid gap-4 sm:grid-cols-2">
                      <FormField label="Merging">
                        <NativeSelect name="merge" defaultValue={s?.merge ?? "off"}>
                          <option value="off">Off: always hand over</option>
                          <option value="trial">Trial: hand over, record what it would do</option>
                          <option value="confident">Merge when confident</option>
                        </NativeSelect>
                      </FormField>
                      <FormField label="Runs on">
                        <NativeSelect name="executor" defaultValue={s?.executor ?? ""}>
                          <option value="">Settings default</option>
                          <option value="local">Orchestrator&apos;s machine</option>
                          <option value="box">Upstash Box</option>
                        </NativeSelect>
                      </FormField>
                    </div>
                    <CheckboxField
                      name="intake"
                      label="Queue every open issue"
                      defaultChecked={s?.intake === "all"}
                      description="Gives the factory label to every open issue here, oldest first, including ones that existed before the repo was enabled, and to new ones as they arrive. Add factory:skip to keep one out."
                    />
                    <CheckboxField name="requireBugbot" label="Require a Bugbot review before merging" defaultChecked={s?.requireBugbot ?? false} />
                  </RepoForm>
                  <form action={setRepoPausedForm} className="flex flex-wrap items-center gap-2 px-4 pb-4 ps-9 md:px-5 md:ps-10">
                    <input type="hidden" name="repo" value={name} />
                    <input type="hidden" name="paused" value={s?.paused ? "0" : "1"} />
                    <Button type="submit" variant="outline" size="sm">
                      {s?.paused ? "Resume queue" : "Pause queue"}
                    </Button>
                    <span className="text-xs text-muted-foreground">{s?.paused ? "No machine starts this repo's queued jobs until resumed. Running jobs carry on." : "Stops machines starting this repo's queued jobs. Running jobs carry on."}</span>
                  </form>
                  <form action={addIssueForm} className="flex flex-wrap items-center gap-2 px-4 pb-4 ps-9 md:px-5 md:ps-10">
                    <input type="hidden" name="repo" value={name} />
                    <Button type="submit" variant="ghost" size="sm">
                      Add issue form
                    </Button>
                    <span className="text-xs text-muted-foreground">Opens a PR adding a &ldquo;Factory job&rdquo; form that asks for acceptance criteria.</span>
                  </form>
                  <Secrets repo={name} names={secretNames(cfg, name)} wanted={name === hint ? (hinted === null ? null : parseEnvExample(hinted)) : undefined} href={repoHref(query, { page: list.page })} />
                </details>
              </li>
            );
          })}
        </ul>
        {list.pages > 1 && (
          <nav aria-label="Pages" className="flex items-center justify-between gap-2 border-t px-4 py-3 text-muted-foreground text-sm md:px-5">
            <span>
              {list.from}–{list.to} of {list.total}
            </span>
            <span className="flex items-center gap-1">
              <PageLink href={repoHref(query, { page: list.page - 1 })} disabled={list.page <= 1} label="Previous page">
                <ChevronLeftIcon />
              </PageLink>
              <span className="px-2 tabular-nums">
                {list.page} / {list.pages}
              </span>
              <PageLink href={repoHref(query, { page: list.page + 1 })} disabled={list.page >= list.pages} label="Next page">
                <ChevronRightIcon />
              </PageLink>
            </span>
          </nav>
        )}
      </div>
      <PanelFooter summary={`${enabled} of ${all.length} enabled`} note="Saved to GitHub" />
    </>
  );
}

function safeStage(labels: string[]) {
  try {
    return stageOf(labels);
  } catch {
    return "invalid";
  }
}

function PageLink({ href, disabled, label, children }: { href: string; disabled: boolean; label: string; children: ReactNode }) {
  if (disabled)
    return (
      <Button variant="outline" size="icon-sm" disabled aria-label={label}>
        {children}
      </Button>
    );
  return (
    <Button render={<Link href={href} prefetch={false} />} variant="outline" size="icon-sm" aria-label={label}>
      {children}
    </Button>
  );
}

/** A repo's secrets: names and whether they're set. A value can be replaced or removed, never read. */
function Secrets({ repo, names, wanted, href }: { repo: string; names: string[]; wanted: string[] | null | undefined; href: string }) {
  const missing = wanted?.filter((n) => !names.includes(n));
  return (
    <div className="flex flex-col gap-3 px-4 pb-4 ps-9 md:px-5 md:ps-10">
      <div>
        <h3 className="text-sm font-medium">Secrets</h3>
        <p className="text-xs text-muted-foreground">
          Environment variables for this repo&apos;s jobs only, such as an API key. Stored sealed, never shown again, and masked from the live view, comments and PR text. An agent that needs one you haven&apos;t set asks in the Inbox.
        </p>
      </div>
      {names.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {names.map((n) => (
            <li key={n} className="flex items-center gap-2">
              <code className="font-mono text-xs">{n}</code>
              <Badge variant="success" size="sm">
                set
              </Badge>
              <form action={removeSecret} className="ms-auto">
                <input type="hidden" name="repo" value={repo} />
                <input type="hidden" name="name" value={n} />
                <Button type="submit" variant="ghost" size="sm">
                  Remove
                </Button>
              </form>
            </li>
          ))}
        </ul>
      )}
      <form action={saveSecret} className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="repo" value={repo} />
        <Input name="name" required placeholder="VIATOR_API_KEY" autoComplete="off" spellCheck={false} className="w-56 font-mono" list={missing?.length ? `wanted-${repo}` : undefined} />
        <Input type="password" name="value" required placeholder="Value (replaces a set one)" autoComplete="off" spellCheck={false} className="w-72" />
        <Button type="submit" variant="outline" size="sm">
          Save secret
        </Button>
        {missing?.length ? <datalist id={`wanted-${repo}`}>{missing.map((n) => <option key={n} value={n} />)}</datalist> : null}
      </form>
      <div className="text-xs text-muted-foreground">
        {wanted === undefined && (
          <Link href={`${href}${href.includes("?") ? "&" : "?"}hint=${encodeURIComponent(repo)}`} prefetch={false} className="underline">
            Check .env.example
          </Link>
        )}
        {wanted === null && "This repo has no .env.example."}
        {wanted && !missing?.length && "Everything in .env.example is set."}
        {missing && missing.length > 0 && (
          <>
            In .env.example but not set: {missing.map((n, i) => (
              <code key={n} className="font-mono">
                {i ? ", " : ""}
                {n}
              </code>
            ))}
            . Type a name above to pick it.
          </>
        )}
      </div>
    </div>
  );
}
