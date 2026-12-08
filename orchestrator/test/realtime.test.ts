import { expect, test } from "bun:test";
import { listen, socketUrl } from "../src/realtime";

const info = { url: "https://x.supabase.co", key: "sb_publishable_k", topic: "sf-abc" };

class FakeSocket {
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: { topic: string; event: string; payload: unknown }[] = [];
  onopen?: () => void;
  onmessage?: (m: { data: string }) => void;
  onclose?: () => void;
  onerror?: () => void;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  send(text: string) {
    this.sent.push(JSON.parse(text));
  }
  close() {
    this.readyState = 3;
    this.onclose?.();
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  receive(m: unknown) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
}
const Impl = FakeSocket as unknown as typeof WebSocket;

test("the socket address carries the publishable key and protocol version", () => {
  expect(socketUrl(info)).toBe("wss://x.supabase.co/realtime/v1/websocket?vsn=1.0.0&apikey=sb_publishable_k");
});

test("joins the topic, hands on its broadcasts, ignores other topics, and reconnects after a drop", async () => {
  FakeSocket.all = [];
  const heard: [string, unknown][] = [];
  const states: boolean[] = [];
  const l = listen(info, (e, p) => heard.push([e, p]), { WebSocketImpl: Impl, retryMs: 5, onState: (j) => states.push(j) });
  const s = FakeSocket.all[0]!;
  s.open();
  expect(s.sent[0]).toMatchObject({ topic: "realtime:sf-abc", event: "phx_join", payload: { config: { private: false } } });
  s.receive({ topic: "realtime:sf-abc", event: "phx_reply", payload: { status: "ok", response: {} }, ref: "1" });
  expect(l.joined()).toBe(true);
  s.receive({ topic: "realtime:sf-abc", event: "broadcast", payload: { type: "broadcast", event: "wake", payload: { wake: 7 } } });
  s.receive({ topic: "realtime:other", event: "broadcast", payload: { type: "broadcast", event: "wake", payload: { wake: 8 } } });
  s.receive("not json at all");
  expect(heard).toEqual([["wake", { wake: 7 }]]);

  s.close();
  expect(l.joined()).toBe(false);
  await Bun.sleep(20);
  expect(FakeSocket.all).toHaveLength(2);
  l.close();
  expect(states).toEqual([true, false]);
  await Bun.sleep(20);
  expect(FakeSocket.all).toHaveLength(2); // closed for good
});

test("a refused join closes the socket and tries again later", async () => {
  FakeSocket.all = [];
  const l = listen(info, () => {}, { WebSocketImpl: Impl, retryMs: 5 });
  const s = FakeSocket.all[0]!;
  s.open();
  s.receive({ topic: "realtime:sf-abc", event: "phx_reply", payload: { status: "error", response: { reason: "nope" } } });
  expect(s.readyState).toBe(3);
  expect(l.joined()).toBe(false);
  await Bun.sleep(20);
  expect(FakeSocket.all.length).toBeGreaterThan(1);
  l.close();
});

test("the wait answer says where to listen, and an old or garbled panel just means no Realtime", async () => {
  const { waitForWake } = await import("../src/join");
  const prev = globalThis.fetch;
  const answer = (body: unknown) => (globalThis.fetch = (async () => Response.json(body)) as unknown as typeof fetch);
  answer({ wake: 3, build: "b", update: 0, realtime: info });
  expect((await waitForWake("https://panel", "k", 0)).realtime).toEqual(info);
  answer({ wake: 3 });
  expect((await waitForWake("https://panel", "k", 0)).realtime).toBeNull();
  answer({ wake: 3, realtime: { url: "nope" } });
  expect((await waitForWake("https://panel", "k", 0)).realtime).toBeNull();
  globalThis.fetch = prev;
});
