import Link from "next/link";
import { Connections } from "@/components/connections";
import { currentSession } from "@/lib/auth";
import { config, owners } from "@/lib/config";
import { appGitHub, control } from "@/lib/github";
import { usingBlob } from "@/lib/store";

export const dynamic = "force-dynamic";

const Step = ({ n, title, done, children }: { n: number; title: string; done: boolean; children?: React.ReactNode }) => (
  <div className="box">
    <div className="row">
      <b>{n}. {title}</b>
      {done && <span className="stage stage-done">done</span>}
    </div>
    {children}
  </div>
);

export default async function Setup() {
  const c = await config();
  const ownerList = owners();

  if (!ownerList.length) {
    return (
      <main style={{ maxWidth: 760 }}>
        <h1>Set up your software factory</h1>
        <div className="box">
          <p>Set the environment variable <code>FACTORY_OWNER_LOGINS</code> to your GitHub login, then redeploy (or restart <code>bun run panel</code>).</p>
        </div>
      </main>
    );
  }

  if (!c.app?.installation_id) {
    return (
      <main style={{ maxWidth: 760 }}>
        <h1>Set up your software factory</h1>
        <p className="muted">Owner: {ownerList.join(", ")} · settings are kept in {usingBlob() ? "this project's private Vercel Blob store" : "~/.config/software-factory/panel.json"}.</p>
        <Step n={1} title="Create the GitHub App" done={Boolean(c.app)}>
          <p className="muted">The factory reads issues and opens pull requests as its own GitHub App, and you sign in to this panel with it. GitHub asks you to confirm, then to pick the repositories the factory may work in.</p>
          {!c.app && (
            <form action="/api/setup/manifest" method="post">
              <button className="primary">Create the App on GitHub</button>
            </form>
          )}
        </Step>
        <Step n={2} title="Install it on your repositories" done={false}>
          {c.app && <a className="button primary" href={`https://github.com/apps/${c.app.slug}/installations/new`}>Choose repositories</a>}
        </Step>
      </main>
    );
  }

  const session = await currentSession();
  if (!session) {
    return (
      <main className="login">
        <h1>Almost there</h1>
        <p>Sign in with GitHub to finish setting up.</p>
        <a className="button primary" href="/api/auth/login?next=/setup">Sign in with GitHub</a>
      </main>
    );
  }

  const repos = await (await appGitHub()).repos();
  const beats = c.controlRepo ? await (await control()).heartbeats().catch(() => []) : [];
  return (
    <main style={{ maxWidth: 860 }}>
      <h1>Set up your software factory</h1>
      <Step n={1} title="GitHub App created and installed" done>
        <p className="muted">{c.app.slug} can reach {repos.length} {repos.length === 1 ? "repository" : "repositories"}.</p>
      </Step>
      <Step n={2} title="Connect everything" done={Boolean(c.controlRepo)}>
        <p className="muted">You can change all of this later in Settings.</p>
      </Step>
      <Connections config={c} repos={repos} showReset={false} />
      <Step n={3} title="Orchestrator online" done={beats.length > 0}>
        {beats.length ? (
          <p>{beats.map((b) => b.name).join(", ")} reported in. You&apos;re ready: label an issue <code>factory</code>, or file one from <Link href="/new">New job</Link>.</p>
        ) : (
          <p className="muted">Waiting for an orchestrator to join. Create a join command above and run it.</p>
        )}
      </Step>
      {c.controlRepo && <p><a className="button primary" href="/">Go to the panel</a></p>}
    </main>
  );
}
