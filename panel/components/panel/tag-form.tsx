import { CLAUDE_EFFORTS, CLAUDE_MODELS, CODEX_MODELS, tagLabelsOf } from "@factory/shared";
import { SubmitButton } from "@/components/submit-button";
import { setTags } from "@/app/actions";
import { NativeSelect } from "./native-select";

/** The value of one tag kind on an issue's labels, or "" for Settings default. */
const current = (labels: readonly string[], prefix: string) => tagLabelsOf(labels).find((t) => t.startsWith(prefix))?.slice(prefix.length) ?? "";

/** Dropdowns for a queued job's tags, so the owner picks them on the card. Saved as labels. */
export function TagForm({ repo, number, labels }: { repo: string; number: number; labels: readonly string[] }) {
  const select = (name: string, value: string, options: { id: string; label: string }[], label: string) => (
    <NativeSelect aria-label={label} name={name} defaultValue={value} size="sm" className="min-w-0 text-xs">
      <option value="">{label}</option>
      {options.map((o) => (
        <option key={o.id} value={o.id}>{o.label}</option>
      ))}
    </NativeSelect>
  );
  return (
    <form action={setTags} data-tag-form className="relative z-10 grid grid-cols-2 gap-1.5">
      <input type="hidden" name="repo" value={repo} />
      <input type="hidden" name="number" value={number} />
      {select("harness", current(labels, "harness:"), [{ id: "claude", label: "Claude Code" }, { id: "codex", label: "Codex" }], "Harness")}
      {select("executor", current(labels, "runs-on:"), [{ id: "local", label: "Local" }, { id: "box", label: "Upstash Box" }], "Runs on")}
      {select("model", current(labels, "model:"), [...CLAUDE_MODELS, ...CODEX_MODELS], "Model")}
      {select("effort", current(labels, "effort:"), [...CLAUDE_EFFORTS], "Effort")}
      <SubmitButton variant="outline" size="sm" className="col-span-2">Save tags</SubmitButton>
    </form>
  );
}
