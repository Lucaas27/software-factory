"use client";

import { useState, type ReactNode } from "react";
import { CLAUDE_MODELS, CODEX_MODELS } from "@factory/shared";
import { Switch } from "@/components/ui/switch";
import { FormField } from "./form";
import { NativeSelect } from "./native-select";
import { MODEL_STAGES, STAGE_META } from "./stages";

type Model = { readonly id: string; readonly label: string };

function ModelOptions({ models, current, inherit }: { models: readonly Model[]; current: string | undefined; inherit: string }) {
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

/** One model for everything on a harness, or a model per working stage. */
function HarnessModels({
  label,
  field,
  stageField,
  switchField,
  models,
  model,
  stageModels,
  description,
  children,
}: {
  label: string;
  field: string;
  stageField: string;
  switchField: string;
  models: readonly Model[];
  model: string | undefined;
  stageModels: Record<string, string>;
  description: string;
  children?: ReactNode;
}) {
  const [perStage, setPerStage] = useState(Object.keys(stageModels).length > 0);
  return (
    <div className="flex flex-col gap-5">
      <FormField label={label} htmlFor={field} description={description}>
        <NativeSelect id={field} name={field} defaultValue={model ?? ""}>
          <ModelOptions models={models} current={model} inherit="Orchestrator default" />
        </NativeSelect>
      </FormField>
      <label className="flex items-center gap-2.5">
        <Switch checked={perStage} onCheckedChange={setPerStage} />
        <span className="text-sm">Choose a model per stage</span>
      </label>
      <input type="hidden" name={switchField} value={perStage ? "on" : "off"} />
      {perStage && (
        <div className="grid gap-4 rounded-lg border p-4 sm:grid-cols-2">
          {MODEL_STAGES.map((stage) => (
            <FormField key={stage} label={STAGE_META[stage].label} htmlFor={`${stageField}-${stage}`} description={STAGE_META[stage].description}>
              <NativeSelect id={`${stageField}-${stage}`} name={`${stageField}:${stage}`} defaultValue={stageModels[stage] ?? ""}>
                <ModelOptions models={models} current={stageModels[stage]} inherit="Same as above" />
              </NativeSelect>
            </FormField>
          ))}
          <p className="text-xs text-muted-foreground sm:col-span-2">
            When a job moves into a stage with a different model, the agent ends its turn and the factory continues the same session on that model, so nothing it learned is lost.
          </p>
          {children}
        </div>
      )}
    </div>
  );
}

/** Models for each harness: Claude Code and Codex, each one for everything or one per stage. */
export function ModelSettings({
  claude,
  codex,
  stageModels,
  codexStageModels,
}: {
  claude?: string;
  codex?: string;
  stageModels: Record<string, string>;
  codexStageModels: Record<string, string>;
}) {
  return (
    <div className="flex flex-col gap-8">
      <HarnessModels
        label="Claude Code model"
        field="claudeModel"
        stageField="stageModel"
        switchField="perStage"
        models={CLAUDE_MODELS}
        model={claude}
        stageModels={stageModels}
        description="Used for every stage, unless you choose models per stage below. A model:<id> label on an issue overrides it for that job."
      >
        <p className="text-xs text-warning sm:col-span-2">
          Each switch costs extra: Claude&apos;s cache of the conversation belongs to one model, so the new model reads the whole session again at the full input price. A job that goes back and forth between implementing and verifying on different models pays this every time. Keep implementing and verifying on the same model.
        </p>
      </HarnessModels>
      <HarnessModels
        label="Codex model"
        field="codexModel"
        stageField="codexStageModel"
        switchField="codexPerStage"
        models={CODEX_MODELS}
        model={codex}
        stageModels={codexStageModels}
        description="Used for every stage of a job on the Codex harness, unless you choose models per stage below. A model:<id> label on an issue overrides it for that job."
      />
    </div>
  );
}
