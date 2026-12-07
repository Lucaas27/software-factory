import { buildVersion } from "@factory/shared";
import { updateMachines } from "@/app/actions";
import { AutoRefresh } from "@/components/auto-refresh";
import { ago } from "@/components/panel/format";
import { PanelFooter, PanelHeader } from "@/components/panel/header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { requireOwner } from "@/lib/auth";
import { bundleBuild } from "@/lib/build";
import { control } from "@/lib/github";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";
const OFFLINE_AFTER_MS = 3 * 60_000;

export default async function Machines() {
  await requireOwner();
  const c = await control();
  const [beats, lease] = await Promise.all([c.heartbeats(), c.lease()]);
  const now = Date.now();
  const build = bundleBuild();
  const latest = build ? buildVersion(build) : null;
  // Only machines installed from the panel run a build they can replace; Docker and source runs can't.
  const updatable = (version: string) => version.startsWith("build ");
  const outdated = beats.filter((b) => now - Date.parse(b.at) < OFFLINE_AFTER_MS && latest && updatable(b.version) && b.version !== latest);
  return (
    <>
      <AutoRefresh seconds={30} />
      <PanelHeader
        title="Machines"
        actions={
          outdated.length > 0 && (
            <form action={updateMachines}>
              <Button type="submit" size="sm">
                Update now
              </Button>
            </form>
          )
        }
      />
      <p className="border-b px-4 py-3 text-muted-foreground md:px-5">
        Machines joined from this panel update themselves to its latest orchestrator when they have no job running.{" "}
        {outdated.length > 0
          ? `${outdated.length === 1 ? "One machine is" : `${outdated.length} machines are`} on an older build. Update now updates ${outdated.length === 1 ? "it" : "them"} within a minute, even mid-job; running agents carry on.`
          : "Every online machine is up to date."}
      </p>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {beats.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-1 p-8 text-center">
            <p className="font-medium">No orchestrator has reported in yet</p>
            <p className="text-muted-foreground">Create a join command in Settings and run it on your computer or a host.</p>
          </div>
        ) : (
          <ul className="divide-y">
            {beats.map((b) => {
              const online = now - Date.parse(b.at) < OFFLINE_AFTER_MS;
              const leader = online && lease?.holder === b.name && Date.parse(lease.until) > now;
              return (
                <li key={b.name} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 md:px-5">
                  <span className={cn("size-2 shrink-0 rounded-full", online ? "bg-success" : "bg-faint")} />
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">{b.name}</span>
                    <span className="ms-2 text-xs text-muted-foreground">{b.placement === "host" ? "always-on host" : "computer"}</span>
                  </span>
                  <Badge variant={online ? (leader ? "info" : "secondary") : "outline"} size="sm">
                    {online ? (leader ? "claiming" : "standby") : "offline"}
                  </Badge>
                  <span className="w-24 text-xs text-muted-foreground tabular-nums">
                    {b.inFlight} of {b.maxInFlight} jobs
                  </span>
                  <span className="hidden w-20 text-xs text-muted-foreground tabular-nums sm:block">load {b.load?.toFixed(2) ?? "—"}</span>
                  <span className="hidden w-36 text-xs md:block">
                    {!updatable(b.version) ? (
                      <span className="font-mono text-faint">{b.version}</span>
                    ) : b.version === latest ? (
                      <span className="text-success">Up to date</span>
                    ) : (
                      <span className="text-warning" title={`${b.version}, latest ${latest ?? "unknown"}`}>
                        {online ? "Update pending" : "Out of date"}
                      </span>
                    )}
                  </span>
                  <span className="w-20 text-right text-xs text-faint tabular-nums">{ago(b.at)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <PanelFooter summary={`${beats.filter((b) => now - Date.parse(b.at) < OFFLINE_AFTER_MS).length} online`} />
    </>
  );
}
