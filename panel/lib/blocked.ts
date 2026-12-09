import { repoKey, type GitHubPort, type Issue } from "@factory/orchestrator/github/port";
import { blockingIssues } from "@factory/orchestrator/source/dependencies";

// A queued job waits for its open dependencies. The board reads them with the same reader the
// claim logic uses (orchestrator/src/source/dependencies.ts), so a badge here means the job will
// not be claimed yet.

/** The open dependencies holding each queued issue back, keyed `owner/repo#n` as JobView.key is. */
export async function blockersFor(gh: GitHubPort, queued: readonly Issue[]): Promise<Map<string, string[]>> {
  const cache = new Map<string, Promise<Issue | null>>();
  const out = new Map<string, string[]>();
  await Promise.all(
    queued.map(async (issue) => {
      // A dependency the reader can't check counts as open, the same as the claim logic. A failed
      // read leaves the job unmarked for this load rather than failing the whole board.
      const open = await blockingIssues(gh, issue, cache).catch(() => []);
      if (open.length) out.set(`${repoKey(issue.repo)}#${issue.number}`, open.map((b) => b.text));
    }),
  );
  return out;
}

/** Whether a job is held back by open dependencies. */
export const isBlocked = (j: { blockedBy?: readonly string[] }) => (j.blockedBy?.length ?? 0) > 0;

/** The badge text: "Blocked by #12, owner/api#7". */
export const blockedText = (j: { blockedBy?: readonly string[] }) => `Blocked by ${(j.blockedBy ?? []).join(", ")}`;

/** The jobs held back by open dependencies. */
export const blockedOnly = <T extends { blockedBy?: readonly string[] }>(jobs: readonly T[]) => jobs.filter(isBlocked);
