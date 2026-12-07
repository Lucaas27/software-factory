import type { IdeaState } from "@/lib/ideas";

/** How an idea shows in lists: whose turn it is. */
export const IDEA_STATE: Record<IdeaState, { label: string; variant: "warning" | "info" | "success" | "outline" }> = {
  thinking: { label: "PM is thinking", variant: "info" },
  yours: { label: "Your turn", variant: "warning" },
  backlog: { label: "Backlog ready", variant: "success" },
  built: { label: "Backlog created", variant: "outline" },
};
