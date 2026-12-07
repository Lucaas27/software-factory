import Link from "next/link";
import { STAGES } from "@factory/shared";
import { AutoRefresh } from "@/components/auto-refresh";
import { ago, money, StageBadge } from "@/components/format";
import { requireOwner } from "@/lib/auth";
import { loadJobs, repos } from "@/lib/jobs";

export const dynamic = "force-dynamic";

export default async function Jobs({ searchParams }: { searchParams: Promise<{ view?: string; repo?: string }> }) {
  await requireOwner();
  const { view, repo } = await searchParams;
  const [jobs, all] = await Promise.all([loadJobs(repo), repos()]);
  const multiRepo = new Set(jobs.map((j) => j.repo)).size > 1;
  const q = (v: string) => `/?view=${v}${repo ? `&repo=${encodeURIComponent(repo)}` : ""}`;

  return (
    <main>
      <AutoRefresh />
      <div className="row">
        <h1>Jobs</h1>
        <span className="spacer" />
        <form className="row">
          <input type="hidden" name="view" value={view ?? "board"} />
          <select name="repo" defaultValue={repo ?? ""} style={{ width: 220 }}>
            <option value="">All repositories</option>
            {all.map((r) => (
              <option key={`${r.owner}/${r.repo}`}>{`${r.owner}/${r.repo}`}</option>
            ))}
          </select>
          <button>Filter</button>
        </form>
        <span className="toggle">
          <Link className={view !== "list" ? "on" : ""} href={q("board")}>Board</Link>
          <Link className={view === "list" ? "on" : ""} href={q("list")}>List</Link>
        </span>
      </div>
      {jobs.length === 0 && <p className="muted">No factory jobs in the last 30 days. Label an issue `factory` or file one from New job.</p>}
      {view === "list" ? (
        <table>
          <thead>
            <tr><th>Issue</th><th>Stage</th><th>Harness</th><th>Runs on</th><th>Attempt</th><th>Spend</th><th>Updated</th></tr>
          </thead>
          <tbody>
            {[...jobs].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map((j) => (
              <tr key={j.key}>
                <td><Link prefetch={false} href={`/jobs/${j.repo}/${j.number}`}>{multiRepo ? `${j.repo}#${j.number}` : `#${j.number}`} {j.title}</Link></td>
                <td><StageBadge stage={j.stage} /></td>
                <td>{j.status ? `${j.status.harness} · ${j.status.model}` : "—"}</td>
                <td>{j.status?.executor ?? "—"}</td>
                <td>{j.status?.attempt ?? "—"}</td>
                <td>{money(j.spendUsd)}</td>
                <td className="muted">{ago(j.updatedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="board">
          {STAGES.map((stage) => {
            const here = jobs.filter((j) => j.stage === stage);
            if (!here.length && ["stopped", "done"].includes(stage)) return null;
            return (
              <section className="column" key={stage}>
                <h3>{stage} · {here.length}</h3>
                {here.map((j) => (
                  <Link className="card" key={j.key} prefetch={false} href={`/jobs/${j.repo}/${j.number}`}>
                    <div>{multiRepo ? `${j.repo}#${j.number}` : `#${j.number}`} {j.title}</div>
                    <div className="meta">
                      {j.status && <span>{j.status.harness} · {j.status.executor}</span>}
                      {j.status && j.status.attempt > 1 && <span>attempt {j.status.attempt}</span>}
                      <span>{money(j.spendUsd)}</span>
                      <span>{ago(j.updatedAt)}</span>
                    </div>
                  </Link>
                ))}
              </section>
            );
          })}
        </div>
      )}
    </main>
  );
}
