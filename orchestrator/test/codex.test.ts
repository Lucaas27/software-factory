import { expect, test } from "bun:test";
import { codexArgs, codexCostUsd, codexResetFromText, parseCodexLine } from "../src/agents/codex";

const line = (o: unknown) => JSON.stringify(o);
const mcp = (item: Record<string, unknown>, type = "item.completed") => line({ type, item: { id: "item_1", type: "mcp_tool_call", server: "factory", status: "completed", ...item } });

test("a run starts exec with the factory's MCP server, no sandbox, no user config and no attribution", () => {
  const args = codexArgs({ model: "gpt-6.2-sol", prompt: "Work issue 3", playbook: "PLAYBOOK", mcpServer: { command: ["bun", "/x/server.ts"], env: { FACTORY_MODEL: "m" }, forwardEnv: ["PATH", "HOME"] } });
  expect(args.slice(0, 2)).toEqual(["exec", "--ignore-user-config"]);
  expect(args).toContain("--json");
  expect(args).toContain("--dangerously-bypass-approvals-and-sandbox");
  expect(args[args.indexOf("--model") + 1]).toBe("gpt-6.2-sol");
  const overrides = args.filter((_, i) => args[i - 1] === "-c");
  expect(overrides).toContain('mcp_servers.factory.command="bun"');
  expect(overrides).toContain('mcp_servers.factory.args=["/x/server.ts"]');
  expect(overrides).toContain('mcp_servers.factory.env={FACTORY_MODEL="m"}');
  expect(overrides).toContain('mcp_servers.factory.env_vars=["PATH","HOME"]');
  // Codex 0.175 rejects the attribution keys with -c, so none are passed.
  expect(overrides.some((o) => o.includes("attribution"))).toBe(false);
  // The playbook rides with the first message, after `--` so a prompt can't be read as a flag.
  expect(args.at(-2)).toBe("--");
  expect(args.at(-1)).toContain("PLAYBOOK");
  expect(args.at(-1)).toEndWith("Work issue 3");
});

test("a resumed run continues the thread with just the message", () => {
  const args = codexArgs({ model: "m", prompt: "The owner answered: CSV", resume: "0199a213-81c0", playbook: "PLAYBOOK", mcpServer: { command: ["bun", "s.ts"], env: {} } });
  expect(args.slice(0, 3)).toEqual(["exec", "resume", "0199a213-81c0"]);
  expect(args.at(-1)).toBe("The owner answered: CSV");
});

test("the thread id is the session; messages and commands feed the live view", () => {
  expect(parseCodexLine(line({ type: "thread.started", thread_id: "t-1" }), { model: "m" })).toEqual([{ kind: "session", sessionId: "t-1", model: "m" }]);
  expect(parseCodexLine(line({ type: "item.started", item: { id: "i", type: "command_execution", command: "bun test", status: "in_progress" } }))).toEqual([{ kind: "activity", text: "bun test", tool: "Bash", nested: false }]);
  expect(parseCodexLine(line({ type: "item.completed", item: { id: "i", type: "agent_message", text: "Reading the code" } }))).toEqual([{ kind: "activity", text: "Reading the code", tool: null, nested: false }]);
  expect(parseCodexLine("not json")).toEqual([]);
  expect(parseCodexLine(line({ type: "turn.started" }))).toEqual([]);
});

test("a report_stage call of the factory server becomes a report; a bad one is reported as such", () => {
  const ok = parseCodexLine(mcp({ tool: "report_stage", arguments: { stage: "triage", summary: "Reading" } }));
  expect(ok).toEqual([{ kind: "report", report: { stage: "triage", summary: "Reading" }, raw: { stage: "triage", summary: "Reading" } }]);
  expect(parseCodexLine(mcp({ tool: "report_stage", arguments: { stage: "waiting", summary: "Need input" } }))[0]!.kind).toBe("bad-report");
  // Another server's tool of the same name, and a failed call, don't count.
  expect(parseCodexLine(mcp({ server: "other", tool: "report_stage", arguments: { stage: "triage", summary: "x" } }))).toEqual([]);
  expect(parseCodexLine(mcp({ tool: "report_stage", status: "failed", arguments: { stage: "triage", summary: "x" } }))).toEqual([]);
});

test("verify results carry evidence only from the factory's own tool call", () => {
  const evidence = { sha: "a".repeat(40), passed: true, clean: true, checks: [{ name: "test", exitCode: 0 }] };
  const events = parseCodexLine(mcp({ id: "item_9", tool: "verify", result: { content: [{ type: "text", text: `all passed\nFACTORY-EVIDENCE ${JSON.stringify(evidence)}` }] } }));
  expect(events.map((e) => e.kind)).toEqual(["verify-call", "evidence"]);
  expect(events[0]).toEqual({ kind: "verify-call", id: "item_9" });
  expect((events[1] as { toolUseId: string }).toolUseId).toBe("item_9");
  expect(parseCodexLine(mcp({ id: "item_9", tool: "verify", result: { content: [{ type: "text", text: "no marker" }] } })).map((e) => e.kind)).toEqual(["verify-call"]);
});

test("a finished turn gives usage and an ok result; tokens are priced at API rates", () => {
  const events = parseCodexLine(line({ type: "turn.completed", usage: { input_tokens: 1_000_000, cached_input_tokens: 600_000, output_tokens: 100_000 } }), { sessionId: "t-1", model: "gpt-6.2-sol" });
  // 400k fresh at $2 + 600k cached at $0.10 + 100k out at $10 per million.
  const cost = 0.4 * 2 + 0.6 * 0.1 + 0.1 * 10;
  expect(events).toEqual([
    { kind: "usage", inputTokens: 400_000, outputTokens: 100_000, cachedInputTokens: 600_000, costUsd: cost, sessionCostUsd: cost, sessionId: "t-1" },
    { kind: "result", ok: true, sessionId: "t-1", error: null },
  ]);
  expect(codexCostUsd("some-new-model", { input: 1e6, cachedInput: 0, output: 0 })).toBe(2);
});

test("a failed turn is a failed result; a usage limit also pauses the job until it resets", () => {
  expect(parseCodexLine(line({ type: "turn.failed", error: { message: "tool exploded" } }), { sessionId: "t" })).toEqual([{ kind: "result", ok: false, sessionId: "t", error: "tool exploded" }]);
  const limit = parseCodexLine(line({ type: "turn.failed", error: { message: "You've hit your usage limit. Try again at Dec 8th, 2026 3:00 PM." } }), { sessionId: "t" });
  expect(limit.map((e) => e.kind)).toEqual(["limited", "result"]);
  expect((limit[0] as { resetsAt: string | null }).resetsAt).toBe(new Date("Dec 8, 2026 3:00 PM").toISOString());
  expect(codexResetFromText("You've hit your usage limit.")).toBeNull();
  // A retryable stream error isn't a limit and ends nothing.
  expect(parseCodexLine(line({ type: "error", message: "Reconnecting... 2/5" }))).toEqual([]);
});
