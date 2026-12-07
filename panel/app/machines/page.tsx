import { AutoRefresh } from "@/components/auto-refresh";
import { ago } from "@/components/panel/format";
import { PanelFooter, PanelHeader } from "@/components/panel/header";
import { Badge } from "@/components/ui/badge";
import { requireOwner } from "@/lib/auth";
import { control } from "@/lib/github";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";
const OFFLINE_AFTER_MS = 3 * 60_000;

export default async function Machines() {
  await requireOwner();
  const c = await control();
  const [beats, lease] = await Promise.all([c.heartbeats(), c.lease()]);
  const now = Date.now();
  return (
    <>
      <AutoRefresh seconds={30} />
      <PanelHeader title="Machines" />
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
                  <span className="hidden w-20 font-mono text-xs text-faint md:block">{b.version}</span>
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
