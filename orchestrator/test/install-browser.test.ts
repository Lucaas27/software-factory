import { describe, expect, test } from "bun:test";
import { browserDir, browserPaths } from "../scripts/install-browser";

describe("browser install location", () => {
  test("defaults to the user's cache, outside the repo", () => {
    expect(browserDir({}, "/home/factory")).toBe("/home/factory/.cache/software-factory/browser");
  });
  test("FACTORY_BROWSER_DIR overrides it", () => {
    expect(browserDir({ FACTORY_BROWSER_DIR: "/opt/pw " }, "/home/x")).toBe("/opt/pw");
  });
  test("the command and browsers folder sit under that dir", () => {
    expect(browserPaths("/opt/pw")).toEqual({ playwright: "/opt/pw/node_modules/.bin/playwright", browsers: "/opt/pw/browsers" });
  });
});
