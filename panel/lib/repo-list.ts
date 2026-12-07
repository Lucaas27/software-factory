// Search, filter and paging for the Repositories page. Works on the cached list of installed repos,
// so typing and paging cost no GitHub requests.

export const REPOS_PER_PAGE = 20;
export type RepoShow = "all" | "enabled" | "off";
export type RepoQuery = { q: string; show: RepoShow; page: number };

export function parseRepoQuery(raw: { q?: string; show?: string; page?: string }): RepoQuery {
  const show = raw.show === "enabled" || raw.show === "off" ? raw.show : "all";
  const page = Math.max(1, Number.parseInt(raw.page ?? "1", 10) || 1);
  return { q: (raw.q ?? "").trim().slice(0, 100), show, page };
}

/** Enabled first, then by name. `page` is clamped to the last page. */
export function listRepos<T extends { owner: string; repo: string }>(all: readonly T[], isEnabled: (name: string) => boolean, query: RepoQuery, perPage = REPOS_PER_PAGE) {
  const terms = query.q.toLowerCase().split(/\s+/).filter(Boolean);
  const matched = all
    .map((r) => ({ repo: r, name: `${r.owner}/${r.repo}`, on: isEnabled(`${r.owner}/${r.repo}`) }))
    .filter((r) => terms.every((t) => r.name.toLowerCase().includes(t)))
    .filter((r) => query.show === "all" || (query.show === "enabled") === r.on)
    .sort((a, b) => Number(b.on) - Number(a.on) || a.name.localeCompare(b.name));
  const pages = Math.max(1, Math.ceil(matched.length / perPage));
  const page = Math.min(query.page, pages);
  const start = (page - 1) * perPage;
  return { items: matched.slice(start, start + perPage), total: matched.length, page, pages, from: matched.length ? start + 1 : 0, to: Math.min(start + perPage, matched.length) };
}

export function repoHref(query: RepoQuery, change: Partial<RepoQuery>) {
  const next = { ...query, ...change };
  const params = new URLSearchParams();
  if (next.q) params.set("q", next.q);
  if (next.show !== "all") params.set("show", next.show);
  if (next.page > 1) params.set("page", String(next.page));
  const s = params.toString();
  return s ? `/repositories?${s}` : "/repositories";
}
