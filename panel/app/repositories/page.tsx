import { ChevronLeftIcon, ChevronRightIcon, ExternalLinkIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { addIssueForm, saveRepo } from "@/app/actions";
import { CheckboxField, FormField } from "@/components/panel/form";
import { PanelFooter, PanelHeader } from "@/components/panel/header";
import { NativeSelect } from "@/components/panel/native-select";
import { RepoSearch } from "@/components/panel/repo-search";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { requireOwner } from "@/lib/auth";
import { appSlug, installedRepos, settings as loadSettings } from "@/lib/github";
import { listRepos, parseRepoQuery, repoHref, type RepoShow } from "@/lib/repo-list";

export const dynamic = "force-dynamic";

const SHOW: { value: RepoShow; label: string }[] = [
  { value: "all", label: "All" },
  { value: "enabled", label: "Enabled" },
  { value: "off", label: "Off" },
];

export default async function Repositories({ searchParams }: { searchParams: Promise<{ q?: string; show?: string; page?: string }> }) {
  await requireOwner();
  const query = parseRepoQuery(await searchParams);
  const [all, settings, slug] = await Promise.all([installedRepos(), loadSettings(), appSlug()]);
  const isEnabled = (name: string) => settings.repos[name]?.enabled === true;
  const list = listRepos(all, isEnabled, query);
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
                    <Badge variant={on ? "success" : "outline"} size="sm">
                      {on ? "enabled" : "off"}
                    </Badge>
                  </summary>
                  <form action={saveRepo} className="flex flex-col gap-4 px-4 pb-4 ps-9 md:px-5 md:ps-10">
                    <input type="hidden" name="repo" value={name} />
                    <CheckboxField name="enabled" label="Enabled" defaultChecked={on} description="The factory claims labelled issues here and gets woken by its webhooks." />
                    <div className="grid gap-4 sm:grid-cols-3">
                      <FormField label="Merging">
                        <NativeSelect name="merge" defaultValue={s?.merge ?? "off"}>
                          <option value="off">Off: always hand over</option>
                          <option value="trial">Trial: hand over, record what it would do</option>
                          <option value="confident">Merge when confident</option>
                        </NativeSelect>
                      </FormField>
                      <FormField label="Harness">
                        <NativeSelect name="harness" defaultValue={s?.harness ?? ""}>
                          <option value="">Settings default</option>
                          <option value="claude">Claude Code</option>
                          <option value="codex">Codex</option>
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
                    <CheckboxField name="requireBugbot" label="Require a Bugbot review before merging" defaultChecked={s?.requireBugbot ?? false} />
                    <div className="flex flex-wrap items-center gap-2">
                      <Button type="submit" variant="outline" size="sm">
                        Save
                      </Button>
                      <Button type="submit" formAction={addIssueForm} variant="ghost" size="sm">
                        Add issue form
                      </Button>
                      <span className="text-xs text-muted-foreground">Opens a PR adding a &ldquo;Factory job&rdquo; form that asks for acceptance criteria.</span>
                    </div>
                  </form>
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
