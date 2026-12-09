import { expect, test } from "bun:test";
import { trailingRefresh } from "../lib/trailing";

// A fake clock: timers fire when `advance` moves time past their due time.
function clock() {
  let now = 0;
  let id = 0;
  const pending = new Map<number, { due: number; fn: () => void }>();
  return {
    timers: {
      setTimeout: (fn: () => void, ms: number) => {
        const handle = ++id;
        pending.set(handle, { due: now + ms, fn });
        return handle as unknown as ReturnType<typeof setTimeout>;
      },
      clearTimeout: (h: ReturnType<typeof setTimeout>) => void pending.delete(h as unknown as number),
    },
    advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const next = [...pending.entries()].filter(([, t]) => t.due <= end).sort((a, b) => a[1].due - b[1].due)[0];
        if (!next) break;
        now = next[1].due;
        pending.delete(next[0]);
        next[1].fn();
      }
      now = end;
    },
    count: () => pending.size,
  };
}

test("one poke refreshes soon after, then once more to clear the snapshot's read cache", () => {
  const c = clock();
  let runs = 0;
  const t = trailingRefresh(() => runs++, [400, 6000], c.timers);
  t.poke();
  c.advance(399);
  expect(runs).toBe(0);
  c.advance(1);
  expect(runs).toBe(1);
  c.advance(5599);
  expect(runs).toBe(1);
  c.advance(1);
  expect(runs).toBe(2);
  c.advance(60_000);
  expect(runs).toBe(2);
});

test("pokes that arrive while a run is pending are covered by it, not one refresh each", () => {
  const c = clock();
  let runs = 0;
  const t = trailingRefresh(() => runs++, [400, 6000], c.timers);
  for (let i = 0; i < 50; i++) {
    t.poke();
    c.advance(10);
  }
  c.advance(10_000);
  expect(runs).toBe(2);
});

test("a poke after both runs starts a new pair", () => {
  const c = clock();
  let runs = 0;
  const t = trailingRefresh(() => runs++, [400, 6000], c.timers);
  t.poke();
  c.advance(7000);
  t.poke();
  c.advance(7000);
  expect(runs).toBe(4);
});

test("close cancels pending runs", () => {
  const c = clock();
  let runs = 0;
  const t = trailingRefresh(() => runs++, [400, 6000], c.timers);
  t.poke();
  t.close();
  c.advance(10_000);
  expect(runs).toBe(0);
  expect(c.count()).toBe(0);
});
