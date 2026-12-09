import { MAX_SEND_BACKS, checksResult, renderAsk, WORKING_STAGES, effortFor, modelFor, reworks, sameModel, pullRequestProblems, type Stage, type Status } from "@factory/shared";
import type { AgentEvent } from "./agents/events";
import { CRASHED, type JobExecutor } from "./executor";
import { prNumberFromUrl, type GitHubPort } from "./github/port";
import { uploadScreenshots } from "./screenshots";
import { leaksSecret, maskSecrets } from "./secrets";
import type { IssueSource, Job } from "./source/issues";

// Applies a run's events to its issue. Bookkeeping (session, agents, spend) is batched into one
// status write; stage reports move labels at once, in order.

const MAX_NUDGES = 1;
/** How long to wait for a usage limit to reset when Claude doesn't say. */
export const LIMIT_WAIT_MS = 30 * 60_000;


export type Applied = { job: Job; moved: string[]; sentBack: string[] };

export async function applyEvents(gh: GitHubPort, source: IssueSource, executor: JobExecutor, job: Job, events: readonly AgentEvent[]): Promise<Applied> {
  const moved: string[] = [];
  const sentBack: string[] = [];
  let pending: Partial<Status> = {};
  let finalReported = false;
  const s = () => ({ ...job.status, ...pending });

  for (const e of events) {
    switch (e.kind) {
      case "session":
        pending.sessionId = e.sessionId;
        if (e.model) pending.runModel = e.model;
        if (e.effort) pending.runEffort = e.effort;
        break;
      case "agent": {
        const agents = [...s().agents];
        const i = agents.findIndex((a) => a.id === e.id);
        if (i >= 0) agents[i] = { ...agents[i]!, state: e.state };
        else if (e.label) agents.push({ id: e.id, parentId: e.parentId, label: e.label, model: e.model, state: e.state, usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, costUsd: 0 } });
        else break;
        pending.agents = agents;
        break;
      }
      case "usage": {
        const key = String(job.status.attempt);
        const spend = { ...s().spend };
        const prev = spend[key] ?? { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, costUsd: 0 };
        spend[key] = {
          inputTokens: prev.inputTokens + e.inputTokens,
          outputTokens: prev.outputTokens + e.outputTokens,
          cachedInputTokens: prev.cachedInputTokens + e.cachedInputTokens,
          costUsd: prev.costUsd + e.costUsd,
        };
        pending.spend = spend;
        const day = new Date().toISOString().slice(0, 10);
        pending.spendDays = { ...s().spendDays, [day]: (s().spendDays[day] ?? 0) + e.costUsd };
        // The spend limit: stop the agent and hand the job over rather than let a stuck run go on.
        const budget = s().budgetUsd;
        if (budget && spend[key]!.costUsd >= budget) {
          await executor.stop(job).catch(() => "unconfirmed");
          job = await source.fail({ ...job, status: s() }, `reached its spend limit of $${budget} for this attempt ($${spend[key]!.costUsd.toFixed(2)} spent). Raise the limit in Settings, or retry with a narrower issue.`);
          moved.push("failed");
          return { job, moved, sentBack };
        }
        break;
      }
      case "limited": {
        const latest = s().pausedUntil;
        const until = e.resetsAt && Date.parse(e.resetsAt) > Date.now() ? e.resetsAt : new Date(Date.now() + LIMIT_WAIT_MS).toISOString();
        if (!latest || until > latest) pending.pausedUntil = until;
        break;
      }
      case "bad-report":
        break; // the MCP server already told the agent what was wrong
      case "verify-call":
        pending.verifyCalls = [...s().verifyCalls, e.id].slice(-10);
        break;
      case "evidence":
        // Only results of the factory's own verify tool count, not text the agent printed.
        if (!s().verifyCalls.includes(e.toolUseId)) break;
        pending.verifyCalls = s().verifyCalls.filter((id) => id !== e.toolUseId);
        pending.evidence = { sha: e.evidence.sha, passed: e.evidence.passed, checks: e.evidence.checks };
        break;
      case "report": {
        // The agent may echo a secret in what it says; the status comment and issue comments are public to the repo's readers.
        const ask = e.report.ask && (JSON.parse(maskSecrets(JSON.stringify(e.report.ask))) as typeof e.report.ask);
        const r = { ...e.report, summary: maskSecrets(e.report.summary), ask, question: ask ? renderAsk(ask) : e.report.question && maskSecrets(e.report.question) };
        if (r.stage === "waiting") {
          job = await source.ask({ ...job, status: s() }, r.question!, r.summary, r.needsSecrets ?? [], r.ask ?? null);
          finalReported = true;
        } else if (r.stage === "failed") {
          job = await source.fail({ ...job, status: s() }, r.summary);
          finalReported = true;
        } else if (r.stage === "pr") {
          const number = prNumberFromUrl(job.issue.repo, r.prUrl!);
          const problems = number ? await prProblems(gh, job, number) : [`${r.prUrl} is not a pull request in ${job.issue.repo.owner}/${job.issue.repo.repo}`];
          const rules = s().sendBacks.rules;
          if (problems.length && rules >= MAX_SEND_BACKS) {
            job = await source.fail({ ...job, status: s() }, `the PR still breaks the factory's rules after ${MAX_SEND_BACKS} tries: ${problems.join("; ")}`);
            pending = {};
            moved.push("failed");
            finalReported = true;
            break;
          }
          if (problems.length) {
            job = await source.moveStage({ ...job, status: s() }, "implementing", "Fixing PR naming before handing over", { sendBacks: { ...s().sendBacks, rules: rules + 1 } });
            await executor.resume(job, `The factory can't accept this PR yet. Fix these, push, and report pr again:\n\n${problems.map((p) => `- ${p}`).join("\n")}`).catch(() => {});
            sentBack.push(...problems);
            finalReported = true; // this turn ends; the queued message starts the fix
          } else {
            const pr = await gh.pullRequest(job.issue.repo, number!);
            const a = r.assessment!;
            const shots = await uploadScreenshots(gh, executor, { ...job, status: s() }, pr, a.screenshots ?? []);
            if (shots.problems.length) await source.note(job, `screenshots:${pr.headSha.slice(0, 12)}`, `Some screenshots couldn't be attached:\n\n${shots.problems.map((p) => `- ${p}`).join("\n")}`);
            const leavingPr = s().timeline.at(-1)?.stage;
            job = await source.moveStage({ ...job, status: s() }, "pr", r.summary, {
              pr: number,
              branch: pr.branch,
              assessment: { recommendation: a.recommendation, confident: a.confident, reason: a.reason ?? null, interpretation: a.interpretation, assumptions: a.assumptions ?? [], screenshots: shots.uploaded, acceptance: a.acceptance ?? [], browser: a.browser, decision: a.decision },
            }, r.result ?? (leavingPr === "verifying" ? checksResult(s().evidence) : ""));
            finalReported = true;
          }
        } else {
          const leaving = s().timeline.at(-1)?.stage;
          job = await source.moveStage({ ...job, status: s() }, r.stage as "triage", r.summary, {}, r.result ?? (leaving === "verifying" ? checksResult(s().evidence) : ""));
          finalReported = false;
          // Verifying sent the work back more often than the playbook allows: stop here.
          if (r.stage === "implementing" && reworks(job.status) > MAX_SEND_BACKS) {
            await executor.stop(job).catch(() => "unconfirmed");
            job = await source.fail(job, `verifying sent the work back to implementing ${reworks(job.status)} times; the acceptance criteria still aren't met`);
            moved.push(r.stage, "failed");
            return { job, moved, sentBack };
          }
        }
        pending = {};
        moved.push(r.stage);
        break;
      }
      case "result": {
        if (e.sessionId) pending.sessionId = e.sessionId;
        const stage = s().timeline.at(-1)?.stage;
        const settled = finalReported || stage === "waiting" || stage === "pr" || stage === "failed" || stage === "stopped";
        if (settled) break;
        // The plan's usage limit cut the run off: keep the job and its session; the loop continues it after the reset.
        if (s().pausedUntil && !e.ok) {
          job = await source.patchStatus(job, pending);
          pending = {};
          await source.note(job, `limited:${job.status.attempt}:${job.status.pausedUntil}`, `Paused: the Claude plan's usage limit was reached. The factory continues this run from where it stopped after ${job.status.pausedUntil} (UTC), without starting over.`);
          break;
        }
        // A stage with its own model: the agent ended its turn on reporting it, so continue the
        // same session on that model. Not a nudge.
        const runModel = s().runModel;
        // The same goes for a stage with its own reasoning effort: it applies when a session starts.
        const runEffort = s().runEffort;
        const stageEffort = effortFor(s(), stage);
        const otherRun = (runModel && !sameModel(modelFor(s(), stage), runModel)) || (runEffort && stageEffort && stageEffort !== runEffort);
        if (stage && WORKING_STAGES.includes(stage as Stage) && e.ok && otherRun && s().handedOver !== stage) {
          pending.handedOver = stage;
          job = await source.patchStatus(job, pending);
          pending = {};
          await executor.resume(job, `Continue the ${stage} stage from where you stopped. You're now running on ${modelFor(job.status, stage)}${stageEffort ? ` at ${stageEffort} effort` : ""}.`);
          break;
        }
        // A run that died (a crash, a restart, the machine shutting down) gets one chance to carry on,
        // like a nudge, instead of failing and starting over on a retry.
        const crashed = !e.ok && (e.error ?? "").startsWith(CRASHED);
        if ((!e.ok && !crashed) || s().nudges >= MAX_NUDGES) {
          job = await source.fail({ ...job, status: s() }, e.error ?? "the agent ended its turn without reporting pr, waiting or failed, even after a nudge");
          pending = {};
          moved.push("failed");
          break;
        }
        pending.nudges = s().nudges + 1;
        job = await source.patchStatus(job, pending);
        pending = {};
        try {
          await executor.resume(
            job,
            crashed
              ? "Your run was interrupted. Continue the work from where you stopped and report your stage with `report_stage`."
              : "You ended your turn without reporting `pr`, `waiting` or `failed`. Continue the work from where you stopped and report your stage with `report_stage`.",
          );
        } catch (error) {
          // A job that can't carry on must say so, not sit in its stage with no run behind it.
          job = await source.fail({ ...job, status: s() }, `couldn't carry on after the run stopped: ${(error as Error).message}`);
          moved.push("failed");
        }
        break;
      }
    }
  }
  if (Object.keys(pending).length) job = await source.patchStatus(job, pending);
  return { job, moved, sentBack };
}

async function prProblems(gh: GitHubPort, job: Job, number: number): Promise<string[]> {
  const pr = await gh.pullRequest(job.issue.repo, number);
  const problems = pullRequestProblems(
    { branch: pr.branch, title: pr.title, body: pr.body, commitSubjects: pr.commitMessages.map((m) => m.split("\n")[0]!), commitMessages: pr.commitMessages },
    job.issue.number,
  );
  // A repo secret's value must never reach GitHub. Name the place, never the value.
  if (leaksSecret(pr.title) || leaksSecret(pr.body)) problems.push("PR title or body contains the value of a repo secret: remove it (refer to the variable by name)");
  if (pr.commitMessages.some(leaksSecret)) problems.push("a commit message contains the value of a repo secret: reword the commit without it");
  return problems;
}
