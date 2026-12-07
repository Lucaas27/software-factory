import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/auto-refresh";
import { ago, money, StageBadge } from "@/components/format";
import { answer, approveMerge, dismiss, requestChanges, retry, stop } from "@/app/actions";
import { requireOwner } from "@/lib/auth";
import { isLive, loadJob } from "@/lib/jobs";

export const dynamic = "force-dynamic";

export default async function JobPage({ params }: { params: Promise<{ owner: string; repo: string; number: string }> }) {
  await requireOwner();
  const p = await params;
  const job = await loadJob({ owner: p.owner, repo: p.repo }, Number(p.number)).catch(() => null);
  if (!job) notFound();
  const s = job.status;
  const hidden = (
    <>
      <input type="hidden" name="repo" value={job.repo} />
      <input type="hidden" name="number" value={job.number} />
    </>
  );

  return (
    <main>
      <AutoRefresh />
      <div className="row">
        <h1>
          <a href={job.url}>{job.repo}#{job.number}</a> {job.title}
        </h1>
        <StageBadge stage={job.stage} />
      </div>
      <div className="grid2">
        <div>
          {job.stage === "waiting" && s?.question && (
            <div className="box">
              <h2>The agent asks</h2>
              <pre className="question">{s.question}</pre>
              <form action={answer}>
                {hidden}
                <textarea name="answer" required placeholder="Your answer. It's posted on the issue as you." />
                <p><button className="primary">Answer</button></p>
              </form>
            </div>
          )}
          {job.stage === "pr" && (
            <div className="box">
              <h2>Pull request</h2>
              {s?.pr && <p><a href={`https://github.com/${job.repo}/pull/${s.pr}`}>#{s.pr}</a> on <code>{s.branch}</code></p>}
              {s?.assessment && (
                <>
                  <p>
                    Agent recommends <b>{s.assessment.recommendation}</b> · {s.assessment.confident ? "confident" : `not confident: ${s.assessment.reason ?? ""}`}
                  </p>
                  <p className="muted">{s.assessment.interpretation}</p>
                  {s.assessment.assumptions.length > 0 && (
                    <>
                      <b>Assumptions</b>
                      <ul>{s.assessment.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
                    </>
                  )}
                </>
              )}
              <div className="row">
                <form action={approveMerge}>{hidden}<button className="primary">Approve and merge</button></form>
              </div>
              <form action={requestChanges}>
                {hidden}
                <label>Request changes</label>
                <textarea name="note" required placeholder="What should change?" />
                <p><button>Send back</button></p>
              </form>
            </div>
          )}
          {(job.stage === "failed" || job.stage === "stopped") && (
            <div className="box">
              <h2>{job.stage === "failed" ? "Failed" : "Stopped"}</h2>
              <p>{s?.timeline.at(-1)?.summary}</p>
              <form action={retry}>
                {hidden}
                <label>Note for the next attempt (optional)</label>
                <textarea name="note" />
                <div className="row">
                  <button className="primary">Retry</button>
                </div>
              </form>
              {job.stage === "failed" && <form action={dismiss}>{hidden}<p><button>Dismiss</button></p></form>}
            </div>
          )}
          <div className="box">
            <h2>Timeline</h2>
            <ul className="timeline">
              {[...(s?.timeline ?? [])].reverse().map((t, i) => (
                <li key={i}><span className="when">{ago(t.at)}</span><StageBadge stage={t.stage} /> {t.summary}</li>
              ))}
            </ul>
          </div>
          {s && (s.assessment?.screenshots.length ?? 0) > 0 && (
            <div className="box">
              <h2>Screenshots</h2>
              {s.assessment!.screenshots.map((shot) => (
                <figure key={shot.url}>
                  <a href={shot.url}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- served by GitHub, which needs your GitHub sign-in for private repos */}
                    <img src={shot.url} alt={shot.caption} style={{ maxWidth: "100%" }} />
                  </a>
                  <figcaption className="muted">{shot.caption}</figcaption>
                </figure>
              ))}
            </div>
          )}
          {s && s.agents.length > 0 && (
            <div className="box">
              <h2>Agents</h2>
              <table>
                <thead><tr><th>Subagent</th><th>Model</th><th>State</th></tr></thead>
                <tbody>
                  {s.agents.map((a) => (
                    <tr key={a.id}><td>{a.parentId ? "↳ " : ""}{a.label}</td><td>{a.model ?? "inherits"}</td><td>{a.state}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <aside>
          <div className="box">
            <h2>Run</h2>
            {s ? (
              <table>
                <tbody>
                  <tr><th>Attempt</th><td>{s.attempt}</td></tr>
                  <tr><th>Harness</th><td>{s.harness}</td></tr>
                  <tr><th>Model</th><td>{s.model}</td></tr>
                  <tr><th>Runs on</th><td>{s.executor}{s.snapshotId && !s.boxId ? " (hibernated)" : ""}</td></tr>
                  <tr><th>Orchestrator</th><td>{s.orchestrator}</td></tr>
                  <tr><th>Branch</th><td>{s.branch ?? "—"}</td></tr>
                  <tr><th>Spend</th><td>{money(job.spendUsd)} <span className="muted">API-equivalent</span></td></tr>
                  {s.evidence && (
                    <tr>
                      <th>Verified</th>
                      <td>
                        {s.evidence.passed ? "passed" : "failed"} at {s.evidence.sha.slice(0, 7)}
                        {s.evidence.checks.map((c) => <div key={c.name} className="muted">{c.exitCode === 0 ? "✓" : "✗"} {c.name}</div>)}
                      </td>
                    </tr>
                  )}
                  {s.merged && <tr><th>Merged</th><td>{s.merged.sha.slice(0, 7)} into {s.merged.base}{s.merged.reverted ? " (reverted: the branch turned red)" : s.merged.watchEnded ? "" : " (watching CI)"}</td></tr>}
                </tbody>
              </table>
            ) : (
              <p className="muted">No status yet.</p>
            )}
            {s && Object.keys(s.spend).length > 1 && (
              <p className="muted">By attempt: {Object.entries(s.spend).map(([a, u]) => `#${a} ${money(u.costUsd)}`).join(", ")}</p>
            )}
          </div>
          {isLive(job.stage) && (
            <form action={stop}>{hidden}<button className="danger">Stop this job</button></form>
          )}
        </aside>
      </div>
    </main>
  );
}
