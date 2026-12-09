import { newJob } from "@/app/actions";
import { CheckboxField, Code, FormField, FormPage } from "@/components/panel/form";
import { PanelFooter, PanelHeader } from "@/components/panel/header";
import { NativeSelect } from "@/components/panel/native-select";
import { SettingsSection } from "@/components/panel/settings-section";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { requireOwner } from "@/lib/auth";
import { CLAUDE_EFFORTS, CLAUDE_MODELS, CODEX_MODELS } from "@factory/shared";
import { repos } from "@/lib/jobs";

export const dynamic = "force-dynamic";

export default async function NewJob() {
  await requireOwner();
  const all = await repos();
  return (
    <>
      <PanelHeader title="New job" />
      <FormPage>
        <SettingsSection
          id="new-job"
          title="File a job"
          description={
            <>
              Files a GitHub issue as you, labelled <Code>factory</Code>. Write it for a colleague who can&apos;t ask questions: what you want, and how you&apos;ll know it&apos;s done.
            </>
          }
        >
          {all.length === 0 ? (
            <p className="text-muted-foreground">Enable a repository first, on the Repositories page.</p>
          ) : (
            <form action={newJob} className="flex flex-col gap-5">
              <FormField label="Repository" htmlFor="repo">
                <NativeSelect id="repo" name="repo" required>
                  {all.map((r) => (
                    <option key={`${r.owner}/${r.repo}`}>{`${r.owner}/${r.repo}`}</option>
                  ))}
                </NativeSelect>
              </FormField>
              <FormField label="Title" htmlFor="title">
                <Input id="title" name="title" required maxLength={256} />
              </FormField>
              <FormField label="What should change" htmlFor="description">
                <Textarea id="description" name="description" rows={8} placeholder="The problem or the outcome you want, and why." />
              </FormField>
              <FormField label="Acceptance criteria (optional)" htmlFor="acceptance">
                <Textarea id="acceptance" name="acceptance" rows={4} placeholder={"1. Exporting a report downloads a CSV\n2. Dates are in ISO 8601"} />
              </FormField>
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField label="Harness" htmlFor="harness">
                  <NativeSelect id="harness" name="harness" defaultValue="">
                    <option value="">Settings default</option>
                    <option value="claude">Claude Code</option>
                    <option value="codex">Codex</option>
                  </NativeSelect>
                </FormField>
                <FormField label="Runs on" htmlFor="executor">
                  <NativeSelect id="executor" name="executor" defaultValue="">
                    <option value="">Settings default</option>
                    <option value="local">Orchestrator&apos;s machine</option>
                    <option value="box">Upstash Box</option>
                  </NativeSelect>
                </FormField>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField label="Model" htmlFor="model">
                  <NativeSelect id="model" name="model" defaultValue="">
                    <option value="">Settings default</option>
                    <optgroup label="Claude Code">
                      {CLAUDE_MODELS.map((m) => (
                        <option key={m.id} value={m.id}>{m.label}</option>
                      ))}
                    </optgroup>
                    <optgroup label="Codex">
                      {CODEX_MODELS.map((m) => (
                        <option key={m.id} value={m.id}>{m.label}</option>
                      ))}
                    </optgroup>
                  </NativeSelect>
                </FormField>
                <FormField label="Reasoning effort" htmlFor="effort">
                  <NativeSelect id="effort" name="effort" defaultValue="">
                    <option value="">Settings default</option>
                    {CLAUDE_EFFORTS.map((e) => (
                      <option key={e.id} value={e.id}>{e.label}</option>
                    ))}
                  </NativeSelect>
                </FormField>
              </div>
              <CheckboxField name="handover" label="Always hand the PR to me" description="Never auto-merge this one, whatever the repository's merge setting." />
              <div>
                <Button type="submit">File job</Button>
              </div>
            </form>
          )}
        </SettingsSection>
      </FormPage>
      <PanelFooter note="Filed on GitHub as you" />
    </>
  );
}
