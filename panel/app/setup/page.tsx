import { CheckIcon } from "lucide-react";
import Link from "next/link";
import { Connections } from "@/components/connections";
import { AuthCard } from "@/components/panel/auth-card";
import { Code } from "@/components/panel/form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { currentSession } from "@/lib/auth";
import { config, owners } from "@/lib/config";
import { appGitHub } from "@/lib/github";
import { heartbeats } from "@/lib/runtime-control";
import { usingBlob, usingSupabase } from "@/lib/store";

export const dynamic = "force-dynamic";

const Step = ({ n, title, done, children }: { n: number; title: string; done: boolean; children?: React.ReactNode }) => (
  <div className="flex gap-3">
    <span className={done ? "flex size-6 shrink-0 items-center justify-center rounded-full bg-success text-xs text-white" : "flex size-6 shrink-0 items-center justify-center rounded-full border text-xs text-muted-foreground"}>
      {done ? <CheckIcon className="size-3.5" /> : n}
    </span>
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      <div className="flex items-center gap-2 font-medium">
        {title}
        {done && <Badge variant="success" size="sm">done</Badge>}
      </div>
      {children}
    </div>
  </div>
);

export default async function Setup() {
  const c = await config();
  const ownerList = owners();

  if (!ownerList.length) {
    return (
      <AuthCard title="Set up your software factory">
        <p>Set the environment variable <Code>FACTORY_OWNER_LOGINS</Code> to your GitHub login, then redeploy (or restart <Code>bun run panel</Code>).</p>
      </AuthCard>
    );
  }

  if (!c.app?.installation_id) {
    return (
      <AuthCard title="Set up your software factory" wide>
        <p className="text-muted-foreground">Owner: {ownerList.join(", ")} · settings are kept in {usingSupabase() ? "this project's Supabase database" : usingBlob() ? "this project's private Vercel Blob store" : "~/.config/software-factory/panel.json"}.</p>
        <Step n={1} title="Create the GitHub App" done={Boolean(c.app)}>
          <p className="text-muted-foreground">The factory reads issues and opens pull requests as its own GitHub App, and you sign in to this panel with it. GitHub asks you to confirm, then to pick the repositories the factory may work in.</p>
          {!c.app && (
            <form action="/api/setup/manifest" method="post">
              <Button type="submit">Create the App on GitHub</Button>
            </form>
          )}
        </Step>
        <Step n={2} title="Install it on your repositories" done={false}>
          {c.app && (
            <div>
              <Button render={<a href={`https://github.com/apps/${c.app.slug}/installations/new`} />}>Choose repositories</Button>
            </div>
          )}
        </Step>
      </AuthCard>
    );
  }

  const session = await currentSession();
  if (!session) {
    return (
      <AuthCard title="Almost there">
        <p className="text-muted-foreground">Sign in with GitHub to finish setting up.</p>
        <Button render={<a href="/api/auth/login?next=/setup" />}>Sign in with GitHub</Button>
      </AuthCard>
    );
  }

  const repos = await (await appGitHub()).repos();
  const beats = await heartbeats(c.machines.map((m) => m.name));
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-4 md:p-6">
      <h1 className="text-lg font-semibold">Set up your software factory</h1>
      <Step n={1} title="GitHub App created and installed" done>
        <p className="text-muted-foreground">{c.app.slug} can reach {repos.length} {repos.length === 1 ? "repository" : "repositories"}.</p>
      </Step>
      <Step n={2} title="Connect everything" done={c.machines.length > 0}>
        <p className="text-muted-foreground">You can change all of this later in Settings.</p>
      </Step>
      <div className="flex flex-col divide-y rounded-2xl border p-4 md:p-6">
        <Connections config={c} showReset={false} />
      </div>
      <Step n={3} title="Orchestrator online" done={beats.length > 0}>
        {beats.length ? (
          <p>{beats.map((b) => b.name).join(", ")} reported in. You&apos;re ready: label an issue <Code>factory</Code>, or file one from <Link className="underline underline-offset-2" href="/new">New job</Link>.</p>
        ) : (
          <p className="text-muted-foreground">Waiting for an orchestrator to join. Create a join command above and run it.</p>
        )}
      </Step>
      <div>
        <Button render={<a href="/" />}>Go to the panel</Button>
      </div>
    </div>
    </div>
  );
}
