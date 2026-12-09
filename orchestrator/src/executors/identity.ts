export type GitIdentity = { name: string; email: string };

/**
 * The author and committer of every factory commit: the owner, never an AI tool. Without one the
 * agent would commit as whatever git identity the machine has, so a run refuses to start instead.
 */
export function commitAuthorEnv(id: GitIdentity | undefined): { GIT_AUTHOR_NAME: string; GIT_AUTHOR_EMAIL: string; GIT_COMMITTER_NAME: string; GIT_COMMITTER_EMAIL: string } {
  if (!id) {
    throw new Error("No git identity for factory commits. Set your name and GitHub noreply email in Settings, then the factory can run; it won't commit as anyone else.");
  }
  return { GIT_AUTHOR_NAME: id.name, GIT_AUTHOR_EMAIL: id.email, GIT_COMMITTER_NAME: id.name, GIT_COMMITTER_EMAIL: id.email };
}
