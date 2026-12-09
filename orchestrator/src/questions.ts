// Decides whether an owner's reply to a waiting job only asks for information. A question-only
// reply is answered by the waiting session directly: the job stays in waiting, and no stage runs.
// Anything else is a decision or a change, and goes back to triage like before. The check is
// deliberately conservative: when in doubt the reply counts as a change, because a change treated
// as a question would leave the work undone.

/** Longest reply that can count as a question; anything longer is treated as a change. */
const MAX_QUESTION_LENGTH = 600;

/** Words that mean the owner is deciding or changing something, even inside a question. */
const CHANGE_WORDS =
  /\b(yes|yeah|yep|no|nope|ok|okay|sure|go|use|pick|choose|switch|change|make|add|remove|delete|rename|fix|skip|keep|merge|approve|proceed|continue|stop|retry|revert|instead|prefer|do it|let's|lets|you choose)\b|\d|`|```/i;

/** Sentences that open a request for information. */
const QUESTION_OPENING = /^(please )?(explain|describe|tell me|show me|what|why|how|which|where|when|who|is|are|does|do|did|can you (explain|tell|show)|could you (explain|tell|show))\b/i;

/** True only when one reply plainly asks a question and asks for nothing to change. */
export function isQuestionOnly(text: string): boolean {
  const body = text.trim();
  if (!body || body.length > MAX_QUESTION_LENGTH) return false;
  if (CHANGE_WORDS.test(body)) return false;
  return /\?$/.test(body) || QUESTION_OPENING.test(body);
}

/** The message that asks the waiting session to answer the owner's questions and keep the job waiting. */
export function answerPrompt(question: string, answer: string): string {
  return [
    `You asked:\n\n${question}`,
    `The owner replied with a question, not a change:\n\n${answer}`,
    "Answer the owner's question now, in plain words, from what you already know and by reading the code if you need to. Do not edit files, run checks, push, or change the work. Then call report_stage with stage waiting. Put your answer in `question`, then restate the open decision in plain words with its options, so the owner can still reply to it. Do not send `ask`.",
  ].join("\n\n");
}
