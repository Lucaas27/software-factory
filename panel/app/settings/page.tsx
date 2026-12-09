import { DEFAULT_JOB_BUDGET_USD } from "@factory/shared";
import { Connections } from "@/components/connections";
import { FormField, FormPage } from "@/components/panel/form";
import { PanelFooter, PanelHeader } from "@/components/panel/header";
import { EffortSettings } from "@/components/panel/effort-settings";
import { ModelSettings } from "@/components/panel/model-settings";
import { NativeSelect } from "@/components/panel/native-select";
import { SettingsSection } from "@/components/panel/settings-section";
import { SettingsForm, SettingsSaveBar } from "@/components/panel/settings-form";
import { Input } from "@/components/ui/input";
import { requireOwner } from "@/lib/auth";
import { config } from "@/lib/config";
import { freshSettings } from "@/lib/github";

export const dynamic = "force-dynamic";

export default async function Settings() {
  await requireOwner();
  const [cfg, s] = await Promise.all([config(), freshSettings()]);
  return (
    <>
      <PanelHeader title="Settings" />
      <FormPage>
        {s && (
          <SettingsForm>
            <SettingsSection id="defaults" title="Defaults" description="How new jobs run. Labels on an issue beat a repository's settings, which beat these. Stored in this panel.">
              <div className="flex flex-col gap-5">
                <div className="grid gap-4 sm:grid-cols-2">
                  <FormField label="Harness" htmlFor="harness">
                    <NativeSelect id="harness" name="harness" defaultValue={s.harness}>
                      <option value="claude">Claude Code</option>
                      <option value="codex">Codex</option>
                    </NativeSelect>
                  </FormField>
                  <FormField label="Run jobs on" htmlFor="executor">
                    <NativeSelect id="executor" name="executor" defaultValue={s.executor}>
                      <option value="local">The orchestrator&apos;s machine</option>
                      <option value="box">Upstash Box</option>
                    </NativeSelect>
                    <p className="mt-1 text-xs text-muted-foreground">Where the agent runs. Your orchestrator still claims and supervises every job; Upstash Box is only a place it sends the agent. A Codex job in a Box runs with a copy of the orchestrator&apos;s ChatGPT login for the run.</p>
                  </FormField>
                </div>
                <FormField
                  label="Jobs at once"
                  htmlFor="maxInFlight"
                  description="How many issues the factory works on at the same time across all machines, since they share one Claude plan. Fewer means slower progress but less of your Claude usage at once. Running jobs aren't stopped when you lower it."
                >
                  <Input id="maxInFlight" name="maxInFlight" type="number" min={1} max={32} defaultValue={s.maxInFlight} required className="max-w-48" />
                </FormField>
                <FormField
                  label="Spend limit per job (USD)"
                  htmlFor="jobBudgetUsd"
                  description={`When one attempt at an issue reaches this (API-equivalent cost, the same figure the board shows), the factory stops the agent and hands the job to you. Leave empty for $${DEFAULT_JOB_BUDGET_USD}; 0 turns the limit off. Applies to jobs claimed after saving.`}
                >
                  <Input id="jobBudgetUsd" name="jobBudgetUsd" type="number" min={0} max={10000} step="1" defaultValue={s.jobBudgetUsd ?? ""} placeholder={`Default ($${DEFAULT_JOB_BUDGET_USD})`} className="max-w-48" />
                </FormField>
                <FormField
                  label="Monthly spend to watch (USD)"
                  htmlFor="monthlySpendUsd"
                  description="Optional. The Spend page compares this month's API-equivalent cost, and where it's heading, against it. Nothing stops when you pass it."
                >
                  <Input id="monthlySpendUsd" name="monthlySpendUsd" type="number" min={1} step="1" defaultValue={s.monthlySpendUsd ?? ""} placeholder="None" className="max-w-48" />
                </FormField>
              </div>
            </SettingsSection>
            <SettingsSection id="models" title="Models" description="Pick one model for everything, or a different one for each stage: for example a cheaper model to triage and investigate, and a stronger one to implement.">
              <ModelSettings claude={s.models.claude} codex={s.models.codex} stageModels={s.stageModels ?? {}} codexStageModels={s.codexStageModels ?? {}} />
              <div className="mt-6">
                <SettingsSaveBar />
              </div>
            </SettingsSection>
            <SettingsSection id="effort" title="Reasoning effort" description="How hard the agent thinks in each stage. Lower levels spend fewer tokens; give the most to the stage that writes the change.">
              <EffortSettings claude={s.efforts.claude} codex={s.efforts.codex} />
              <div className="mt-6">
                <SettingsSaveBar />
              </div>
            </SettingsSection>
          </SettingsForm>
        )}
        <Connections config={cfg} showReset />
      </FormPage>
      <PanelFooter note="Saved to GitHub" />
    </>
  );
}
