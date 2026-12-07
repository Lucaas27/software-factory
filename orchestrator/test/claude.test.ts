import { expect, test } from "bun:test";
import { claudeArgs, parseClaudeLine } from "../src/agents/claude";
import { handle } from "../src/mcp/server";

const j = (o: unknown) => JSON.stringify(o);

test("args turn attribution off and resume when asked", () => {
  const args = claudeArgs({ model: "claude-opus-5-5", prompt: "hi", mcpConfig: "/x/mcp.json", resume: "s1" });
  expect(JSON.parse(args[args.indexOf("--settings") + 1]!)).toEqual({ attribution: { commit: "", pr: "" }, includeCoAuthoredBy: false });
  expect(args.slice(-2)).toEqual(["--resume", "s1"]);
  // Only the run's own MCP servers, and none of the owner's user-level setup.
  expect(args).toContain("--strict-mcp-config");
  expect(args[args.indexOf("--setting-sources") + 1]).toBe("project,local");
});

test("parses session, stage reports, subagents and the result", () => {
  expect(parseClaudeLine(j({ type: "system", subtype: "init", session_id: "s1", model: "claude-opus-5-5" }))).toEqual([{ kind: "session", sessionId: "s1", model: "claude-opus-5-5" }]);
  const report = parseClaudeLine(j({ type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "mcp__factory__report_stage", input: { stage: "triage", summary: "Reading" } }] } }));
  expect(report[0]).toMatchObject({ kind: "report", report: { stage: "triage", summary: "Reading" } });
  const bad = parseClaudeLine(j({ type: "assistant", message: { content: [{ type: "tool_use", id: "t2", name: "mcp__factory__report_stage", input: { stage: "waiting", summary: "x" } }] } }));
  expect(bad[0]!.kind).toBe("bad-report");
  const sub = parseClaudeLine(j({ type: "assistant", message: { content: [{ type: "tool_use", id: "t3", name: "Task", input: { description: "Find callers" } }] } }));
  expect(sub[0]).toMatchObject({ kind: "agent", id: "t3", label: "Find callers", state: "running" });
  expect(report.at(-1)).toEqual({ kind: "activity", text: "triage", tool: "report_stage", nested: false });
  const said = parseClaudeLine(j({ type: "assistant", parent_tool_use_id: "t3", message: { content: [{ type: "text", text: "Looking at\n the  exporter" }, { type: "tool_use", id: "t4", name: "Bash", input: { command: "git push https://x-access-token:ghs_secret@github.com/a/b" } }] } }));
  expect(said).toEqual([
    { kind: "activity", text: "Looking at the exporter", tool: null, nested: true },
    { kind: "activity", text: "git push https://[redacted]@github.com/a/b", tool: "Bash", nested: true },
  ]);
  const result = parseClaudeLine(j({ type: "result", subtype: "success", is_error: false, session_id: "s1", total_cost_usd: 1.25, usage: { input_tokens: 10, cache_creation_input_tokens: 5, output_tokens: 7, cache_read_input_tokens: 100 } }));
  expect(result).toEqual([
    { kind: "usage", inputTokens: 15, outputTokens: 7, cachedInputTokens: 100, costUsd: 1.25, sessionCostUsd: 1.25, sessionId: "s1" },
    { kind: "result", ok: true, sessionId: "s1", error: null },
  ]);
  expect(parseClaudeLine("not json")).toEqual([]);
});

test("the MCP server lists its tools and refuses an incomplete report", async () => {
  const list = (await handle({ jsonrpc: "2.0", id: 1, method: "tools/list" })) as { result: { tools: { name: string }[] } };
  expect(list.result.tools.map((t) => t.name)).toEqual(["report_stage", "verify"]);
  const ok = (await handle({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "report_stage", arguments: { stage: "triage", summary: "x" } } })) as { result: { isError: boolean } };
  expect(ok.result.isError).toBe(false);
  const refused = (await handle({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "report_stage", arguments: { stage: "pr", summary: "x" } } })) as { result: { isError: boolean } };
  expect(refused.result.isError).toBe(true);
  expect(await handle({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();
});

test("a plan's usage limit is read from the quota event and from the result text", async () => {
  const { parseClaudeLine } = await import("../src/agents/claude");
  expect(parseClaudeLine(JSON.stringify({ type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: 1796680800, isUsingOverage: false } }))).toEqual([{ kind: "limited", resetsAt: new Date(1796680800 * 1000).toISOString() }]);
  expect(parseClaudeLine(JSON.stringify({ type: "rate_limit_event", rate_limit_info: { status: "allowed_warning", resetsAt: 1796680800 } }))).toEqual([]);
  const result = parseClaudeLine(JSON.stringify({ type: "result", is_error: true, result: "Claude AI usage limit reached|1796680800", session_id: "s" }));
  expect(result[0]).toEqual({ kind: "limited", resetsAt: new Date(1796680800 * 1000).toISOString() });
  expect(parseClaudeLine(JSON.stringify({ type: "result", is_error: true, result: "Tool failed", session_id: "s" })).some((e) => e.kind === "limited")).toBe(false);
});

test("a resumed run is charged only its share of the session's cost", () => {
  // From a real resumed run: usage holds this run's tokens, modelUsage and the cost the whole session's.
  const [usage] = parseClaudeLine(
    j({
      type: "result",
      subtype: "success",
      is_error: false,
      session_id: "s1",
      total_cost_usd: 1.7332914,
      usage: { input_tokens: 74, cache_creation_input_tokens: 74322, cache_read_input_tokens: 2532469, output_tokens: 13902 },
      modelUsage: { "claude-opus-5-5": { inputTokens: 92, outputTokens: 16295, cacheReadInputTokens: 2810757, cacheCreationInputTokens: 105609, costUSD: 1.7332914 } },
    }),
  );
  expect(usage).toMatchObject({ kind: "usage", sessionCostUsd: 1.7332914, sessionId: "s1" });
  // The first run cost $0.354, so this one added $1.379; the token-weighted estimate lands close.
  const cost = (usage as { costUsd: number }).costUsd;
  expect(cost).toBeGreaterThan(1.3);
  expect(cost).toBeLessThan(1.45);
  // A first run's figures agree, so it keeps its whole cost.
  const [first] = parseClaudeLine(
    j({
      type: "result",
      is_error: false,
      session_id: "s1",
      total_cost_usd: 0.3538856,
      usage: { input_tokens: 18, cache_creation_input_tokens: 31287, cache_read_input_tokens: 278288, output_tokens: 2393 },
      modelUsage: { "claude-opus-5-5": { inputTokens: 18, outputTokens: 2393, cacheReadInputTokens: 278288, cacheCreationInputTokens: 31287 } },
    }),
  );
  expect((first as { costUsd: number }).costUsd).toBeCloseTo(0.3538856, 6);
});
