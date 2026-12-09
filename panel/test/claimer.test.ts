import { describe, expect, test } from "bun:test";
import { effectiveClaimer } from "@/lib/claimer";

const now = Date.parse("2026-12-09T12:00:00Z");
const beat = (name: string, ago = 0, paused = false) => ({ name, at: new Date(now - ago).toISOString(), ...(paused ? { paused: true } : {}) }) as never;
const config = (claimer: string | null, machines = [{ name: "mac", paused: false }, { name: "oracle", paused: false }]) => ({ claimer, machines }) as never;

describe("effectiveClaimer", () => {
  test("no choice means any free machine claims", () => {
    expect(effectiveClaimer(config(null), [beat("mac")], now)).toBeNull();
  });

  test("the chosen machine is the claimer while it is online and not paused", () => {
    expect(effectiveClaimer(config("oracle"), [beat("mac"), beat("oracle", 60_000)], now)).toBe("oracle");
  });

  test("an offline, paused, unjoined or silent chosen machine hands the choice back", () => {
    expect(effectiveClaimer(config("oracle"), [beat("oracle", 10 * 60_000)], now)).toBeNull();
    expect(effectiveClaimer(config("oracle"), [beat("oracle", 0, true)], now)).toBeNull();
    expect(effectiveClaimer(config("oracle"), [], now)).toBeNull();
    expect(effectiveClaimer(config("oracle", [{ name: "oracle", paused: true }]), [beat("oracle")], now)).toBeNull();
    expect(effectiveClaimer(config("gone", [{ name: "mac", paused: false }]), [beat("gone")], now)).toBeNull();
  });
});
