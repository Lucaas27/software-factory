// Supabase Realtime, public broadcast only: just enough of its Phoenix protocol to hear one topic.
// Used by joined orchestrators (wakes) and the panel's job page (live output). Anyone who knows a
// topic can hear and send on it, so topics are unguessable names the panel derives from its secret
// key, and what travels on them is a nudge or output lines the owner already sees, never a secret.

export type RealtimeInfo = { url: string; key: string; topic: string };
export type Listener = { close(): void; joined(): boolean };

type Options = {
  /** Called when the subscription comes up or goes down. */
  onState?: (joined: boolean) => void;
  /** First reconnect delay; it doubles up to a minute. */
  retryMs?: number;
  WebSocketImpl?: typeof WebSocket;
};

export const socketUrl = (info: RealtimeInfo) =>
  `${info.url.replace(/^http/, "ws").replace(/\/$/, "")}/realtime/v1/websocket?vsn=1.0.0&apikey=${encodeURIComponent(info.key)}`;

/** Listens to `info.topic` until closed, reconnecting on its own; `onMessage` gets each broadcast's event and payload. */
export function listen(info: RealtimeInfo, onMessage: (event: string, payload: unknown) => void, opts: Options = {}): Listener {
  const WS = opts.WebSocketImpl ?? WebSocket;
  const firstRetry = opts.retryMs ?? 2000;
  const topic = `realtime:${info.topic}`;
  let ws: WebSocket | null = null;
  let joined = false;
  let closed = false;
  let ref = 0;
  let backoff = firstRetry;
  let beat: ReturnType<typeof setInterval> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const setJoined = (value: boolean) => {
    if (joined === value) return;
    joined = value;
    opts.onState?.(value);
  };

  const connect = () => {
    if (closed) return;
    const socket = new WS(socketUrl(info));
    ws = socket;
    const send = (message: unknown) => {
      if (socket.readyState === 1) socket.send(JSON.stringify(message));
    };
    socket.onopen = () => {
      const config = { broadcast: { self: false, ack: false }, presence: { key: "" }, postgres_changes: [], private: false };
      send({ topic, event: "phx_join", payload: { config }, ref: String(++ref), join_ref: "1" });
      beat = setInterval(() => send({ topic: "phoenix", event: "heartbeat", payload: {}, ref: String(++ref) }), 25_000);
    };
    socket.onmessage = (m) => {
      let data: { topic?: string; event?: string; payload?: { status?: string; event?: string; payload?: unknown } };
      try {
        data = JSON.parse(String(m.data));
      } catch {
        return;
      }
      if (data.topic !== topic) return;
      if (data.event === "phx_reply") {
        if (data.payload?.status === "ok") {
          setJoined(true);
          backoff = firstRetry;
        } else socket.close();
      } else if (data.event === "broadcast" && typeof data.payload?.event === "string") {
        onMessage(data.payload.event, data.payload.payload);
      } else if (data.event === "phx_close" || data.event === "phx_error") socket.close();
    };
    socket.onerror = () => {}; // onclose follows and reconnects
    socket.onclose = () => {
      clearInterval(beat);
      if (ws !== socket) return;
      setJoined(false);
      if (closed) return;
      retry = setTimeout(connect, backoff);
      backoff = Math.min(backoff * 2, 60_000);
    };
  };

  connect();
  return {
    joined: () => joined,
    close() {
      closed = true;
      clearTimeout(retry);
      clearInterval(beat);
      ws?.close();
      setJoined(false);
    },
  };
}
