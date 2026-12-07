import { saveSettings } from "@/app/actions";
import { requireOwner } from "@/lib/auth";
import { Connections } from "@/components/connections";
import { config } from "@/lib/config";
import { installedRepos, settings as loadSettings } from "@/lib/github";

export const dynamic = "force-dynamic";

export default async function Settings() {
  await requireOwner();
  const [cfg, repos] = await Promise.all([config(), installedRepos()]);
  const s = cfg.controlRepo ? await loadSettings() : { models: {} as { claude?: string; codex?: string }, harness: undefined, executor: undefined, maxInFlight: undefined as number | undefined, repos: {} };
  return (
    <main style={{ maxWidth: 760 }}>
      <h1>Settings</h1>
      <h2>Defaults</h2>
      <p className="muted">Defaults for new jobs. Empty fields use the orchestrator&apos;s config. Stored in the pinned Factory control issue.</p>
      <form action={saveSettings} className="box">
        <label>Harness</label>
        <select name="harness" defaultValue={s.harness ?? ""}>
          <option value="">Orchestrator default</option>
          <option value="claude">Claude Code</option>
          <option value="codex">Codex</option>
        </select>
        <label>Run jobs on</label>
        <select name="executor" defaultValue={s.executor ?? ""}>
          <option value="">Orchestrator default</option>
          <option value="local">The orchestrator&apos;s machine</option>
          <option value="box">Upstash Box</option>
        </select>
        <label>Jobs at once</label>
        <input name="maxInFlight" type="number" min={1} max={32} defaultValue={s.maxInFlight ?? ""} placeholder="Orchestrator default (4)" />
        <p className="muted">How many issues each orchestrator works on at the same time. Fewer means slower progress but less of your Claude usage at once. Running jobs aren&apos;t stopped when you lower it.</p>
        <label>Claude Code model</label>
        <input name="claudeModel" defaultValue={s.models.claude ?? ""} placeholder="claude-opus-5-5" />
        <label>Codex model</label>
        <input name="codexModel" defaultValue={s.models.codex ?? ""} placeholder="gpt-5.5-codex" />
        <p><button className="primary">Save</button></p>
      </form>
      <h2>Connections</h2>
      <Connections config={cfg} repos={repos} showReset />
    </main>
  );
}
