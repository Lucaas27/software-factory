import { basename } from "node:path";
import type { JobExecutor } from "./executor";
import type { GitHubPort } from "./github/port";
import type { Job } from "./source/issues";

// Screenshots the agent took go to a branch of the repo (GitHub has no upload API for comments),
// where the issue and the job page both show them. That branch never merges; it only holds images.

export const SCREENSHOT_BRANCH = "factory-screenshots";

export type Shot = { url: string; caption: string };

export async function uploadScreenshots(
  gh: GitHubPort,
  executor: JobExecutor,
  job: Job,
  pr: { number: number; headSha: string },
  shots: readonly { file: string; caption: string }[],
): Promise<{ uploaded: Shot[]; problems: string[] }> {
  const uploaded: Shot[] = [];
  const problems: string[] = [];
  if (!shots.length) return { uploaded, problems };
  if (!executor.readFile) return { uploaded, problems: ["this executor can't read screenshot files yet"] };
  const { repo, number } = job.issue;
  for (const [i, shot] of shots.entries()) {
    try {
      const content = await executor.readFile(job, shot.file);
      const name = basename(shot.file).replace(/[^\w.-]/g, "_");
      const url = await gh.putFile(repo, {
        branch: SCREENSHOT_BRANCH,
        path: `issue-${number}/a${job.status.attempt}/${pr.headSha.slice(0, 12)}-${i + 1}-${name}`,
        content,
        message: `chore: add screenshot for #${number}`,
      });
      uploaded.push({ url, caption: shot.caption });
    } catch (error) {
      problems.push(`${shot.file}: ${(error as Error).message}`);
    }
  }
  if (uploaded.length) {
    const body = [
      "**Screenshots**",
      "",
      ...uploaded.map((s) => `${s.caption}\n\n![${s.caption.replace(/[[\]]/g, "")}](${s.url})\n`),
    ].join("\n");
    await gh.createComment(repo, pr.number, body);
  }
  return { uploaded, problems };
}
