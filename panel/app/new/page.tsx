import { newJob } from "@/app/actions";
import { requireOwner } from "@/lib/auth";
import { repos } from "@/lib/jobs";

export const dynamic = "force-dynamic";

export default async function NewJob() {
  await requireOwner();
  const all = await repos();
  return (
    <main style={{ maxWidth: 760 }}>
      <h1>New job</h1>
      <p className="muted">Files a GitHub issue as you, labelled <code>factory</code>. Write it for a colleague who can't ask questions: what you want, and how you'll know it's done.</p>
      <form action={newJob} className="box">
        <label>Repository</label>
        <select name="repo" required>
          {all.map((r) => <option key={`${r.owner}/${r.repo}`}>{`${r.owner}/${r.repo}`}</option>)}
        </select>
        <label>Title</label>
        <input name="title" required maxLength={256} />
        <label>Description</label>
        <textarea name="description" rows={10} />
        <div className="row">
          <div style={{ flex: 1 }}>
            <label>Harness</label>
            <select name="harness" defaultValue="">
              <option value="">Default</option>
              <option value="claude">Claude Code</option>
              <option value="codex">Codex</option>
            </select>
          </div>
          <div style={{ flex: 1 }}>
            <label>Runs on</label>
            <select name="executor" defaultValue="">
              <option value="">Default</option>
              <option value="local">Orchestrator's machine</option>
              <option value="box">Upstash Box</option>
            </select>
          </div>
        </div>
        <label className="inline"><input type="checkbox" name="handover" /> Always hand the PR to me (never auto-merge)</label>
        <p><button className="primary">File job</button></p>
      </form>
    </main>
  );
}
