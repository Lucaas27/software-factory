import { modelFor, type Stage, type Status } from "@factory/shared";

/** Stages that run an agent. Their model is the one a job is on while it is in them. */
export const AGENT_STAGES: readonly Stage[] = ["triage", "investigating", "implementing", "verifying"];

/**
 * The model to show on a card. In an agent stage, the model that stage runs on. Otherwise the model
 * of the last agent stage the job reached, so the card keeps showing it through the columns.
 */
export function cardModel(job: { stage: Stage; status: Pick<Status, "model" | "stageModels" | "timeline"> | null }): string | null {
  const s = job.status;
  if (!s) return null;
  if (AGENT_STAGES.includes(job.stage)) return modelFor(s, job.stage);
  const last = [...s.timeline].reverse().find((t) => AGENT_STAGES.includes(t.stage as Stage));
  return modelFor(s, last?.stage);
}
