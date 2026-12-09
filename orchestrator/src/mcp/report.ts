import { z } from "zod";
import { STAGES, askProblem, askSchema, browserCheckSchema, decisionProblem, decisionSchema, secretNameProblem } from "@factory/shared";

// What the agent passes to `report_stage`. The MCP server validates it for the agent's benefit;
// the orchestrator validates it again when it reads the call from the run's output stream.

export const REPORT_TOOL = "report_stage";
export const MCP_SERVER_NAME = "factory";
/** The tool's name as Claude Code shows it in tool_use events. */
export const QUALIFIED_REPORT_TOOL = `mcp__${MCP_SERVER_NAME}__${REPORT_TOOL}`;

export const acceptanceSchema = z.object({ criterion: z.string().min(1), met: z.boolean(), evidence: z.string().default("") });

export const assessmentSchema = z.object({
  recommendation: z.enum(["merge", "handover"]),
  confident: z.boolean(),
  reason: z.string().nullable().optional(),
  interpretation: z.string(),
  assumptions: z.array(z.string()).default([]),
  screenshots: z.array(z.object({ file: z.string(), caption: z.string() })).max(10).default([]),
  acceptance: z.array(acceptanceSchema).max(20).default([]),
  /** Required: whether the UI was checked in a real browser. Say so plainly when it wasn't. */
  browser: browserCheckSchema,
  decision: decisionSchema,
});

export const reportSchema = z
  .object({
    stage: z.enum(STAGES.filter((s) => !["queued", "done", "stopped"].includes(s)) as ["triage", ...string[]]),
    summary: z.string().min(1).max(600),
    /** On entering a stage: what the stage just left did to get here (its checks, its change). */
    result: z.string().min(1).max(600).optional(),
    question: z.string().min(1).optional(),
    /** For waiting: the question as one decision with options. Preferred over `question`. */
    ask: askSchema.optional(),
    /** For waiting: names of environment variables the job needs that this repo has no secret for. */
    needsSecrets: z.array(z.string()).max(10).optional(),
    prUrl: z.string().url().optional(),
    assessment: assessmentSchema.optional(),
  })
  .superRefine((r, ctx) => {
    for (const name of r.needsSecrets ?? []) {
      const problem = secretNameProblem(name);
      if (problem) ctx.addIssue({ code: "custom", message: `needsSecrets: ${problem}` });
    }
    if (r.needsSecrets?.length && r.stage !== "waiting") ctx.addIssue({ code: "custom", message: "needsSecrets only goes with waiting" });
    if (r.stage === "waiting" && !r.question && !r.ask) ctx.addIssue({ code: "custom", message: "waiting needs an ask (one decision with options) or a question" });
    const askIssue = r.ask && askProblem(r.ask);
    if (askIssue) ctx.addIssue({ code: "custom", message: `ask: ${askIssue}` });
    if (r.stage === "pr" && (!r.prUrl || !r.assessment)) ctx.addIssue({ code: "custom", message: "pr needs prUrl and assessment" });
    const dp = r.assessment && decisionProblem(r.assessment.decision, r.assessment.recommendation);
    if (dp) ctx.addIssue({ code: "custom", message: `decision: ${dp}` });
    const browser = r.assessment?.browser;
    if (browser?.checked && !r.assessment?.screenshots.length) ctx.addIssue({ code: "custom", message: "browser.checked needs screenshots of what was looked at" });
    if (browser && !browser.checked && !browser.notChecked.trim()) ctx.addIssue({ code: "custom", message: "browser not checked needs browser.notChecked: what wasn't looked at, and why" });
    if (r.assessment?.recommendation === "merge" && r.assessment.acceptance.some((c) => !c.met))
      ctx.addIssue({ code: "custom", message: "an acceptance criterion isn't met: report implementing and finish it, or recommend handover" });
  });
export type Report = z.infer<typeof reportSchema>;

