import { CLAUDE_EFFORTS, CODEX_EFFORTS, EFFORT_STAGES } from "@factory/shared";
import { FormField } from "./form";
import { NativeSelect } from "./native-select";
import { STAGE_META } from "./stages";

type Level = { readonly id: string; readonly label: string };

const PM = { label: "Product manager", description: "Each turn of the chat about an idea, which reads the repo and writes the backlog." };

function HarnessEfforts({ title, field, levels, efforts }: { title: string; field: string; levels: readonly Level[]; efforts: Record<string, string> }) {
  return (
    <div className="flex flex-col gap-3">
      <h3 className="font-medium text-sm">{title}</h3>
      <div className="grid gap-4 rounded-lg border p-4 sm:grid-cols-2">
        {EFFORT_STAGES.map((stage) => {
          const meta = stage === "pm" ? PM : STAGE_META[stage];
          return (
            <FormField key={stage} label={meta.label} htmlFor={`${field}-${stage}`} description={meta.description}>
              <NativeSelect id={`${field}-${stage}`} name={`${field}:${stage}`} defaultValue={efforts[stage]}>
                {levels.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.label}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
          );
        })}
      </div>
    </div>
  );
}

/** How hard each harness thinks in each stage: lower costs fewer tokens, higher reasons longer. */
export function EffortSettings({ claude, codex }: { claude: Record<string, string>; codex: Record<string, string> }) {
  return (
    <div className="flex flex-col gap-6">
      <HarnessEfforts title="Claude Code effort" field="effort" levels={CLAUDE_EFFORTS} efforts={claude} />
      <HarnessEfforts title="Codex reasoning effort" field="codexEffort" levels={CODEX_EFFORTS} efforts={codex} />
      <p className="text-xs text-muted-foreground">
        Thinking is billed as output, the most expensive token, so reading and checking stages do well on low or medium and the stage that writes the change on high. When a job moves into a stage with a different effort, the agent ends its turn and the factory continues the same session at that effort. A repository can override stages under Repositories, and an <code>effort:low</code> or <code>effort:high</code> label on an issue sets every stage for that job. Applies to jobs claimed after saving.
      </p>
    </div>
  );
}
