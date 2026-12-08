import { expect, test } from "bun:test";

// The Settings form must not use `<form action={fn}>`: React resets such a form to the values the page was
// rendered with once the action ends, so a saved dropdown would show its old value until a refresh.
test("the Settings form submits through onSubmit so saved choices stay on screen", async () => {
  const src = await Bun.file(new URL("../components/panel/settings-form.tsx", import.meta.url)).text();
  expect(src).not.toMatch(/<form[^>]*\baction=/);
  expect(src).toMatch(/<form[^>]*onSubmit=/);
});