export const reportJsonSchema = {
  type: "object",
  required: ["stage", "summary"],
  properties: {
    stage: { type: "string", enum: ["triage", "investigating", "implementing", "verifying", "waiting", "pr", "failed"] },
    summary: { type: "string", description: "One or two plain sentences about this issue." },
    result: { type: "string", description: "When entering a stage: one or two plain sentences on what the stage you are leaving did to get here, for example the checks that passed or the change made. Leave out on waiting and failed." },
    question: { type: "string", description: "For waiting, only when `ask` doesn't fit (a free-text question). One decision, plain words." },
    ask: {
      type: "object",
      description: "For waiting: ONE decision for a non-technical product owner. Plain words, no jargon, no code names or endpoints in the summary or labels.",
      required: ["summary", "options", "recommended", "reason", "fallback"],
      properties: {
        summary: { type: "string", description: "One sentence: what is being decided and why the work can't go on without it." },
        context: { type: "string", description: "Optional: only the background needed to choose." },
        options: { type: "array", minItems: 2, maxItems: 3, items: { type: "object", required: ["label", "consequence"], properties: { label: { type: "string", description: "Short plain name." }, consequence: { type: "string", description: "What it means for users, cost, risk or effort." } } } },
        recommended: { type: "integer", description: "1-based number of the option you recommend." },
        reason: { type: "string", description: "Why you recommend it." },
        fallback: { type: "string", description: "What you'll do if the owner says \"you choose\", starting with a verb." },
      },
    },
    needsSecrets: { type: "array", maxItems: 10, items: { type: "string" }, description: "For waiting: names (like VIATOR_API_KEY) of environment variables you need but don't have. The owner adds them in the panel, never in the issue; they reach your environment when you are resumed. Never put a value in the question." },
    prUrl: { type: "string", description: "For pr: the pull request URL." },
    assessment: {
      type: "object",
      description: "For pr: your merge assessment.",
      required: ["recommendation", "confident", "interpretation", "browser", "decision"],
      properties: {
        recommendation: { type: "string", enum: ["merge", "handover"] },
        confident: { type: "boolean" },
        reason: { type: "string" },
        interpretation: { type: "string" },
        assumptions: { type: "array", items: { type: "string" } },
        decision: {
          type: "object",
          description: "The merge decision for a non-technical owner. Short plain sentences: no code names, paths or pasted criteria.",
          required: ["verdict", "changed", "risk", "why"],
          properties: {
            verdict: { type: "string", enum: ["safe", "test_first", "needs_changes"], description: "safe = merge now; test_first = merge after the owner does `steps`; needs_changes = don't merge." },
            changed: { type: "string", description: "What this changes for the user, 1-3 sentences." },
            steps: { type: "array", maxItems: 4, description: "Only what the owner must do, in order.", items: { type: "object", required: ["do", "expect"], properties: { do: { type: "string" }, expect: { type: "string", description: "What they should see if it works." } } } },
            verified: { type: "array", maxItems: 5, items: { type: "string" }, description: "What you already checked, in plain words." },
            unverified: { type: "array", maxItems: 5, items: { type: "string" }, description: "What you could not check." },
            risk: { type: "object", required: ["merge", "hold"], properties: { merge: { type: "string", description: "What could go wrong if merged now." }, hold: { type: "string", description: "What it costs to not merge yet." } } },
            why: { type: "string", description: "One sentence: why this verdict." },
          },
        },
        browser: {
          type: "object",
          description: "Required. Whether you checked the changed UI in a real browser (Playwright CLI) with screenshots. Any UI change without checked: true is handed over, never merged.",
          required: ["checked", "tool", "pages", "notChecked"],
          properties: {
            checked: { type: "boolean", description: "true only when you ran the browser check and attached screenshots." },
            tool: { type: "string", description: "The browser tool and version you used, e.g. \"Playwright 1.x CLI\". Empty if none ran." },
            pages: { type: "array", maxItems: 10, items: { type: "string" }, description: "The pages or states you looked at, in plain words." },
            notChecked: { type: "string", description: "Required when checked is false: what was not looked at in the browser and why (for example, no browser could be started). Plain words." },
          },
        },
        acceptance: {
          type: "array",
          maxItems: 20,
          description: "Each acceptance criterion from triage, whether it is met, and the evidence (test, command output or screenshot).",
          items: { type: "object", required: ["criterion", "met", "evidence"], properties: { criterion: { type: "string" }, met: { type: "boolean" }, evidence: { type: "string" } } },
        },
        screenshots: { type: "array", maxItems: 6, items: { type: "object", required: ["file", "caption"], properties: { file: { type: "string" }, caption: { type: "string" } } } },
      },
    },
  },
} as const;

/** Runs the repo's checks in the agent's workspace and reports evidence the factory trusts. */
export const VERIFY_TOOL = "verify";
export const QUALIFIED_VERIFY_TOOL = `mcp__${MCP_SERVER_NAME}__${VERIFY_TOOL}`;
/** Starts the line of a verify result that carries the evidence JSON. */
export const EVIDENCE_MARKER = "FACTORY-EVIDENCE ";

export const checkSchema = z.union([z.string().min(1), z.object({ name: z.string().min(1), run: z.string().min(1) })]);
export const verifyInputSchema = z.object({ checks: z.array(checkSchema).max(20).optional() });
export const evidenceSchema = z.object({
  sha: z.string().regex(/^[0-9a-f]{40}$/),
  passed: z.boolean(),
  clean: z.boolean(),
  checks: z.array(z.object({ name: z.string(), command: z.string().optional(), exitCode: z.number() })),
});
export type Evidence = z.infer<typeof evidenceSchema>;

export const verifyJsonSchema = {
  type: "object",
  properties: {
    checks: {
      type: "array",
      description: "Only when the repo has no .factory/setup.json: the lint, typecheck, test and build commands it documents.",
      items: { type: "object", required: ["name", "run"], properties: { name: { type: "string" }, run: { type: "string" } } },
    },
  },
} as const;
