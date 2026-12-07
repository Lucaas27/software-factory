import { expect, test } from "bun:test";
import { createProject, ProjectError, projectNameSchema, type Call, type Installation } from "../lib/new-project";

const app = { slug: "software-factory-lucaas27-ab12", owner: "Lucaas27" };
const userInstall: Installation = { account: { login: "Lucaas27", type: "User" }, repository_selection: "all" };
const project = { name: "shop-export", description: "Export shop data", private: true };

function recorder(answer: (method: string, path: string) => unknown) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const call: Call = async (method, path, body) => {
    calls.push({ method, path, body });
    const out = answer(method, path);
    if (out instanceof Error) throw out;
    return out;
  };
  return { calls, call };
}
const refused = (status: number) => Object.assign(new Error(`answered ${status}`), { status });

test("a personal install creates the repo with a README under the owner's account", async () => {
  const { calls, call } = recorder(() => ({ id: 7, full_name: "Lucaas27/shop-export" }));
  expect(await createProject({ app, installationId: 1, installation: userInstall, userLogin: "lucaas27", userCall: call }, project)).toBe("Lucaas27/shop-export");
  expect(calls).toEqual([{ method: "POST", path: "/user/repos", body: { name: "shop-export", description: "Export shop data", private: true, auto_init: true } }]);
});

test("an org install on selected repos creates it in the org and adds it to the installation", async () => {
  const { calls, call } = recorder(() => ({ id: 7, full_name: "acme/shop-export" }));
  const installation: Installation = { account: { login: "acme", type: "Organization" }, repository_selection: "selected" };
  await createProject({ app, installationId: 42, installation, userLogin: "Lucaas27", userCall: call }, project);
  expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(["POST /orgs/acme/repos", "PUT /user/installations/42/repositories/7"]);
});

test("a missing permission points at the App's permissions page", async () => {
  const { call } = recorder(() => refused(403));
  const error = await createProject({ app, installationId: 1, installation: userInstall, userLogin: "Lucaas27", userCall: call }, project).catch((e) => e);
  expect(error).toBeInstanceOf(ProjectError);
  expect(error.fix.url).toBe("https://github.com/settings/apps/software-factory-lucaas27-ab12/permissions");
});

test("a taken name, or someone else's account, is refused with a plain reason", async () => {
  const taken = recorder(() => refused(422));
  expect((await createProject({ app, installationId: 1, installation: userInstall, userLogin: "Lucaas27", userCall: taken.call }, project).catch((e) => e)).message).toContain("already exists");
  const other = recorder(() => ({}));
  expect((await createProject({ app, installationId: 1, installation: userInstall, userLogin: "someone", userCall: other.call }, project).catch((e) => e)).message).toContain("installed on Lucaas27");
  expect(other.calls).toEqual([]);
});

test("project names follow GitHub's rules", () => {
  expect(projectNameSchema.safeParse("shop-export_2.0").success).toBe(true);
  for (const bad of ["", "has space", "a/b", ".."]) expect(projectNameSchema.safeParse(bad).success).toBe(false);
});
