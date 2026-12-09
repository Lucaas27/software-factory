import "server-only";
import { IDEA_LABEL } from "@factory/shared";
import { pmSpend } from "@factory/orchestrator/ideas";
import { repoKey } from "@factory/orchestrator/github/port";
import { appGitHub } from "./github";
import { loadJobs, repos } from "./jobs";
import { SPEND_DAYS, spendRecords, summarizeRecords, withHistory, type PmCharge } from "./spend";
import { purgeLegacySpendRows, spendHistory, usingSupabase } from "./store";

// Reads a little past the chart's window so "this month" is whole on the 31st.
const LOAD_DAYS = SPEND_DAYS + 2;

/** Every job's and idea's spend per day, as GitHub shows it now. */
async function freshRecords(now: Date) {
  const since = new Date(now.getTime() - LOAD_DAYS * 86_400_000).toISOString();
  const gh = await appGitHub();
  const [jobs, pm] = await Promise.all([
    loadJobs(undefined, LOAD_DAYS),
    (async () => {
      const out: PmCharge[] = [];
      for (const repo of await repos()) {
        for (const issue of await gh.issuesWithLabel(repo, IDEA_LABEL, { state: "all", since })) {
          for (const c of pmSpend(await gh.comments(repo, issue.number))) out.push({ repo: repoKey(repo), number: issue.number, title: issue.title, ...c });
        }
      }
      return out;
    })(),
  ]);
  return spendRecords(jobs, pm);
}

/**
 * Saves today's spend per job to the history (Supabase only). The orchestrator calls it on a
 * schedule, so the history keeps up without anyone opening the Spend page. Returns whether it saved.
 */
export async function recordSpendHistory(now = new Date()): Promise<boolean> {
  if (!usingSupabase()) return false;
  await spendHistory.replace(await freshRecords(now));
  return true;
}

export async function loadSpend(now = new Date()) {
  const fresh = await freshRecords(now);
  if (!usingSupabase()) return summarizeRecords(fresh, now, SPEND_DAYS);
  try {
    await spendHistory.replace(fresh);
    if (Math.random() < 0.1) await purgeLegacySpendRows().catch(() => {});
    return summarizeRecords(withHistory(await spendHistory.all(), fresh), now, SPEND_DAYS, true);
  } catch (err) {
    // The history is a convenience: without it the page still counts everything GitHub shows.
    console.error("spend history unavailable:", err instanceof Error ? err.message : err);
    return summarizeRecords(fresh, now, SPEND_DAYS);
  }
}
