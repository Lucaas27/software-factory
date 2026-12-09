import { TAG_PREFIXES, TRIGGER_LABEL } from "@factory/shared";

// Plain text from an issue body for the panel: hidden HTML comments and markdown noise are dropped,
// whitespace is collapsed. React escapes the text, so no markup from the issue is rendered.
export function issueExcerpt(body: string | undefined, max = 220): string {
  if (!body) return "";
  const text = body
    .replace(/<!--[\s\S]*?-->/g, "\n")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_`>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

// Labels worth showing next to an issue: the factory's own control labels and the tags that the job
// page already shows under Tags are left out.
export function keyLabels(labels: readonly string[]): string[] {
  return labels.filter(
    (l) => l !== TRIGGER_LABEL && !l.startsWith("factory:") && !TAG_PREFIXES.some((p) => l.startsWith(p)),
  );
}
