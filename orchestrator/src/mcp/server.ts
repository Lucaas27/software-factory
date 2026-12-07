// The `factory` MCP server every run gets, over stdio. It only validates `report_stage` and
// answers; the orchestrator reads the call itself from the run's output stream, so the server needs
// no way back to the orchestrator and works the same on this machine and in a Box.
import { createInterface } from "node:readline";
import { REPORT_TOOL, reportJsonSchema, reportSchema } from "./report";

type Rpc = { jsonrpc: "2.0"; id?: number | string; method: string; params?: Record<string, unknown> };
const send = (msg: unknown) => process.stdout.write(`${JSON.stringify(msg)}\n`);

const NEXT: Record<string, string> = {
  triage: "Decide the change type, write the acceptance check, create the branch, then continue.",
  investigating: "Continue.",
  implementing: "Continue. Commit as Conventional Commits with `Refs #<issue>`.",
  verifying: "Run every check in .factory/setup.json (or the repo's documented checks) and commit everything.",
  waiting: "The question is posted on the issue. End your turn now.",
  pr: "Reported. End your turn now.",
  failed: "Reported. End your turn now.",
};

export function handle(msg: Rpc): unknown | null {
  if (msg.id === undefined) return null; // notification
  switch (msg.method) {
    case "initialize":
      return { jsonrpc: "2.0", id: msg.id, result: { protocolVersion: (msg.params?.protocolVersion as string) ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "factory", version: "1.0.0" } } };
    case "tools/list":
      return { jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: REPORT_TOOL, description: "Report the stage this factory run is entering, before doing its work.", inputSchema: reportJsonSchema }] } };
    case "tools/call": {
      const params = msg.params as { name?: string; arguments?: unknown };
      if (params?.name !== REPORT_TOOL) return { jsonrpc: "2.0", id: msg.id, error: { code: -32602, message: `unknown tool ${params?.name}` } };
      const parsed = reportSchema.safeParse(params.arguments);
      const text = parsed.success ? NEXT[parsed.data.stage] ?? "Continue." : `Refused: ${parsed.error.issues.map((i) => i.message).join("; ")}. Call report_stage again with the missing fields.`;
      return { jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text }], isError: !parsed.success } };
    }
    case "ping":
      return { jsonrpc: "2.0", id: msg.id, result: {} };
    default:
      return { jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: `no method ${msg.method}` } };
  }
}

if (import.meta.main) {
  for await (const line of createInterface({ input: process.stdin })) {
    if (!line.trim()) continue;
    try {
      const reply = handle(JSON.parse(line) as Rpc);
      if (reply) send(reply);
    } catch {
      send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } });
    }
  }
}
