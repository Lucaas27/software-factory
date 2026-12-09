import { expect, test } from "bun:test";

// The per-repo settings form must not use `<form action={fn}>`: React resets such a form to the values the
// page was rendered with once the action ends, so a saved dropdown would show its old value (the default).
test("a repo's settings form submits through onSubmit so saved choices stay on screen", async () => {
  const src = await Bun.file(new URL("../components/panel/repo-form.tsx", import.meta.url)).text();
  expect(src).not.toMatch(/<form[^>]*\baction=/);
  expect(src).toMatch(/<form[^>]*onSubmit=/);
});

test("the Repositories page saves through RepoForm and keeps issue-form creation in its own form", async () => {
  const src = await Bun.file(new URL("../app/repositories/page.tsx", import.meta.url)).text();
  expect(src).not.toMatch(/action=\{saveRepo\}/);
  expect(src).toMatch(/<RepoForm\b/);
  // A submit button with formAction inside the settings form would be routed to saveRepo, so it must live apart.
  expect(src).not.toMatch(/formAction=\{addIssueForm\}/);
  expect(src).toMatch(/<form action=\{addIssueForm\}/);
});
