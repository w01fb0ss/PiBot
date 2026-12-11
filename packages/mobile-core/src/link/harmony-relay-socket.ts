// HarmonyOS NetworkKit WebSocket adapter and relay room opener for @pibot/link.
import {
  type BinaryTransport,
  connectRelay,
  type SocketConstructor,
  type SocketEvent,
  type SocketLike,
} from "@pibot/link";

export interface HarmonyRawSocket {
  send(data: string | ArrayBuffer | Uint8Array): void;
  close(code?: number, reason?: string): void;
  onOpen(listener: () => void): () => void;
  onMessage(listener: (data: string | Uint8Array) => void): () => void;
  onClose(listener: (code: number, reason: string) => void): () => void;
  onError(listener: (message: string) => void): () => void;
}

export type HarmonySocketFactory = (url: string) => HarmonyRawSocket;

export function makeSocketConstructor(factory: HarmonySocketFactory): SocketConstructor {
  return class HarmonyAdaptedSocket implements SocketLike {
    binaryType = "arraybuffer";
    readyState = 0;
    bufferedAmount = 0;
    private readonly raw: HarmonyRawSocket;
    private readonly listeners = new Map<string, Set<(event: SocketEvent) => void>>();

    constructor(url: string) {
      this.raw = factory(url);
      this.raw.onOpen(() => {
        this.readyState = 1;
        this.dispatch("open", {});
      });
      this.raw.onMessage((data) => {
        const payload =
          typeof data === "string"
            ? data
            : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
        this.dispatch("message", { data: payload });
      });
      this.raw.onClose((code, reason) => {
        this.readyState = 3;
        this.dispatch("close", { code, reason });
      });
      this.raw.onError((message) => {
        this.dispatch("error", { message });
      });
    }

    send(data: string | ArrayBuffer | Uint8Array): void {
      this.raw.send(data);
    }

    close(code?: number, reason?: string): void {
      this.readyState = 2;
      this.raw.close(code, reason);
    }

    addEventListener(type: string, listener: (event: SocketEvent) => void): void {
      let set = this.listeners.get(type);
      if (!set) {
        set = new Set();
        this.listeners.set(type, set);
      }
      set.add(listener);
    }

    removeEventListener(type: string, listener: (event: SocketEvent) => void): void {
      this.listeners.get(type)?.delete(listener);
    }

    private dispatch(type: string, event: unknown): void {
      const set = this.listeners.get(type);
      if (!set) return;
      for (const fn of [...set]) fn(event as SocketEvent);
    }
  } as unknown as SocketConstructor;
}

export async function openRoom(
  WebSocket: SocketConstructor,
  relay: string,
  ticket: { roomId: string; credential: string; period: number },
  signal: AbortSignal,
  timeoutMs: number,
): Promise<{ transport: BinaryTransport; signal: AbortSignal; close(): void }> {
  const lifetime = new AbortController();
  const active = AbortSignal.any([signal, lifetime.signal]);
  let wire: BinaryTransport | undefined;
  let present = false;
  let resolved = false;
  let resolveReady: (t: BinaryTransport) => void = () => {};
  let rejectReady: (e: Error) => void = () => {};
  const ready = new Promise<BinaryTransport>((res, rej) => {
    resolveReady = res;
    rejectReady = rej;
  });

  const timer = setTimeout(() => {
    lifetime.abort(new Error(wire ? "remote_room_empty" : "relay_unavailable"));
    rejectReady(new Error(wire ? "remote_room_empty" : "relay_unavailable"));
  }, timeoutMs);

  const client = connectRelay({
    WebSocket,
    url: () =>
      `${relay}/room/${ticket.roomId}?credential=${ticket.credential}&period=${ticket.period}&role=phone`,
    signal: active,
    connectTimeoutMs: Math.min(timeoutMs, 10_000),
    heartbeatMs: 15_000,
    onConnect(transport, connSignal) {
      wire = transport;
      connSignal.addEventListener("abort", () => lifetime.abort(), { once: true });
      if (present && !resolved) {
        resolved = true;
        resolveReady(transport);
      }
    },
    onPresence(online) {
      present = online;
      if (online && wire && !resolved) {
        resolved = true;
        resolveReady(wire);
      } else if (!online && resolved) {
        lifetime.abort(new Error("peer_left"));
      }
    },
    onError() {
      rejectReady(new Error("relay_unavailable"));
      lifetime.abort(new Error("relay_error"));
    },
    onClosed() {
      if (!resolved) rejectReady(new Error("relay_closed"));
    },
    onState(state) {
      if (state === "offline" && !resolved) {
        rejectReady(new Error("relay_unavailable"));
        lifetime.abort(new Error("relay_offline"));
      }
    },
  });

  try {
    const transport = await ready;
    clearTimeout(timer);
    return {
      transport,
      signal: active,
      close() {
        lifetime.abort();
        client.stop();
        transport.close();
      },
    };
  } catch (err) {
    clearTimeout(timer);
    lifetime.abort();
    client.stop();
    wire?.close();
    throw err;
  }
}
