// The `factory` MCP server every run gets, over stdio. It only validates `report_stage` and
// answers; the orchestrator reads the call itself from the run's output stream, so the server needs
// no way back to the orchestrator and works the same on this machine and in a Box.
import { createInterface } from "node:readline";
import { WORKING_STAGES, effortFor, modelFor, sameModel, type Stage } from "@factory/shared";
import { REPORT_TOOL, VERIFY_TOOL, reportJsonSchema, reportSchema, verifyInputSchema, verifyJsonSchema } from "./report";
import { verify } from "./verify";

type Rpc = { jsonrpc: "2.0"; id?: number | string; method: string; params?: Record<string, unknown> };
const send = (msg: unknown) => process.stdout.write(`${JSON.stringify(msg)}\n`);

const NEXT: Record<string, string> = {
  triage: "Decide the change type, write the numbered acceptance criteria, create the branch, then continue.",
  investigating: "Continue.",
  implementing: "Continue. Commit as Conventional Commits with `Refs #<issue>`.",
  verifying:
    "Commit everything, then call the `verify` tool. It runs the repo's checks and records the evidence the factory needs. Then check each acceptance criterion with evidence. If one isn't met, report `implementing` again and fix it.",
  waiting: "The question is posted on the issue. End your turn now.",
  pr: "Reported. End your turn now.",
  failed: "Reported. End your turn now.",
};

/** Set when the stage being entered runs on another model or effort than this session: the factory restarts it on that one. */
export function handover(stage: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const runModel = env.FACTORY_RUN_MODEL;
  if (!runModel || !env.FACTORY_MODEL || !WORKING_STAGES.includes(stage as Stage)) return null;
  const parse = (text: string | undefined) => {
    try {
      return JSON.parse(text ?? "{}") as Record<string, string>;
    } catch {
      return {};
    }
  };
  const next = modelFor({ model: env.FACTORY_MODEL, stageModels: parse(env.FACTORY_STAGE_MODELS) }, stage);
  const effort = effortFor({ efforts: parse(env.FACTORY_EFFORTS) }, stage);
  const otherModel = !sameModel(next, runModel);
  const otherEffort = Boolean(effort && env.FACTORY_RUN_EFFORT && effort !== env.FACTORY_RUN_EFFORT);
  if (!otherModel && !otherEffort) return null;
  const on = otherModel ? `${next}${effort ? ` at ${effort} effort` : ""}` : `${effort} effort`;
  return `Reported. The ${stage} stage runs on ${on}: end your turn now, without starting its work. The factory continues this session on that.`;
}

export async function handle(msg: Rpc, cwd = process.cwd(), env: NodeJS.ProcessEnv = process.env): Promise<unknown | null> {
  if (msg.id === undefined) return null; // notification
  switch (msg.method) {
    case "initialize":
      return { jsonrpc: "2.0", id: msg.id, result: { protocolVersion: (msg.params?.protocolVersion as string) ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "factory", version: "1.0.0" } } };
    case "tools/list":
      return {
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          tools: [
            { name: REPORT_TOOL, description: "Report the stage this factory run is entering, before doing its work.", inputSchema: reportJsonSchema },
            { name: VERIFY_TOOL, description: "Run the repo's checks at HEAD and record the result as the PR's evidence. Commit everything first.", inputSchema: verifyJsonSchema },
          ],
        },
      };
    case "tools/call": {
      const params = msg.params as { name?: string; arguments?: unknown };
      if (params?.name === VERIFY_TOOL) {
        const input = verifyInputSchema.safeParse(params.arguments ?? {});
        if (!input.success) return { jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: `Refused: ${input.error.issues.map((i) => i.message).join("; ")}` }], isError: true } };
        try {
          const { text, evidence } = await verify(cwd, input.data.checks);
          return { jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text }], isError: !evidence?.passed } };
        } catch (error) {
          return { jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: `verify failed: ${(error as Error).message}` }], isError: true } };
        }
      }
      if (params?.name !== REPORT_TOOL) return { jsonrpc: "2.0", id: msg.id, error: { code: -32602, message: `unknown tool ${params?.name}` } };
      const parsed = reportSchema.safeParse(params.arguments);
      const text = parsed.success ? (handover(parsed.data.stage, env) ?? NEXT[parsed.data.stage] ?? "Continue.") : `Refused: ${parsed.error.issues.map((i) => i.message).join("; ")}. Call report_stage again with the missing fields.`;
      return { jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text }], isError: !parsed.success } };
    }
    case "ping":
      return { jsonrpc: "2.0", id: msg.id, result: {} };
    default:
      return { jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: `no method ${msg.method}` } };
  }
}

if (import.meta.main) {
  // Requests are handled concurrently: a long verify mustn't block pings.
  for await (const line of createInterface({ input: process.stdin })) {
    if (!line.trim()) continue;
    let msg: Rpc;
    try {
      msg = JSON.parse(line) as Rpc;
    } catch {
      send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } });
      continue;
    }
    void handle(msg).then((reply) => reply && send(reply));
  }
}
