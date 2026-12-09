import type { Stage } from "@factory/shared";

/** Each stage's name, colour and what the factory is doing while a job is in it. */
export const STAGE_META: Record<Stage, { label: string; dot: string; description: string }> = {
  queued: { label: "Queued", dot: "bg-faint", description: "Claimed. Waiting for a free slot on an orchestrator to start the agent." },
  triage: { label: "Triage", dot: "bg-info", description: "Reading the issue, choosing the change type, writing the acceptance check and creating the branch." },
  investigating: { label: "Investigating", dot: "bg-violet", description: "Exploring the code to find the cause, or where the change belongs." },
  implementing: { label: "Implementing", dot: "bg-primary", description: "Writing the change and its tests, committing as Conventional Commits." },
  verifying: { label: "Verifying", dot: "bg-warning", description: "Running the repo's checks, then checking each acceptance criterion with evidence. Sends the job back to implementing when one isn't met." },
  paused: { label: "Paused", dot: "bg-faint", description: "Stopped to free a slot for a job that was sent back or is waiting on you. Resumes from where it stopped once a slot is free." },
  waiting: { label: "Waiting on you", dot: "bg-warning", description: "Blocked on a question for you. Answer it in the inbox or on the issue." },
  pr: { label: "PR · CI", dot: "bg-primary", description: "Pull request open. Waiting on CI, reviews and the merge decision." },
  done: { label: "Done", dot: "bg-success", description: "Merged, or closed as finished." },
  failed: { label: "Failed", dot: "bg-destructive", description: "Stopped on an error. Retry it from the inbox or the job." },
  stopped: { label: "Stopped", dot: "bg-muted-foreground/50", description: "Stopped because the issue was closed or lost its factory label." },
};

/** The stages a job normally walks through, in order. */
export const MAIN_PATH: readonly Stage[] = ["queued", "triage", "investigating", "implementing", "verifying", "pr", "done"];

/** Stages whose model can be chosen in Settings. */
export const MODEL_STAGES = ["triage", "investigating", "implementing", "verifying"] as const satisfies readonly Stage[];
