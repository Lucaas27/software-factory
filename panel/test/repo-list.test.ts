import { expect, test } from "bun:test";
import { listRepos, parseRepoQuery, repoHref } from "../lib/repo-list";

const repos = Array.from({ length: 45 }, (_, i) => ({ owner: i % 2 ? "acme" : "Lucaas27", repo: `app-${String(i).padStart(2, "0")}` }));
const on = new Set(["Lucaas27/app-10", "acme/app-31"]);
const isEnabled = (n: string) => on.has(n);

test("lists enabled repos first, then by name, in pages", () => {
  const first = listRepos(repos, isEnabled, parseRepoQuery({}));
  expect(first.items.slice(0, 2).map((r) => r.name)).toEqual(["acme/app-31", "Lucaas27/app-10"]);
  expect([first.total, first.pages, first.from, first.to, first.items.length]).toEqual([45, 3, 1, 20, 20]);
  const last = listRepos(repos, isEnabled, parseRepoQuery({ page: "9" }));
  expect([last.page, last.from, last.to, last.items.length]).toEqual([3, 41, 45, 5]);
});

test("search matches every word, case-insensitively, and filters by enabled", () => {
  expect(listRepos(repos, isEnabled, parseRepoQuery({ q: "ACME app-3" })).items.map((r) => r.name)).toEqual(["acme/app-31", "acme/app-33", "acme/app-35", "acme/app-37", "acme/app-39"]);
  expect(listRepos(repos, isEnabled, parseRepoQuery({ show: "enabled" })).total).toBe(2);
  expect(listRepos(repos, isEnabled, parseRepoQuery({ show: "off", q: "lucaas27" })).total).toBe(22);
  expect(listRepos(repos, isEnabled, parseRepoQuery({ q: "nothing" }))).toMatchObject({ total: 0, page: 1, from: 0, to: 0 });
});

test("bad query values fall back to defaults, and links keep the other parts", () => {
  expect(parseRepoQuery({ show: "weird", page: "-3" })).toEqual({ q: "", show: "all", page: 1 });
  const q = parseRepoQuery({ q: " my app ", show: "enabled", page: "2" });
  expect(repoHref(q, { page: 3 })).toBe("/repositories?q=my+app&show=enabled&page=3");
  expect(repoHref(q, { show: "all", page: 1 })).toBe("/repositories?q=my+app");
});
