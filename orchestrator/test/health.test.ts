import { expect, test } from "bun:test";
import { missingHealthFields } from "../src/control";

test("a heartbeat with a load average and a Claude reading reports nothing missing", () => {
  expect(missingHealthFields({ load: 0.2, limits: { claude: { at: "t", source: "usage endpoint", fiveHour: null, weekly: null }, codex: null } })).toEqual([]);
});

test("a missing load average or Claude reading is named", () => {
  expect(missingHealthFields({ load: null, limits: null })).toEqual(["load average", "Claude plan reading"]);
  expect(missingHealthFields({ load: 1, limits: { claude: null, codex: null } })).toEqual(["Claude plan reading"]);
});

test("a Claude reading refused with a note is explained, not missing", () => {
  expect(missingHealthFields({ load: 0.2, limits: { claude: null, codex: null, claudeNote: "refused" } })).toEqual([]);
});
