import { sendToMachine } from "@/app/actions";
import { NativeSelect } from "@/components/panel/native-select";
import { SubmitButton } from "@/components/submit-button";

export type MachineChoice = { name: string; state: "online" | "paused" | "offline" };

/**
 * Job page › Machine: where the job runs, and a send back to another machine. Offline and paused
 * machines are listed but can't be chosen, so a send back always lands on one that can run it.
 */
export function MachineForm({ hidden, running, pinned, machines }: { hidden: React.ReactNode; running: string | null; pinned: string | null; machines: MachineChoice[] }) {
  return (
    <form action={sendToMachine} className="flex flex-col gap-2">
      {hidden}
      <p className="text-xs text-muted-foreground">
        {running ? `Running on ${running}.` : "Not running yet."}
        {pinned ? ` Pinned to ${pinned}, which claims it next.` : ""}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <NativeSelect name="machine" defaultValue={pinned ?? ""} aria-label="Machine to run this job on" size="sm" className="w-auto min-w-48">
          <option value="">Any free machine</option>
          {machines.map((m) => (
            <option key={m.name} value={m.name} disabled={m.state !== "online"}>
              {m.state === "online" ? m.name : `${m.name} (${m.state})`}
            </option>
          ))}
        </NativeSelect>
        <SubmitButton variant="outline" size="sm" title="Stop the run here if it's running, and send the job to the chosen machine">
          Send back
        </SubmitButton>
      </div>
    </form>
  );
}
