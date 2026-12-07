import { JoinCommand } from "@/components/join-command";
import { removeMachine, resetApp, saveBoxKey, saveClaudeToken, saveControlRepo, saveOrchestratorUrl } from "@/app/setup-actions";
import type { PanelConfig } from "@/lib/config";
import type { RepoRef } from "@factory/orchestrator/github/port";

const Secret = ({ name, label, help, set, action }: { name: string; label: string; help: React.ReactNode; set: boolean; action: (f: FormData) => Promise<void> }) => (
  <form action={action} className="box">
    <div className="row">
      <b>{label}</b>
      <span className={set ? "stage stage-done" : "stage"}>{set ? "set" : "not set"}</span>
    </div>
    <p className="muted">{help}</p>
    <div className="row">
      <input name="value" type="password" autoComplete="off" placeholder={set ? "Paste a new value to replace it" : "Paste the value"} style={{ flex: 1 }} aria-label={name} />
      {set && <label className="inline"><input type="checkbox" name="clear" /> Clear</label>}
      <button>Save</button>
    </div>
  </form>
);

/** The connection settings, shared by the setup wizard and Settings. */
export function Connections({ config, repos, showReset }: { config: PanelConfig; repos: RepoRef[]; showReset: boolean }) {
  return (
    <>
      <form action={saveControlRepo} className="box">
        <b>Control repository</b>
        <p className="muted">Holds the pinned &ldquo;Factory control&rdquo; issue with settings and heartbeats. Pick any repo the App can reach; this factory&apos;s own repo is a good choice.</p>
        <div className="row">
          <select name="controlRepo" defaultValue={config.controlRepo ?? ""} style={{ flex: 1 }} required>
            <option value="" disabled>Choose a repository</option>
            {repos.map((r) => <option key={`${r.owner}/${r.repo}`}>{`${r.owner}/${r.repo}`}</option>)}
          </select>
          <button>Save</button>
        </div>
      </form>

      <Secret name="claude" label="Claude token" set={Boolean(config.claudeToken)} action={saveClaudeToken}
        help={<>From <code>claude setup-token</code>. Joined orchestrators pick it up within five minutes, so jobs run on your Claude subscription. Leave it unset to have each machine use its own Claude login.</>} />

      <Secret name="box" label="Upstash Box API key" set={Boolean(config.boxApiKey)} action={saveBoxKey}
        help={<>From the Upstash console, Box → API keys. Needed only for jobs that run in a Box.</>} />

      <form action={saveOrchestratorUrl} className="box">
        <b>Always-on orchestrator URL</b>
        <p className="muted">Optional. When an orchestrator runs on a public host, GitHub&apos;s webhooks go to it for instant pickup. Empty means polling every minute.</p>
        <div className="row">
          <input name="orchestratorUrl" type="url" placeholder="https://factory.example.com" defaultValue={config.orchestratorUrl ?? ""} style={{ flex: 1 }} />
          <button>Save</button>
        </div>
      </form>

      <div className="box">
        <b>Add an orchestrator</b>
        <p className="muted">The orchestrator claims issues and runs the agents. Run it on your computer, on an always-on host, or both (one claims at a time; the other stands by).</p>
        <JoinCommand />
        {config.machines.length > 0 && (
          <>
            <p className="muted">Joined orchestrators. They pick up changes to these settings within five minutes. Removing one stops it at its next sync.</p>
            {config.machines.map((m) => (
              <form key={m.id} action={removeMachine} className="row">
                <input type="hidden" name="id" value={m.id} />
                <span style={{ flex: 1 }}>
                  <b>{m.name}</b> <span className="muted">{m.placement === "host" ? "always-on host" : "computer"}, joined {new Date(m.joinedAt).toISOString().slice(0, 10)}</span>
                </span>
                <button className="danger">Remove</button>
              </form>
            ))}
          </>
        )}
      </div>

      {showReset && config.app && (
        <form action={resetApp} className="box">
          <b>GitHub App</b>
          <p className="muted">
            Connected as <a href={`https://github.com/apps/${config.app.slug}`}>{config.app.slug}</a>.{" "}
            <a href={`https://github.com/apps/${config.app.slug}/installations/new`}>Change which repositories it can reach</a>.
            To start over with a new App, type <code>reset</code> below. Orchestrators need to join again afterwards.
          </p>
          <div className="row">
            <input name="confirm" placeholder="reset" style={{ width: 160 }} />
            <button className="danger">Forget this App</button>
          </div>
        </form>
      )}
    </>
  );
}
