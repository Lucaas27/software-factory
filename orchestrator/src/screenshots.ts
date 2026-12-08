import { basename } from "node:path";
import { jobKey, type JobExecutor } from "./executor";
import type { JobFiles } from "./files";
import type { GitHubPort } from "./github/port";
import type { Job } from "./source/issues";

// Screenshots the agent took go to the panel's Supabase Storage bucket when it has one (kept 30
// days, shown in the panel; the PR comment links there). Otherwise, or if an upload fails, they go
// to a branch of the repo (GitHub has no upload API for comments) and show inline on the PR. That
// branch never merges; it only holds images.

export const SCREENSHOT_BRANCH = "factory-screenshots";

export type Shot = { url: string; caption: string };

export async function uploadScreenshots(
  gh: GitHubPort,
  executor: JobExecutor,
  job: Job,
  pr: { number: number; headSha: string },
  shots: readonly { file: string; caption: string }[],
  files: JobFiles | null = null,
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
      const stored = await files?.put(jobKey(job), job.status.attempt, "screenshot", `${pr.headSha.slice(0, 12)}-${i + 1}-${name}`.slice(0, 120), content, imageType(name));
      if (stored) {
        uploaded.push({ url: stored, caption: shot.caption });
        continue;
      }
      // With Storage, a failed upload is reported rather than written to a branch the panel no longer reads.
      if (files) throw new Error("the panel couldn't store it");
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
    const inPanel = uploaded.filter((s) => s.url.startsWith("sb:"));
    const body = [
      "**Screenshots**",
      "",
      ...uploaded.filter((s) => !s.url.startsWith("sb:")).map((s) => `${s.caption}\n\n![${s.caption.replace(/[[\]]/g, "")}](${s.url})\n`),
      ...(inPanel.length && files ? [`In the panel: ${files.jobUrl(jobKey(job))}`, "", ...inPanel.map((s) => `- ${s.caption}`), ""] : []),
    ].join("\n");
    await gh.createComment(repo, pr.number, body);
  }
  return { uploaded, problems };
}

const IMAGE_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
const imageType = (name: string) => IMAGE_TYPES[name.split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream";
