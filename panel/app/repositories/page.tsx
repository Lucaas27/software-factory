import { saveRepo } from "@/app/actions";
import { requireOwner } from "@/lib/auth";
import { appGitHub, control } from "@/lib/github";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

export default async function Repositories() {
  await requireOwner();
  const [all, settings] = await Promise.all([appGitHub().repos(), control().settings()]);
  return (
    <main>
      <div className="row">
        <h1>Repositories</h1>
        <span className="spacer" />
        <a className="button" href={`https://github.com/apps/${env().GITHUB_APP_SLUG}/installations/new`}>Grant access to more repositories</a>
      </div>
      <p className="muted">Repositories the factory&apos;s GitHub App can reach. Labels on an issue beat these defaults, which beat Settings.</p>
      {all.map((r) => {
        const name = `${r.owner}/${r.repo}`;
        const s = settings.repos[name];
        return (
          <form key={name} action={saveRepo} className="box">
            <input type="hidden" name="repo" value={name} />
            <div className="row">
              <b>{name}</b>
              <label className="inline"><input type="checkbox" name="enabled" defaultChecked={s?.enabled !== false} /> Enabled</label>
              <span className="spacer" />
              <button>Save</button>
            </div>
            <div className="row">
              <div style={{ flex: 1 }}>
                <label>Merging</label>
                <select name="merge" defaultValue={s?.merge ?? "off"}>
                  <option value="off">Off: always hand over</option>
                  <option value="trial">Trial: hand over, record what it would do</option>
                  <option value="confident">Merge when confident</option>
                </select>
              </div>
              <div style={{ flex: 1 }}>
                <label>Harness</label>
                <select name="harness" defaultValue={s?.harness ?? ""}>
                  <option value="">Settings default</option>
                  <option value="claude">Claude Code</option>
                  <option value="codex">Codex</option>
                </select>
              </div>
              <div style={{ flex: 1 }}>
                <label>Runs on</label>
                <select name="executor" defaultValue={s?.executor ?? ""}>
                  <option value="">Settings default</option>
                  <option value="local">Orchestrator&apos;s machine</option>
                  <option value="box">Upstash Box</option>
                </select>
              </div>
            </div>
            <label className="inline"><input type="checkbox" name="requireBugbot" defaultChecked={s?.requireBugbot ?? false} /> Require Bugbot review before merging</label>
          </form>
        );
      })}
    </main>
  );
}
