"use client";

import { useState } from "react";
import { CLAUDE_MODELS } from "@factory/shared";
import { Switch } from "@/components/ui/switch";
import { FormField } from "./form";
import { NativeSelect } from "./native-select";
import { MODEL_STAGES, STAGE_META } from "./stages";

const CODEX_MODELS = ["gpt-6.2-sol", "gpt-6.2-astra", "gpt-6.1-sol"];

function ModelOptions({ current, inherit }: { current: string | undefined; inherit: string }) {
  const custom = current && !CLAUDE_MODELS.some((m) => m.id === current) ? current : null;
  return (
    <>
      <option value="">{inherit}</option>
      {CLAUDE_MODELS.map((m) => (
        <option key={m.id} value={m.id}>
          {m.label}
        </option>
      ))}
      {custom && <option value={custom}>{custom}</option>}
    </>
  );
}

/** One Claude model for everything, or a model per working stage; plus the Codex model. */
export function ModelSettings({ claude, codex, stageModels }: { claude?: string; codex?: string; stageModels: Record<string, string> }) {
  const [perStage, setPerStage] = useState(Object.keys(stageModels).length > 0);
  const codexCustom = codex && !CODEX_MODELS.includes(codex) ? codex : null;
  return (
    <div className="flex flex-col gap-5">
      <FormField label="Claude Code model" htmlFor="claudeModel" description="Used for every stage, unless you choose models per stage below. A model:<id> label on an issue overrides it for that job.">
        <NativeSelect id="claudeModel" name="claudeModel" defaultValue={claude ?? ""}>
          <ModelOptions current={claude} inherit="Orchestrator default" />
        </NativeSelect>
      </FormField>
      <label className="flex items-center gap-2.5">
        <Switch checked={perStage} onCheckedChange={setPerStage} />
        <span className="text-sm">Choose a model per stage</span>
      </label>
      <input type="hidden" name="perStage" value={perStage ? "on" : "off"} />
      {perStage && (
        <div className="grid gap-4 rounded-lg border p-4 sm:grid-cols-2">
          {MODEL_STAGES.map((stage) => (
            <FormField key={stage} label={STAGE_META[stage].label} htmlFor={`stage-${stage}`} description={STAGE_META[stage].description}>
              <NativeSelect id={`stage-${stage}`} name={`stageModel:${stage}`} defaultValue={stageModels[stage] ?? ""}>
                <ModelOptions current={stageModels[stage]} inherit="Same as above" />
              </NativeSelect>
            </FormField>
          ))}
          <p className="text-xs text-muted-foreground sm:col-span-2">
            When a job moves into a stage with a different model, the agent ends its turn and the factory continues the same session on that model, so nothing it learned is lost.
          </p>
          <p className="text-xs text-warning sm:col-span-2">
            Each switch costs extra: Claude&apos;s cache of the conversation belongs to one model, so the new model reads the whole session again at the full input price. A job that goes back and forth between implementing and verifying on different models pays this every time. Keep implementing and verifying on the same model.
          </p>
        </div>
      )}
      <FormField label="Codex model" htmlFor="codexModel" description="For jobs on the Codex harness. Per-stage models apply to Claude Code only.">
        <NativeSelect id="codexModel" name="codexModel" defaultValue={codex ?? ""}>
          <option value="">Orchestrator default</option>
          {CODEX_MODELS.map((m) => (
            <option key={m}>{m}</option>
          ))}
          {codexCustom && <option>{codexCustom}</option>}
        </NativeSelect>
      </FormField>
    </div>
  );
}
