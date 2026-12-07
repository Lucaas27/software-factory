import { AutoRefresh } from "@/components/auto-refresh";
import { ago } from "@/components/format";
import { requireOwner } from "@/lib/auth";
import { control } from "@/lib/github";

export const dynamic = "force-dynamic";
const OFFLINE_AFTER_MS = 3 * 60_000;

export default async function Machines() {
  await requireOwner();
  const c = await control();
  const [beats, lease] = await Promise.all([c.heartbeats(), c.lease()]);
  return (
    <main>
      <AutoRefresh seconds={30} />
      <h1>Machines</h1>
      {beats.length === 0 && <p className="muted">No orchestrator has reported in yet.</p>}
      {beats.length > 0 && (
        <table>
          <thead><tr><th>Orchestrator</th><th>Placement</th><th>State</th><th>Jobs</th><th>Load</th><th>Version</th><th>Last seen</th></tr></thead>
          <tbody>
            {beats.map((b) => {
              const online = Date.now() - Date.parse(b.at) < OFFLINE_AFTER_MS;
              const leader = lease?.holder === b.name && Date.parse(lease.until) > Date.now();
              return (
                <tr key={b.name}>
                  <td>{b.name}</td>
                  <td>{b.placement === "host" ? "always-on host" : "machine"}</td>
                  <td>{online ? (leader ? "online · claiming" : "online · standby") : "offline"}</td>
                  <td>{b.inFlight} / {b.maxInFlight}</td>
                  <td>{b.load?.toFixed(2) ?? "—"}</td>
                  <td>{b.version}</td>
                  <td className="muted">{ago(b.at)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </main>
  );
}
