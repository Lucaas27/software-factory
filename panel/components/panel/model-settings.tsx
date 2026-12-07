"use client";

import { useState } from "react";
import { CLAUDE_MODELS, CODEX_MODELS } from "@factory/shared";
import { Switch } from "@/components/ui/switch";
import { FormField } from "./form";
import { NativeSelect } from "./native-select";
import { MODEL_STAGES, STAGE_META } from "./stages";

type ModelList = readonly { id: string; label: string }[];

function ModelOptions({ models, current, inherit }: { models: ModelList; current: string | undefined; inherit: string }) {
  const custom = current && !models.some((m) => m.id === current) ? current : null;
  return (
    <>
      <option value="">{inherit}</option>
      {models.map((m) => (
        <option key={m.id} value={m.id}>
          {m.label}
        </option>
      ))}
      {custom && <option value={custom}>{custom}</option>}
    </>
  );
}

/** One model for every stage, or a model per working stage, for one harness. */
function HarnessModels({ name, label, description, models, model, stageModels, prefix }: { name: string; label: string; description: string; models: ModelList; model?: string; stageModels: Record<string, string>; prefix: string }) {
  const [perStage, setPerStage] = useState(Object.keys(stageModels).length > 0);
  return (
    <div className="flex flex-col gap-5">
      <FormField label={`${label} model`} htmlFor={`${prefix}Model`} description={description}>
        <NativeSelect id={`${prefix}Model`} name={`${prefix}Model`} defaultValue={model ?? ""}>
          <ModelOptions models={models} current={model} inherit="Orchestrator default" />
        </NativeSelect>
      </FormField>
      <label className="flex items-center gap-2.5">
        <Switch checked={perStage} onCheckedChange={setPerStage} aria-label={`Choose a ${name} model per stage`} />
        <span className="text-sm">Choose a {name} model per stage</span>
      </label>
      <input type="hidden" name={`${prefix}PerStage`} value={perStage ? "on" : "off"} />
      {perStage && (
        <div className="grid gap-4 rounded-lg border p-4 sm:grid-cols-2">
          {MODEL_STAGES.map((stage) => (
            <FormField key={stage} label={STAGE_META[stage].label} htmlFor={`${prefix}-stage-${stage}`} description={STAGE_META[stage].description}>
              <NativeSelect id={`${prefix}-stage-${stage}`} name={`${prefix}StageModel:${stage}`} defaultValue={stageModels[stage] ?? ""}>
                <ModelOptions models={models} current={stageModels[stage]} inherit="Same as above" />
              </NativeSelect>
            </FormField>
          ))}
          <p className="text-xs text-muted-foreground sm:col-span-2">
            When a job moves into a stage with a different model, the agent ends its turn and the factory continues the same session on that model, so nothing it learned is lost.
          </p>
          <p className="text-xs text-warning sm:col-span-2">
            Each switch costs extra: the cache of the conversation belongs to one model, so the new model reads the whole session again at the full input price. A job that goes back and forth between implementing and verifying on different models pays this every time. Keep implementing and verifying on the same model.
          </p>
        </div>
      )}
    </div>
  );
}

/** The Claude Code and Codex models, each with optional per-stage choices. */
export function ModelSettings({ claude, codex, stageModels, codexStageModels }: { claude?: string; codex?: string; stageModels: Record<string, string>; codexStageModels: Record<string, string> }) {
  return (
    <div className="flex flex-col gap-8">
      <HarnessModels name="Claude" label="Claude Code" prefix="claude" models={CLAUDE_MODELS} model={claude} stageModels={stageModels} description="For jobs on the Claude Code harness, in every stage unless you choose models per stage below. A model:<id> label on an issue overrides it for that job." />
      <HarnessModels name="Codex" label="Codex" prefix="codex" models={CODEX_MODELS} model={codex} stageModels={codexStageModels} description="For jobs on the Codex harness, in every stage unless you choose models per stage below. A model:<id> label on an issue overrides it for that job." />
    </div>
  );
}
