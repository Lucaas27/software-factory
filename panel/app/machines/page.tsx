import { buildVersion } from "@factory/shared";
import { AutoRefresh } from "@/components/auto-refresh";
import { ago } from "@/components/panel/format";
import { PanelFooter, PanelHeader } from "@/components/panel/header";
import { ClaimMachine } from "@/components/claim-machine";
import { PauseMachine } from "@/components/pause-machine";
import { UpdateMachines } from "@/components/update-machines";
import { Badge } from "@/components/ui/badge";
import { requireOwner } from "@/lib/auth";
import { bundleBuild } from "@/lib/build";
import { config } from "@/lib/config";
import { effectiveClaimer } from "@/lib/claimer";
import { setClaimer, setMachinePaused, updateMachines } from "@/app/actions";
import { attentionReason, machineRows } from "@/lib/machines";
import { loadJobs } from "@/lib/jobs";
import { settings as loadSettings } from "@/lib/github";
import { stalls } from "@/lib/stalled";
import { StalledBanner } from "@/components/stalled-banner";
import { currentLease, heartbeats } from "@/lib/runtime-control";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";
const OFFLINE_AFTER_MS = 3 * 60_000;

export default async function Machines() {
  await requireOwner();
  const panelConfig = await config({ fresh: true });
  const [allBeats, lease, jobs, settings] = await Promise.all([heartbeats(panelConfig.machines.map((m) => m.name)), currentLease(), loadJobs(), loadSettings()]);
  const now = Date.now();
  // Only machines still joined in Settings; a removed one's last heartbeat stays in the cache.
  const rows = machineRows(panelConfig.machines, allBeats);
  const beats = rows.flatMap((r) => (r.beat ? [r.beat] : []));
  // The machine that claims new jobs right now: the chosen one while it is online, else whichever holds the lease.
  const chosenNow = effectiveClaimer(panelConfig, allBeats, now);
  const stalled = stalls({ beats: allBeats, jobs, lease, queuePaused: settings.queuePaused, pausedRepos: Object.entries(settings.repos).filter(([, r]) => r.paused).map(([name]) => name), now });
  const build = bundleBuild();
  const latest = build ? buildVersion(build) : null;
  // Only machines installed from the panel run a build they can replace; Docker and source runs can't.
  const updatable = (version: string) => version.startsWith("build ");
  const outdated = beats.filter((b) => now - Date.parse(b.at) < OFFLINE_AFTER_MS && latest && updatable(b.version) && b.version !== latest);
  return (
    <>
      <AutoRefresh seconds={outdated.length > 0 ? 10 : 30} />
      <PanelHeader
        title="Machines"
        actions={
<UpdateMachines outdated={outdated.length} update={updateMachines} />
        }
      />
      <p className="border-b px-4 py-3 text-muted-foreground md:px-5">
        Machines joined from this panel update themselves to its latest orchestrator when they have no job running, or after ten minutes if one keeps running.{" "}
        {outdated.length > 0
          ? `${outdated.length === 1 ? "One machine is" : `${outdated.length} machines are`} on an older build. Update now updates ${outdated.length === 1 ? "it" : "them"} within a minute, even mid-job; running agents carry on.`
          : "Every online machine is up to date."}
      </p>
      <StalledBanner stalls={stalled} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {rows.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-1 p-8 text-center">
            <p className="font-medium">No machine is joined</p>
            <p className="text-muted-foreground">Create a join command in Settings and run it on your computer or a host.</p>
          </div>
        ) : (
          <div className="@container">
            <div className="sticky top-0 z-10 flex h-8 items-center gap-4 border-b bg-muted/72 px-4 text-xs text-muted-foreground backdrop-blur md:px-5">
              <span className="w-2 shrink-0" />
              <span className="min-w-0 flex-1">Machine</span>
              <span className="w-20 shrink-0">Role</span>
              <span className="w-24 shrink-0">Jobs running</span>
              <span className="hidden w-20 shrink-0 @lg:block" title="Load average over the last minute">Load</span>
              <span className="hidden w-32 shrink-0 @2xl:block">Orchestrator</span>
              <span className="w-20 shrink-0 text-right">Last seen</span>
              <span className="w-56 shrink-0" />
            </div>
            <ul className="divide-y">
              {rows.map(({ machine, beat: b }) => {
                const online = !!b && now - Date.parse(b.at) < OFFLINE_AFTER_MS;
                const paused = machine.paused === true;
                const attention = attentionReason(b, now);
                const leader = online && !paused && lease?.holder === machine.name && Date.parse(lease.until) > now;
                return (
                  <li key={machine.name} className="flex items-center gap-4 px-4 py-3 md:px-5">
                    <span className={cn("size-2 shrink-0 rounded-full", online ? "bg-success" : "bg-faint")} />
                    <span className="min-w-0 flex-1 truncate">
                      <span className="font-medium">{machine.name}</span>
                      <span className="ms-2 text-xs text-muted-foreground">{machine.placement === "host" ? "always-on host" : "computer"}</span>
                      {panelConfig.claimer === machine.name && (
                        <Badge variant={chosenNow === machine.name ? "info" : "warning"} size="sm" className="ms-2" title={chosenNow === machine.name ? "Chosen to claim new jobs" : "Chosen, but offline or paused: other machines claim until it is back"}>
                          Chosen
                        </Badge>
                      )}
                      {online && attention && (
                        <Badge variant="warning" size="sm" className="ms-2" title={attention}>
                          Needs attention
                        </Badge>
                      )}
                    </span>
                    <span className="w-20 shrink-0">
                      <Badge variant={paused ? "warning" : online ? (leader ? "info" : "secondary") : "outline"} size="sm" title={paused ? "Paused: claims no new jobs, finishes the ones it runs" : leader ? "Holds the lease: claims new issues" : online ? "Runs jobs, another machine claims" : undefined}>
                        {!b ? "not started" : !online ? "offline" : paused ? "Paused" : leader ? "claiming" : "standby"}
                      </Badge>
                    </span>
                    <span className="w-24 shrink-0 text-xs text-muted-foreground tabular-nums">{b ? `${b.inFlight} of ${b.maxInFlight}` : "—"}</span>
                    <span className="hidden w-20 shrink-0 text-xs text-muted-foreground tabular-nums @lg:block">{b?.load?.toFixed(2) ?? "—"}</span>
                    <span className="hidden w-32 shrink-0 text-xs @2xl:block">
                      {!b ? (
                        <span className="text-faint">—</span>
                      ) : !updatable(b.version) ? (
                        <span className="font-mono text-faint">{b.version}</span>
                      ) : b.version === latest ? (
                        <span className="text-success">Up to date</span>
                      ) : (
                        <span className="text-warning" title={`${b.version}, latest ${latest ?? "unknown"}`}>
                          {online ? "Update pending" : "Out of date"}
                        </span>
                      )}
                    </span>
                    <span className="w-20 shrink-0 text-right text-xs text-faint tabular-nums">{b ? ago(b.at) : "never"}</span>
                    <span className="w-56 shrink-0 text-right">
                      <span className="flex justify-end gap-1.5">
                        <ClaimMachine
                          chosen={panelConfig.claimer === machine.name}
                          disabled={paused || (!online && panelConfig.claimer !== machine.name)}
                          title={paused ? "Resume this machine to let it claim" : !online ? "This machine is offline" : "Only this machine claims new jobs while it is online"}
                          name={machine.name}
                          set={setClaimer}
                        />
                        <PauseMachine name={machine.name} paused={paused} reported={b?.paused === true} online={online} set={setMachinePaused} />
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
      <PanelFooter summary={`${beats.filter((b) => now - Date.parse(b.at) < OFFLINE_AFTER_MS).length} online`} />
    </>
  );
}
