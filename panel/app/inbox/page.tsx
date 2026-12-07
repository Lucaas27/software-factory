import Link from "next/link";
import { AutoRefresh } from "@/components/auto-refresh";
import { ago } from "@/components/format";
import { answer, approveMerge, dismiss, retry } from "@/app/actions";
import { requireOwner } from "@/lib/auth";
import { settings as loadSettings } from "@/lib/github";
import { inbox, loadJobs } from "@/lib/jobs";

export const dynamic = "force-dynamic";

export default async function Inbox() {
  await requireOwner();
  const [jobs, settings] = await Promise.all([loadJobs(), loadSettings()]);
  const modes = Object.fromEntries(Object.entries(settings.repos).map(([k, v]) => [k, v.merge]));
  const items = inbox(jobs, modes);
  return (
    <main>
      <AutoRefresh />
      <h1>Needs you · {items.length}</h1>
      {items.length === 0 && <p className="muted">Nothing needs you right now.</p>}
      {items.map((item) => {
        const j = item.job;
        const hidden = (
          <>
            <input type="hidden" name="repo" value={j.repo} />
            <input type="hidden" name="number" value={j.number} />
          </>
        );
        return (
          <div className="box" key={`${item.kind}:${j.key}`}>
            <div className="row">
              <b>{item.kind === "question" ? "Question" : item.kind === "review" ? "Review" : "Failed"}</b>
              <Link prefetch={false} href={`/jobs/${j.repo}/${j.number}`}>{j.repo}#{j.number} {j.title}</Link>
              <span className="spacer" />
              <span className="muted">{ago(j.updatedAt)}</span>
            </div>
            {item.kind === "question" && (
              <form action={answer}>
                {hidden}
                <pre className="question">{item.question}</pre>
                <textarea name="answer" required placeholder="Your answer" />
                <p><button className="primary">Answer</button></p>
              </form>
            )}
            {item.kind === "review" && (
              <div className="row">
                <p>{item.reason} {j.status?.pr && <a href={`https://github.com/${j.repo}/pull/${j.status.pr}`}>Open PR #{j.status.pr}</a>}</p>
                <span className="spacer" />
                <form action={approveMerge}>{hidden}<button className="primary">Approve and merge</button></form>
                <Link className="button" href={`/jobs/${j.repo}/${j.number}`}>Request changes</Link>
              </div>
            )}
            {item.kind === "failure" && (
              <>
                <p>{item.reason}</p>
                <div className="row">
                  <form action={retry}>{hidden}<button className="primary">Retry</button></form>
                  <form action={dismiss}>{hidden}<button>Dismiss</button></form>
                </div>
              </>
            )}
          </div>
        );
      })}
    </main>
  );
}
