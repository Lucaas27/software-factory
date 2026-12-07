import { z } from "zod";

// "New project" on the Ideas page: creates an empty repo for an idea, as the owner, where the
// factory's App is installed, and makes sure the installation can reach it. The App needs the
// Administration (write) permission for GitHub to let its user token create repositories.

export const projectNameSchema = z
  .string()
  .trim()
  .min(1, "give the project a name")
  .max(100)
  .regex(/^[\w.-]+$/, "use letters, numbers, dots, dashes and underscores")
  .refine((n) => n !== "." && n !== "..", "that isn't a usable name");

/** A GitHub call that throws an error with `status` when GitHub refuses. */
export type Call = (method: string, path: string, body?: unknown) => Promise<unknown>;

export type Installation = { account: { login: string; type: string }; repository_selection: "all" | "selected" };

export class ProjectError extends Error {
  constructor(
    message: string,
    /** A page on GitHub that fixes it, when there is one. */
    readonly fix?: { label: string; url: string },
  ) {
    super(message);
  }
}

const status = (error: unknown) => (error as { status?: number }).status ?? 0;

/** Where to grant the App a new permission: its settings page on the account that owns it. */
export function appPermissionsUrl(app: { slug: string; owner: string }, installation: Installation) {
  const orgOwned = installation.account.type === "Organization" && installation.account.login.toLowerCase() === app.owner.toLowerCase();
  return orgOwned ? `https://github.com/organizations/${app.owner}/settings/apps/${app.slug}/permissions` : `https://github.com/settings/apps/${app.slug}/permissions`;
}

export function installationSettingsUrl(installationId: number, installation: Installation) {
  return installation.account.type === "Organization"
    ? `https://github.com/organizations/${installation.account.login}/settings/installations/${installationId}`
    : `https://github.com/settings/installations/${installationId}`;
}

/**
 * Creates `name` with a README (so the factory has a default branch to build from) in the
 * installation's account and adds it to the installation when that covers selected repos only.
 * Returns the new repo's owner/name.
 */
export async function createProject(
  opts: { app: { slug: string; owner: string }; installationId: number; installation: Installation; userLogin: string; userCall: Call },
  project: { name: string; description: string; private: boolean },
): Promise<string> {
  const { account } = opts.installation;
  const org = account.type === "Organization";
  if (!org && account.login.toLowerCase() !== opts.userLogin.toLowerCase()) {
    throw new ProjectError(`The factory's GitHub App is installed on ${account.login}, so new projects go there, and only ${account.login} can create them.`);
  }
  let created: { id: number; full_name: string };
  try {
    const json = await opts.userCall("POST", org ? `/orgs/${account.login}/repos` : "/user/repos", {
      name: project.name,
      description: project.description.slice(0, 350) || undefined,
      private: project.private,
      auto_init: true,
    });
    created = z.object({ id: z.number(), full_name: z.string() }).parse(json);
  } catch (error) {
    if (status(error) === 422) throw new ProjectError(`${account.login}/${project.name} already exists, or GitHub doesn't accept that name. Pick another.`);
    if (status(error) === 403 || status(error) === 404) {
      throw new ProjectError("GitHub didn't let the factory create a repository. Give its GitHub App the Administration (read and write) permission, accept the change on the installation, then try again.", {
        label: "Open the App's permissions",
        url: appPermissionsUrl(opts.app, opts.installation),
      });
    }
    throw error;
  }
  if (opts.installation.repository_selection === "selected") {
    try {
      await opts.userCall("PUT", `/user/installations/${opts.installationId}/repositories/${created.id}`);
    } catch {
      throw new ProjectError(`Created ${created.full_name}, but couldn't give the factory access to it. Add it to the App's installation, then enable it on the Repositories page.`, {
        label: "Open the installation",
        url: installationSettingsUrl(opts.installationId, opts.installation),
      });
    }
  }
  return created.full_name;
}
