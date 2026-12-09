import { z } from "zod";
import { LEASE_MS, settingsSchema, type ActivityLine, type ControlPort, type Heartbeat, type Settings } from "./control";
import { call } from "./join";

// A joined orchestrator keeps its settings, heartbeat and claim lease in the panel, which stores
// settings with the rest of its config and the rest in its runtime cache. No GitHub calls.

const SETTINGS_MS = 60_000;

export class PanelControl implements ControlPort {
  private cached: { at: number; value: Settings; machines: string[]; paused: boolean; claimer: string | null } | null = null;
  private held: { holder: string; until: number } | null = null;

  constructor(
    private readonly panel: string,
    private readonly machineKey: string,
  ) {}

  private url = () => `${this.panel}/api/orchestrator/control`;
  private headers = (json = false) => ({ authorization: `Bearer ${this.machineKey}`, ...(json ? { "content-type": "application/json" } : {}) });
  private post = (body: unknown) => call(this.url(), { method: "POST", headers: this.headers(true), body: JSON.stringify(body) });

  /** Settings change only from the panel, which wakes every machine when they do; a short cache saves a request per tick. */
  private async read() {
    if (this.cached && Date.now() - this.cached.at < SETTINGS_MS) return this.cached;
    return this.fetch();
  }

  private async fetch() {
    const body = z.object({ settings: settingsSchema, machines: z.array(z.string()).default([]), paused: z.boolean().default(false), claimer: z.string().nullable().default(null) }).parse(await call(this.url(), { headers: this.headers() }));
    this.cached = { at: Date.now(), value: body.settings, machines: body.machines, paused: body.paused, claimer: body.claimer };
    return this.cached;
  }

  async settings(): Promise<Settings> {
    return (await this.read()).value;
  }

  /** Machines still joined in the panel; a job claimed by any other was left by a removed machine. */
  async machines(): Promise<string[]> {
    return (await this.read()).machines;
  }

  /** Asks the panel to save each job's spend to its history now. Resolves to whether it was saved (only with Supabase). */
  async recordSpend(): Promise<boolean> {
    return z.object({ ok: z.boolean(), saved: z.boolean() }).parse(await this.post({ spend: true })).saved;
  }

  /** The machine the owner chose to claim new jobs, when it is online and not paused; null means any free machine may claim. */
  async claimer(): Promise<string | null> {
    return (await this.read()).claimer;
  }

  /** Whether the owner paused this machine in the panel; read with the settings, so it follows a wake within seconds. */
  async paused(): Promise<boolean> {
    // Read from the panel every tick, not from the cache: a pause saved within the cache's window must stop this tick's claims and lease.
    return (await this.fetch()).paused;
  }

  /** Whether the queue is paused, read from the panel now: a pause saved during a long tick must stop the claims that follow. */
  async queuePaused(): Promise<boolean> {
    return z.object({ settings: settingsSchema }).parse(await call(this.url(), { headers: this.headers() })).settings.queuePaused;
  }

  /** Whether the owner paused this repo's queue, read from the panel now, for the same reason as queuePaused. */
  async repoPaused(repo: string): Promise<boolean> {
    const { settings } = z.object({ settings: settingsSchema }).parse(await call(this.url(), { headers: this.headers() }));
    return settings.repos[repo]?.paused === true;
  }

  /** Forget cached settings, so the next tick reads them fresh (after a wake). */
  refresh() {
    this.cached = null;
  }

  async beat(hb: Heartbeat) {
    await this.post({ beat: hb });
  }

  async activity(job: string, attempt: number, lines: ActivityLine[]) {
    await this.post({ activity: { job, attempt, lines } });
  }

  async acquireLease(holder: string, now = Date.now()) {
    if (this.cached?.paused) {
      this.held = null;
      return false;
    }
    if (this.held?.holder === holder && this.held.until - now > LEASE_MS / 2) return true;
    const { won, until } = z.object({ won: z.boolean(), until: z.string().nullable() }).parse(await this.post({ lease: holder }));
    this.held = won && until ? { holder, until: Date.parse(until) } : null;
    return won;
  }
}
