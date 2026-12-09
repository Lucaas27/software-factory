// Runs `refresh` shortly after each poke, then once more a little later. The second run covers the
// snapshot's per-instance read cache (see snapshot.ts): a refresh that lands just before that cache
// lets go would otherwise show the old rows. Pokes that arrive while a run is still pending are
// covered by it, so a burst of webhooks costs two refreshes, not one per event.

type Timer = ReturnType<typeof setTimeout>;
type Timers = {
  setTimeout: (fn: () => void, ms: number) => Timer;
  clearTimeout: (handle: Timer) => void;
};

const browserTimers: Timers = { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h) };

export function trailingRefresh(refresh: () => void, [early, late]: [number, number] = [400, 6000], timers: Timers = browserTimers) {
  let first: Timer | null = null;
  let second: Timer | null = null;
  return {
    poke() {
      if (first !== null || second !== null) return;
      first = timers.setTimeout(() => {
        first = null;
        refresh();
        second = timers.setTimeout(() => {
          second = null;
          refresh();
        }, Math.max(0, late - early));
      }, early);
    },
    close() {
      if (first) timers.clearTimeout(first);
      if (second) timers.clearTimeout(second);
      first = null;
      second = null;
    },
  };
}
