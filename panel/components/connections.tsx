import { removeMachine, resetApp, saveBoxKey, saveClaudeToken } from "@/app/setup-actions";
import { TestBoxKey } from "@/components/test-box-key";
import { JoinCommand } from "@/components/join-command";
import { Code, FormField } from "@/components/panel/form";
import { SettingsSection } from "@/components/panel/settings-section";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { PanelConfig } from "@/lib/config";

function Secret({ id, label, help, set, action }: { id: string; label: string; help: React.ReactNode; set: boolean; action: (f: FormData) => Promise<void> }) {
  return (
    <form action={action} className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        <Badge variant={set ? "success" : "outline"} size="sm">
          {set ? "set" : "not set"}
        </Badge>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input id={id} name="value" type="password" autoComplete="off" placeholder={set ? "Paste a new value to replace it" : "Paste the value"} className="min-w-0 flex-1" />
        {set && (
          <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <input type="checkbox" name="clear" className="accent-primary" /> Clear
          </label>
        )}
        <Button type="submit" variant="outline">
          Save
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{help}</p>
    </form>
  );
}

/** The connection settings, shared by the setup wizard and Settings. */
export function Connections({ config, showReset }: { config: PanelConfig; showReset: boolean }) {
  return (
    <>
      <SettingsSection id="secrets" title="Credentials" description="Sealed in the panel's private store and handed to joined orchestrators. Never shown again once saved.">
        <div className="flex flex-col gap-6">
          <Secret
            id="claude-token"
            label="Claude token"
            set={Boolean(config.claudeToken)}
            action={saveClaudeToken}
            help={
              <>
                From <Code>claude setup-token</Code>. Joined orchestrators pick it up within five minutes, so jobs run on your Claude subscription. Leave it unset to have each machine use its own Claude login.
              </>
            }
          />
          <div className="flex flex-col gap-2">
            <Secret
              id="box-key"
              label="Upstash Box API key"
              set={Boolean(config.boxApiKey)}
              action={saveBoxKey}
              help="From the Upstash console, Box → API keys. Orchestrators send a job's agent to a Box when its repository, its label or Settings says so; the orchestrator itself stays on your machine or host. Needed only for those jobs."
            />
            {config.boxApiKey && <TestBoxKey />}
          </div>
        </div>
      </SettingsSection>

      <SettingsSection id="orchestrators" title="Orchestrators" description="The orchestrator claims issues and runs the agents. Run it on your computer, on an always-on host, or both: one claims at a time, the other stands by.">
        <div className="flex flex-col gap-4">
          <JoinCommand />
          {config.machines.length > 0 && (
            <div className="flex flex-col gap-2">
              <p className="text-xs text-muted-foreground">Joined orchestrators pick up changes to these settings within five minutes. Removing one stops it at its next sync; its jobs wait for it to join again, or retry them from the job page.</p>
              <ul className="divide-y rounded-lg border">
                {config.machines.map((m) => (
                  <li key={m.id}>
                    <form action={removeMachine} className="flex items-center gap-3 px-3 py-2">
                      <input type="hidden" name="id" value={m.id} />
                      <span className="min-w-0 flex-1">
                        <span className="font-medium">{m.name}</span>{" "}
                        <span className="text-xs text-muted-foreground">
                          {m.placement === "host" ? "always-on host" : "computer"} · joined {new Date(m.joinedAt).toISOString().slice(0, 10)}
                        </span>
                      </span>
                      <Button type="submit" variant="destructive-outline" size="sm">
                        Remove
                      </Button>
                    </form>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </SettingsSection>

      {showReset && config.app && (
        <SettingsSection
          id="app"
          title="GitHub App"
          description={
            <>
              Connected as{" "}
              <a className="underline underline-offset-2" href={`https://github.com/apps/${config.app.slug}`}>
                {config.app.slug}
              </a>
              .
            </>
          }
        >
          <form action={resetApp} className="flex flex-col gap-3">
            <p className="text-sm">
              <a className="underline underline-offset-2" href={`https://github.com/apps/${config.app.slug}/installations/new`}>
                Change which repositories it can reach
              </a>
              . To start over with a new App, type <Code>reset</Code> below. Orchestrators need to join again afterwards.
            </p>
            <FormField label="Type reset to confirm" htmlFor="confirm">
              <div className="flex gap-2">
                <Input id="confirm" name="confirm" placeholder="reset" className="max-w-40" />
                <Button type="submit" variant="destructive-outline">
                  Forget this App
                </Button>
              </div>
            </FormField>
          </form>
        </SettingsSection>
      )}
    </>
  );
}
