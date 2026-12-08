import { z } from "zod";

// A question the agent asks the owner, as one decision with plain-language options. The panel
// renders it as buttons; `renderAsk` turns the same data into the issue comment text.

export const askSchema = z.object({
  /** One plain sentence: what is being decided, and why the work can't go on without it. */
  summary: z.string().min(1).max(400),
  /** Optional extra background, only what's needed to choose. */
  context: z.string().max(800).optional(),
  options: z.array(z.object({ label: z.string().min(1).max(120), consequence: z.string().min(1).max(300) })).min(2).max(3),
  /** 1-based number of the option the agent recommends. */
  recommended: z.number().int().min(1).max(3),
  /** Why it recommends that one. */
  reason: z.string().min(1).max(300),
  /** What the agent will do if the owner says "you choose". */
  fallback: z.string().min(1).max(200),
});
export type Ask = z.infer<typeof askSchema>;

export const askProblem = (a: Ask): string | null => (a.recommended > a.options.length ? "recommended must number one of the options" : null);

/** The question as text: what the issue comment shows and the agent is reminded of when it resumes. */
export function renderAsk(a: Ask): string {
  const options = a.options.map((o, i) => `${i + 1}. **${o.label}**${a.recommended === i + 1 ? " (recommended)" : ""}: ${o.consequence}`).join("\n");
  return [
    `**${a.summary}**`,
    a.context,
    options,
    `My recommendation is option ${a.recommended}: ${a.reason}`,
    `Reply with a number, or "you choose" and I'll ${a.fallback}. Reply "explain" if this isn't clear.`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export type Choice = { pick: number } | "choose" | "explain";

/** The answer text the panel posts for a button press, optionally with the owner's own note. */
export function choiceAnswer(a: Ask, choice: Choice, note = ""): string {
  const n = note.trim();
  let head: string;
  if (choice === "choose") head = `You choose. Go with your recommendation: option ${a.recommended}, ${a.options[a.recommended - 1]?.label}.`;
  else if (choice === "explain") head = "Please explain this more simply, with a concrete example of what each option means for the product, then ask again.";
  else head = `Option ${choice.pick}: ${a.options[choice.pick - 1]?.label}.`;
  return n ? `${head}\n\n${n}` : head;
}
