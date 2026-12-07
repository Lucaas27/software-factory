import { ExternalLinkIcon } from "lucide-react";
import { saveRepo } from "@/app/actions";
import { CheckboxField, FormField } from "@/components/panel/form";
import { PanelFooter, PanelHeader } from "@/components/panel/header";
import { NativeSelect } from "@/components/panel/native-select";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { requireOwner } from "@/lib/auth";
import { appSlug, installedRepos, settings as loadSettings } from "@/lib/github";

export const dynamic = "force-dynamic";

export default async function Repositories() {
  await requireOwner();
  const [all, settings, slug] = await Promise.all([installedRepos(), loadSettings(), appSlug()]);
  const sorted = [...all].sort((a, b) => Number(settings.repos[`${b.owner}/${b.repo}`]?.enabled === true) - Number(settings.repos[`${a.owner}/${a.repo}`]?.enabled === true));
  const enabled = all.filter((r) => settings.repos[`${r.owner}/${r.repo}`]?.enabled === true).length;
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
        <ul className="divide-y">
          {sorted.map((r) => {
            const name = `${r.owner}/${r.repo}`;
            const s = settings.repos[name];
            const on = s?.enabled === true;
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
                    <div>
                      <Button type="submit" variant="outline" size="sm">
                        Save
                      </Button>
                    </div>
                  </form>
                </details>
              </li>
            );
          })}
        </ul>
      </div>
      <PanelFooter summary={`${enabled} of ${all.length} enabled`} note="Saved to GitHub" />
    </>
  );
}
