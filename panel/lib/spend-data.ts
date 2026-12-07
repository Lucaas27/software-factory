import "server-only";
import { IDEA_LABEL } from "@factory/shared";
import { pmSpend } from "@factory/orchestrator/ideas";
import { repoKey } from "@factory/orchestrator/github/port";
import { appGitHub } from "./github";
import { loadJobs, repos } from "./jobs";
import { SPEND_DAYS, summarize, type PmCharge } from "./spend";

// Reads a little past the chart's window so "this month" is whole on the 31st.
const LOAD_DAYS = SPEND_DAYS + 2;

export async function loadSpend(now = new Date()) {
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
  return summarize(jobs, pm, now);
}
