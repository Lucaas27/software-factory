import { expect, test } from "bun:test";
import { commitAuthorEnv } from "../src/executors/identity";

test("factory commits are authored and committed as the owner", () => {
  const env = commitAuthorEnv({ name: "Lucaas27", email: "60785299+Lucaas27@users.noreply.github.com" });
  expect(env).toEqual({
    GIT_AUTHOR_NAME: "Lucaas27",
    GIT_AUTHOR_EMAIL: "60785299+Lucaas27@users.noreply.github.com",
    GIT_COMMITTER_NAME: "Lucaas27",
    GIT_COMMITTER_EMAIL: "60785299+Lucaas27@users.noreply.github.com",
  });
});

test("a run without an owner identity refuses to start rather than commit as someone else", () => {
  expect(() => commitAuthorEnv(undefined)).toThrow("No git identity for factory commits");
});
