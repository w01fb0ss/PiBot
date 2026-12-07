import {
  acceptIdentity,
  type BinaryTransport,
  base64url,
  connectRelay,
  createEndpoint,
  DATA_CHANNEL_FRAGMENT,
  type DataChannelEvent,
  type DataChannelLike,
  DirectSkipped,
  dataOnlyRtcSdp,
  decodePairing,
  deriveRoomKey,
  destroyEndpoint,
  dhPublic,
  encryptedPort,
  endpointKeys,
  establishDirectNoise,
  establishNoise,
  ICE_DISCONNECTED_GRACE_MS,
  iceVerdict,
  identityProof,
  type LinkWire,
  negotiateDirect,
  PathSession,
  type PathStats,
  pairingPrologue,
  pairingRoom,
  parseRtcCandidate,
  type RandomBytes,
  type RtcPeerFactory,
  type RtcPeerLike,
  roomTicket,
  rtcCandidateType,
  rtcPathStats,
  type SocketConstructor,
  type SocketLike,
  safetyCode,
  sharedSecret,
  unbase64,
} from "@pibot/link";
import { LAN_PROLOGUE, lanPathSession, signalingWire } from "@pibot/link/lan";
import { lanSocket } from "@pibot/link/lan-socket";
import { Events, Methods } from "@pibot/protocol";
import { createPeer, type Port } from "@pibot/protocol-base";
import { z } from "zod";

// Minimal polyfills for HarmonyOS ArkCompiler JS engine if any Web standard global is absent.
function ensureGlobals(randomBytes?: RandomBytes): void {
  const g = globalThis as Record<string, unknown>;
  if (typeof g.queueMicrotask !== "function") {
    g.queueMicrotask = (fn: () => void) => {
      void Promise.resolve().then(fn);
    };
  }
  if (
    randomBytes &&
    (typeof g.crypto !== "object" ||
      g.crypto === null ||
      typeof (g.crypto as Record<string, unknown>).randomUUID !== "function")
  ) {
    const existing = (typeof g.crypto === "object" && g.crypto !== null ? g.crypto : {}) as Record<
      string,
      unknown
    >;
    const getRandomValues =
      typeof existing.getRandomValues === "function"
        ? existing.getRandomValues
        : <T extends ArrayBufferView>(arr: T): T => {
            const bytes = randomBytes(arr.byteLength);
            new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength).set(bytes);
            return arr;
          };
    const randomUUID = (): string => {
      const b = randomBytes(16);
      b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
      b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
      const hex = Array.from(b, (v) => v.toString(16).padStart(2, "0")).join("");
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    };
    g.crypto = { ...existing, getRandomValues, randomUUID };
  }
  if (typeof g.TextEncoder === "undefined") {
    g.TextEncoder = class {
      encode(input = ""): Uint8Array {
        const out: number[] = [];
        for (let i = 0; i < input.length; i++) {
          let cp = input.charCodeAt(i);
          if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < input.length) {
            const lo = input.charCodeAt(++i);
            cp = ((cp - 0xd800) << 10) + (lo - 0xdc00) + 0x10000;
          }
          if (cp < 0x80) out.push(cp);
          else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
          else if (cp < 0x10000)
            out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
          else
            out.push(
              0xf0 | (cp >> 18),
              0x80 | ((cp >> 12) & 0x3f),
              0x80 | ((cp >> 6) & 0x3f),
              0x80 | (cp & 0x3f),
            );
        }
        return new Uint8Array(out);
      }
    };
  }
  if (typeof g.TextDecoder === "undefined") {
    g.TextDecoder = class {
      decode(bytes?: Uint8Array | ArrayBuffer): string {
        if (!bytes) return "";
        const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
        let out = "";
        for (let i = 0; i < arr.length; ) {
          const b0 = arr[i++] ?? 0;
          if (b0 < 0x80) {
            out += String.fromCharCode(b0);
          } else if (b0 < 0xe0) {
            const b1 = arr[i++] ?? 0;
            out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
          } else if (b0 < 0xf0) {
            const b1 = arr[i++] ?? 0;
            const b2 = arr[i++] ?? 0;
            out += String.fromCharCode(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
          } else {
            const b1 = arr[i++] ?? 0;
            const b2 = arr[i++] ?? 0;
            const b3 = arr[i++] ?? 0;
            const cp =
              (((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f)) -
              0x10000;
            out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
          }
        }
        return out;
      }
    };
  }
  if (typeof g.AbortController === "undefined") {
    class SimpleAbortSignal {
      aborted = false;
      reason: unknown = undefined;
      private listeners = new Set<() => void>();
      addEventListener(_type: string, fn: () => void): void {
        if (this.aborted) fn();
        else this.listeners.add(fn);
      }
      removeEventListener(_type: string, fn: () => void): void {
        this.listeners.delete(fn);
      }
      throwIfAborted(): void {
        if (this.aborted) throw this.reason ?? new Error("aborted");
      }
      _trigger(reason?: unknown): void {
        if (this.aborted) return;
        this.aborted = true;
        this.reason = reason ?? new Error("aborted");
        for (const fn of [...this.listeners]) fn();
        this.listeners.clear();
      }
      static timeout(ms: number): SimpleAbortSignal {
        const sig = new SimpleAbortSignal();
        setTimeout(() => sig._trigger(new Error("timeout")), ms);
        return sig;
      }
      static any(signals: SimpleAbortSignal[]): SimpleAbortSignal {
        const out = new SimpleAbortSignal();
        for (const s of signals) {
          if (s.aborted) {
            out._trigger(s.reason);
            break;
          }
          s.addEventListener("abort", () => out._trigger(s.reason));
        }
        return out;
      }
    }
    g.AbortSignal = SimpleAbortSignal;
    g.AbortController = class {
      signal = new SimpleAbortSignal();
      abort(reason?: unknown): void {
        this.signal._trigger(reason);
      }
    };
  } else if (typeof (AbortSignal as unknown as Record<string, unknown>).any !== "function") {
    (AbortSignal as unknown as Record<string, unknown>).any = (signals: AbortSignal[]) => {
      const ctrl = new AbortController();
      for (const s of signals) {
        if (s.aborted) {
          ctrl.abort(s.reason);
          break;
        }
        s.addEventListener("abort", () => ctrl.abort(s.reason), { once: true });
      }
      return ctrl.signal;
    };
  }
}

export interface HarmonyRawSocket {
  send(data: string | ArrayBuffer | Uint8Array): void;
  close(code?: number, reason?: string): void;
  onOpen(listener: () => void): () => void;
  onMessage(listener: (data: string | Uint8Array) => void): () => void;
  onClose(listener: (code: number, reason: string) => void): () => void;
  onError(listener: (message: string) => void): () => void;
}

export type HarmonySocketFactory = (url: string) => HarmonyRawSocket;

function makeSocketConstructor(factory: HarmonySocketFactory): SocketConstructor {
  return class HarmonyAdaptedSocket implements SocketLike {
    binaryType = "arraybuffer";
    readyState = 0;
    bufferedAmount = 0;
    private readonly raw: HarmonyRawSocket;
    private readonly listeners = new Map<string, Set<(event: unknown) => void>>();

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

    addEventListener(type: string, listener: (event: unknown) => void): void {
      let set = this.listeners.get(type);
      if (!set) {
        set = new Set();
        this.listeners.set(type, set);
      }
      set.add(listener);
    }

    removeEventListener(type: string, listener: (event: unknown) => void): void {
      this.listeners.get(type)?.delete(listener);
    }

    private dispatch(type: string, event: unknown): void {
      const set = this.listeners.get(type);
      if (!set) return;
      for (const fn of [...set]) fn(event);
    }
  } as unknown as SocketConstructor;
}

async function openRoom(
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

export interface DecodedPairingInfo {
  computerName: string;
  relay: string;
  expiresAt: number;
}

export function decodePairingCode(qr: string): DecodedPairingInfo {
  ensureGlobals();
  const payload = decodePairing(qr.trim());
  return {
    computerName: payload.name,
    relay: payload.relay,
    expiresAt: payload.expiresAt,
  };
}

export interface PairWithDesktopResult {
  computerName: string;
  relay: string;
  publicKey: string;
  safetyCode: string;
  credentialJson: string;
}

export async function pairWithDesktop(
  qr: string,
  deviceName: string,
  createSocket: HarmonySocketFactory,
  randomBytes: RandomBytes,
  onStage?: (stage: string) => void,
): Promise<PairWithDesktopResult> {
  ensureGlobals(randomBytes);
  const payload = decodePairing(qr.trim());
  const keys = createEndpoint(randomBytes);
  const WebSocket = makeSocketConstructor(createSocket);
  const abortCtrl = new AbortController();
  onStage?.("1/3 正在连接中继房…");
  const room = await openRoom(
    WebSocket,
    payload.relay,
    pairingRoom(payload),
    abortCtrl.signal,
    20_000,
  );
  let port: ReturnType<typeof encryptedPort> | undefined;
  let shared: Uint8Array | undefined;
  let rotation: Uint8Array | undefined;
  let roomKey: Uint8Array | undefined;

  try {
    const active = AbortSignal.any([room.signal, AbortSignal.timeout(20_000)]);
    onStage?.("2/3 正在 Noise 加密握手…");
    const channel = await establishNoise(room.transport, {
      role: "initiator",
      staticSecret: keys.dhSecret,
      remoteStatic: dhPublic(payload.publicKey),
      random: randomBytes,
      psk: payload.psk,
      prologue: pairingPrologue(payload),
      signal: active,
    });
    port = encryptedPort(channel, room.transport, { signal: active });
    onStage?.("3/3 正在交换设备身份…");
    const response = await new Promise<unknown>((resolve, reject) => {
      const p = port as ReturnType<typeof encryptedPort>;
      const off = p.onMessage((value) => {
        off();
        resolve(value);
      });
      active.addEventListener(
        "abort",
        () => {
          off();
          reject(new Error("pair_timeout"));
        },
        { once: true },
      );
      p.post(identityProof(keys, channel, deviceName));
    });

    const envelope = z
      .strictObject({ identity: z.unknown(), rotation: z.string().max(64) })
      .parse(response);
    acceptIdentity(envelope.identity, channel, payload.publicKey);
    rotation = unbase64(envelope.rotation, 32);
    shared = sharedSecret(keys, payload.publicKey);
    roomKey = deriveRoomKey(shared, rotation);
    if (Date.now() >= payload.expiresAt) throw new Error("pairing_expired");
    port.post({ paired: true });
    // Let HarmonyOS NetworkKit flush the encrypted { paired: true } frame before closing WebSocket.
    await new Promise<void>((r) => setTimeout(r, 350));

    const credential = {
      version: 1,
      seed: base64url(keys.secret),
      roomKey: base64url(roomKey),
      publicKey: base64url(payload.publicKey),
      relay: payload.relay,
      lanAddresses: [],
    };
    return {
      computerName: payload.name,
      relay: payload.relay,
      publicKey: base64url(payload.publicKey),
      safetyCode: safetyCode(keys.signingPublic, payload.publicKey),
      credentialJson: JSON.stringify(credential),
    };
  } finally {
    port?.dispose?.();
    destroyEndpoint(keys);
    payload.psk.fill(0);
    shared?.fill(0);
    rotation?.fill(0);
    roomKey?.fill(0);
    room.close();
  }
}

export interface HarmonyRawDataChannel {
  getReadyState(): string;
  getBufferedAmount(): number;
  setBufferedAmountLowThreshold(value: number): void;
  send(data: ArrayBuffer): void;
  close(): void;
  onOpen(fn: () => void): () => void;
  onMessage(fn: (data: ArrayBuffer) => void): () => void;
  onClose(fn: () => void): () => void;
  onError(fn: () => void): () => void;
  onBufferedAmountLow(fn: () => void): () => void;
}

export interface HarmonyRawRtcPeer {
  createDataChannel(label: string): HarmonyRawDataChannel;
  createOfferSdp(): Promise<string>;
  getLocalSdp(): string;
  setRemoteAnswerSdp(sdp: string): Promise<void>;
  addIceCandidateJson(candidateJson: string): Promise<void>;
  getStatsEntries(): Promise<unknown[]>;
  onIceCandidate(fn: (json: string) => void): () => void;
  onStateChange(fn: (iceState: string, connState: string) => void): () => void;
  close(): void;
}

export type HarmonyRtcFactory = (stunUrl?: string) => HarmonyRawRtcPeer;

class AdaptedDataChannel implements DataChannelLike {
  private stopped = false;
  private threshold = 0;
  private readonly listeners = new Map<string, Set<(ev: DataChannelEvent) => void>>();
  private readonly removers: Array<() => void> = [];

  constructor(private readonly raw: HarmonyRawDataChannel) {
    this.removers.push(
      raw.onOpen(() => this.emit({ type: "open" })),
      raw.onMessage((ab) => {
        if (ab.byteLength === 0 || ab.byteLength > DATA_CHANNEL_FRAGMENT) {
          try {
            this.emit({ type: "error" });
          } finally {
            this.close();
          }
          return;
        }
        this.emit({ type: "message", data: ab });
      }),
      raw.onBufferedAmountLow(() => this.emit({ type: "bufferedamountlow" })),
      raw.onError(() => {
        try {
          this.emit({ type: "error" });
        } finally {
          this.close();
        }
      }),
      raw.onClose(() => this.close()),
    );
  }

  get readyState(): DataChannelLike["readyState"] {
    if (this.stopped) return "closed";
    const s = this.raw.getReadyState();
    if (s === "connecting" || s === "open" || s === "closing" || s === "closed") return s;
    return "closed";
  }

  get bufferedAmount(): number {
    return this.raw.getBufferedAmount();
  }

  get bufferedAmountLowThreshold(): number {
    return this.threshold;
  }

  set bufferedAmountLowThreshold(v: number) {
    this.threshold = v;
    this.raw.setBufferedAmountLowThreshold(v);
  }

  binaryType = "arraybuffer";

  send(data: ArrayBuffer): void {
    if (this.readyState !== "open") throw new Error("rtc_channel_closed");
    if (data.byteLength === 0 || data.byteLength > DATA_CHANNEL_FRAGMENT) {
      throw new Error("invalid_frame");
    }
    try {
      this.raw.send(data);
    } catch {
      this.close();
      throw new Error("rtc_send_failed");
    }
  }

  addEventListener(
    type: DataChannelEvent["type"],
    listener: (event: DataChannelEvent) => void,
  ): void {
    if (this.stopped) return;
    let group = this.listeners.get(type);
    if (!group) {
      group = new Set();
      this.listeners.set(type, group);
    }
    group.add(listener);
  }

  removeEventListener(
    type: DataChannelEvent["type"],
    listener: (event: DataChannelEvent) => void,
  ): void {
    this.listeners.get(type)?.delete(listener);
  }

  private emit(ev: DataChannelEvent): void {
    if (this.stopped && ev.type !== "close") return;
    for (const fn of [...(this.listeners.get(ev.type) ?? [])]) fn(ev);
  }

  close(): void {
    if (this.stopped) return;
    this.stopped = true;
    for (const off of this.removers) off();
    this.removers.length = 0;
    try {
      this.raw.close();
    } finally {
      this.emit({ type: "close" });
      this.listeners.clear();
    }
  }
}

function makeRtcPeerFactory(rawFactory: HarmonyRtcFactory): RtcPeerFactory {
  return ({ role, signal, stunUrl }): RtcPeerLike => {
    if (role !== "initiator") throw new Error("rtc_initiator_only");
    signal.throwIfAborted();
    const allowStun = stunUrl !== undefined;
    const raw = rawFactory(stunUrl);
    let channel: AdaptedDataChannel | undefined;
    let closed = false;
    let reflexive = false;
    let gathered = false;
    let disconnectedTimer: ReturnType<typeof setTimeout> | undefined;
    const candidates = new Set<(value: string) => void>();
    const gatherWaits = new Set<() => void>();
    const waiting = new Set<{ reject(error: Error): void }>();

    const close = () => {
      if (closed) return;
      closed = true;
      clearTimeout(disconnectedTimer);
      offCand();
      offState();
      signal.removeEventListener("abort", close);
      for (const w of [...waiting]) w.reject(new Error("rtc_peer_closed"));
      for (const wake of [...gatherWaits]) wake();
      candidates.clear();
      try {
        channel?.close();
      } finally {
        raw.close();
      }
    };

    const offCand = raw.onIceCandidate((value) => {
      if (closed) return;
      let parsed: ReturnType<typeof parseRtcCandidate>;
      try {
        parsed = parseRtcCandidate(value, allowStun);
      } catch {
        return close();
      }
      if (!parsed) gathered = true;
      else if (rtcCandidateType(parsed.candidate) === "srflx") reflexive = true;
      if (reflexive || gathered) {
        for (const wake of [...gatherWaits]) wake();
      }
      for (const fn of [...candidates]) fn(value);
    });

    const offState = raw.onStateChange((iceState, connState) => {
      if (closed) return;
      const verdict = iceVerdict(iceState, connState);
      if (verdict === "close") return close();
      if (verdict === "ok") {
        clearTimeout(disconnectedTimer);
        disconnectedTimer = undefined;
      } else {
        disconnectedTimer ??= setTimeout(close, ICE_DISCONNECTED_GRACE_MS);
      }
    });

    signal.addEventListener("abort", close, { once: true });
    if (signal.aborted) close();

    const active = () => {
      if (closed) throw new Error("rtc_peer_closed");
      signal.throwIfAborted();
    };

    return {
      createDataChannel(): DataChannelLike {
        active();
        if (channel) throw new Error("rtc_channel_exists");
        channel = new AdaptedDataChannel(raw.createDataChannel("pibot-link"));
        return channel;
      },
      async waitDataChannel(ch?: DataChannelLike): Promise<DataChannelLike> {
        active();
        const current = channel;
        if (!current || (ch && ch !== current)) throw new Error("invalid_rtc_channel");
        if (current.readyState === "open") return current;
        await new Promise<void>((resolve, reject) => {
          const cleanup = () => {
            clearTimeout(timer);
            current.removeEventListener("open", onOpen);
            current.removeEventListener("close", onFail);
            current.removeEventListener("error", onFail);
            waiting.delete(waiter);
          };
          const waiter = {
            reject: (err: Error) => {
              cleanup();
              reject(err);
            },
          };
          const onOpen = () => {
            cleanup();
            resolve();
          };
          const onFail = () => waiter.reject(new Error("rtc_channel_closed"));
          const timer = setTimeout(() => {
            onFail();
            close();
          }, 15_000);
          waiting.add(waiter);
          current.addEventListener("open", onOpen);
          current.addEventListener("close", onFail);
          current.addEventListener("error", onFail);
          if (current.readyState === "open") onOpen();
          else if (current.readyState !== "connecting") onFail();
        });
        active();
        return current;
      },
      async createOffer(): Promise<string> {
        active();
        if (!channel) throw new Error("rtc_channel_missing");
        const sdp = await raw.createOfferSdp();
        active();
        if (allowStun && !reflexive && !gathered) {
          await new Promise<void>((resolve) => {
            const done = () => {
              clearTimeout(t);
              gatherWaits.delete(done);
              resolve();
            };
            const t = setTimeout(done, 3_000);
            gatherWaits.add(done);
          });
        }
        active();
        return dataOnlyRtcSdp(raw.getLocalSdp() || sdp, allowStun);
      },
      async acceptOffer(): Promise<string> {
        throw new Error("rtc_initiator_only");
      },
      async acceptAnswer(answer: string): Promise<void> {
        active();
        await raw.setRemoteAnswerSdp(dataOnlyRtcSdp(answer, allowStun));
        active();
      },
      async addCandidate(candidate: string): Promise<void> {
        active();
        const value = parseRtcCandidate(candidate, allowStun);
        await raw.addIceCandidateJson(value ? JSON.stringify(value) : "");
        active();
      },
      onCandidate(listener: (value: string) => void): () => void {
        active();
        candidates.add(listener);
        return () => {
          candidates.delete(listener);
        };
      },
      async pathStats(): Promise<PathStats> {
        active();
        const entries = await raw.getStatsEntries();
        const map = new Map<string, Record<string, unknown>>();
        for (const entry of entries) {
          if (
            entry &&
            typeof entry === "object" &&
            typeof (entry as { id?: unknown }).id === "string"
          ) {
            map.set((entry as { id: string }).id, entry as Record<string, unknown>);
          }
        }
        return rtcPathStats(map);
      },
      async selectedPathKind(): Promise<"lan" | "punched" | "relay" | "unknown"> {
        const entries = await raw.getStatsEntries();
        const map = new Map<string, Record<string, unknown>>();
        for (const entry of entries) {
          if (
            entry &&
            typeof entry === "object" &&
            typeof (entry as { id?: unknown }).id === "string"
          ) {
            map.set((entry as { id: string }).id, entry as Record<string, unknown>);
          }
        }
        return rtcPathStats(map).kind;
      },
      close,
    };
  };
}

export interface EncryptedSessionHandle {
  desktopId: string;
  desktopName: string;
  path: "lan" | "relay";
  lanAddresses: string[];
  callJson(method: string, paramsJson?: string): Promise<string>;
  close(): void;
}

function sanitizeLanUrls(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === "string" && item.startsWith("ws://") && item.length <= 256) {
      if (!out.includes(item) && out.length < 12) out.push(item);
    }
  }
  return out;
}

async function openLanAddress(
  WebSocket: SocketConstructor,
  url: string,
  credSeedB64: string,
  remoteStatic: Uint8Array,
  randomBytes: RandomBytes,
  createRtcPeer: RtcPeerFactory,
  signal: AbortSignal,
  onLog?: (msg: string) => void,
): Promise<{ port: Port; closed: AbortSignal; close(): void }> {
  const socket = new WebSocket(url);
  let lastWsErr = "";
  const onErr = (ev: unknown) => {
    const msg = (ev as { message?: string } | null)?.message ?? "";
    if (msg) lastWsErr = msg;
  };
  socket.addEventListener("error", onErr);
  const wire = lanSocket(socket, signal, () => {});
  const seed = unbase64(credSeedB64, 32);
  const keys = endpointKeys(seed);
  seed.fill(0);
  let stage = "ws_open";
  try {
    await new Promise<void>((resolve, reject) => {
      const stop = () => {
        cleanup();
        reject(new Error(lastWsErr ? `ws_err:${lastWsErr}` : "lan_socket_closed"));
      };
      const open = () => {
        cleanup();
        resolve();
      };
      const cleanup = () => {
        socket.removeEventListener("open", open);
        socket.removeEventListener("error", onErr);
        wire.transport.closed.removeEventListener("abort", stop);
      };
      socket.addEventListener("open", open);
      wire.transport.closed.addEventListener("abort", stop, { once: true });
      if (wire.transport.closed.aborted) stop();
    });
    stage = "noise";
    const channel = await establishNoise(wire.transport, {
      role: "initiator",
      staticSecret: keys.dhSecret,
      remoteStatic,
      random: randomBytes,
      prologue: LAN_PROLOGUE,
      signal,
      timeoutMs: 4_000,
    });
    stage = "lan_session";
    const encPort = encryptedPort(channel, wire.transport, { signal });
    const session = await lanPathSession({
      relay: signalingWire({
        port: encPort,
        closed: wire.transport.closed,
        close: async () => {
          encPort.dispose?.();
          await wire.close().catch(() => {});
        },
      }),
      role: "initiator",
      signal,
      reconnect: async () => {
        throw new Error("lan_signaling_closed");
      },
      async direct(sigPort: Port, active: AbortSignal): Promise<LinkWire> {
        stage = "webrtc_negotiate";
        onLog?.("lan.stage=webrtc_negotiate");
        const data = await negotiateDirect({
          port: sigPort,
          createPeer: createRtcPeer,
          role: "initiator",
          signal: active,
        });
        stage = "direct_noise";
        onLog?.("lan.stage=direct_noise");
        const directSeed = unbase64(credSeedB64, 32);
        const identity = endpointKeys(directSeed);
        directSeed.fill(0);
        try {
          const { channel: directChannel, transport } = await establishDirectNoise(data, {
            role: "initiator",
            staticSecret: identity.dhSecret,
            remoteStatic,
            random: randomBytes,
            signal: active,
          });
          const encrypted = encryptedPort(directChannel, transport, { signal: active });
          return {
            port: encrypted,
            closed: transport.closed,
            pathKind: data.pathKind,
            close: async () => {
              encrypted.dispose?.();
            },
          };
        } finally {
          destroyEndpoint(identity);
        }
      },
    });
    const current = session.current();
    return {
      port: current.port,
      closed: session.closed,
      close: () => {
        void session.close("closed");
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await wire.close().catch(() => {});
    throw new Error(`${stage}:${msg}`);
  } finally {
    destroyEndpoint(keys);
  }
}

async function tryConnectLan(
  WebSocket: SocketConstructor,
  urls: string[],
  credSeedB64: string,
  remoteStatic: Uint8Array,
  randomBytes: RandomBytes,
  createRtcPeer: RtcPeerFactory,
  onLog?: (msg: string) => void,
): Promise<{ port: Port; closed: AbortSignal; close(): void } | null> {
  if (urls.length === 0) return null;
  const raceUrls = urls.slice(0, 4);
  onLog?.(`lan.try count=${raceUrls.length} first=${raceUrls[0].split("/link/")[0]}`);
  const controllers = raceUrls.map(() => new AbortController());
  return await new Promise((resolve) => {
    let settled = false;
    let remaining = raceUrls.length;
    const deadline = setTimeout(() => {
      if (settled) return;
      settled = true;
      onLog?.("lan.timeout");
      for (const c of controllers) c.abort();
      resolve(null);
    }, 5_000);

    for (let i = 0; i < raceUrls.length; i++) {
      const idx = i;
      const url = raceUrls[idx];
      openLanAddress(
        WebSocket,
        url,
        credSeedB64,
        remoteStatic,
        randomBytes,
        createRtcPeer,
        controllers[idx].signal,
        onLog,
      )
        .then((conn) => {
          if (settled) {
            conn.close();
            return;
          }
          settled = true;
          clearTimeout(deadline);
          for (let j = 0; j < controllers.length; j++) {
            if (j !== idx) controllers[j].abort();
          }
          onLog?.(`lan.ok host=${url.split("/link/")[0]}`);
          resolve(conn);
        })
        .catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          onLog?.(`lan.err host=${url.split("/link/")[0]} err=${msg}`);
          remaining--;
          if (!settled && remaining <= 0) {
            settled = true;
            clearTimeout(deadline);
            resolve(null);
          }
        });
    }
  });
}

export async function connectEncryptedSession(
  credentialJson: string,
  createSocket: HarmonySocketFactory,
  randomBytes: RandomBytes,
  onEventJson: (eventName: string, payloadJson: string) => void,
  onClosed: (reason: string) => void,
  onLog?: (msg: string) => void,
  createRawRtcPeer?: HarmonyRtcFactory,
  onPathChange?: (path: "lan" | "punched" | "direct" | "relay") => void,
): Promise<EncryptedSessionHandle> {
  ensureGlobals(randomBytes);
  const cred = JSON.parse(credentialJson) as {
    seed: string;
    roomKey: string;
    publicKey: string;
    relay: string;
    lanAddresses?: unknown;
  };
  const seed = unbase64(cred.seed, 32);
  const keys = endpointKeys(seed);
  seed.fill(0);
  const key = unbase64(cred.roomKey, 32);
  const remoteStatic = dhPublic(unbase64(cred.publicKey, 32));
  const WebSocket = makeSocketConstructor(createSocket);

  const rtcPeerFactory = createRawRtcPeer ? makeRtcPeerFactory(createRawRtcPeer) : undefined;
  let stunUrl: string | undefined;

  let activePort: Port;
  let closedSignal: AbortSignal;
  let closeTransport: () => void;
  let path: "lan" | "relay" = "relay";
  let pathSession: PathSession | undefined;

  // SwitchingPort lets PathSession upgrade relay -> direct WebRTC transparently under createPeer.
  const msgListeners = new Set<(message: unknown) => void>();
  let detachActive: (() => void) | undefined;
  const bindPort = (next: Port) => {
    detachActive?.();
    activePort = next;
    detachActive = next.onMessage((message) => {
      for (const fn of [...msgListeners]) fn(message);
    });
  };
  const switchingPort: Port = {
    post(message: unknown) {
      activePort.post(message);
    },
    onMessage(listener: (message: unknown) => void) {
      msgListeners.add(listener);
      return () => {
        msgListeners.delete(listener);
      };
    },
  };

  const sessionAbort = new AbortController();
  const openRelayWire = async (active: AbortSignal, period?: number): Promise<LinkWire> => {
    const ticket = roomTicket(key, period);
    const room = await openRoom(
      WebSocket,
      cred.relay,
      ticket,
      AbortSignal.any([sessionAbort.signal, active]),
      15_000,
    );
    try {
      const channel = await establishNoise(room.transport, {
        role: "initiator",
        staticSecret: keys.dhSecret,
        remoteStatic,
        random: randomBytes,
        signal: room.signal,
        timeoutMs: 8_000,
      });
      const encPort = encryptedPort(channel, room.transport, { signal: room.signal });
      return {
        port: encPort,
        period: ticket.period,
        closed: room.signal,
        close: async () => {
          encPort.dispose?.();
          room.close();
        },
      };
    } catch (err) {
      room.close();
      throw err;
    }
  };

  const initialRelay = await openRelayWire(sessionAbort.signal);

  let directFailures = 0;

  if (rtcPeerFactory) {
    pathSession = new PathSession({
      relay: initialRelay,
      reconnect: (active: AbortSignal, period?: number) => openRelayWire(active, period),
      signal: sessionAbort.signal,
      role: "initiator",
      onEvent: (ev) => {
        onLog?.(`path.${ev.event}:${ev.path ?? ""}${ev.reason ? `(${ev.reason})` : ""}`);
      },
      async direct(sigPort: Port, active: AbortSignal): Promise<LinkWire> {
        if (directFailures >= 2) {
          onLog?.("direct.skip reason=repeated_failures");
          throw new DirectSkipped();
        }
        onLog?.(`direct.try stun=${stunUrl ? "yes" : "no"} attempt=${directFailures + 1}`);
        try {
          const data = await negotiateDirect({
            port: sigPort,
            stunEnabled: stunUrl !== undefined,
            createPeer: (rtc) => rtcPeerFactory({ ...rtc, stunUrl }),
            role: "initiator",
            signal: active,
          });
          const directSeed = unbase64(cred.seed, 32);
          const identity = endpointKeys(directSeed);
          directSeed.fill(0);
          try {
            const { channel: directChannel, transport } = await establishDirectNoise(data, {
              role: "initiator",
              staticSecret: identity.dhSecret,
              remoteStatic,
              random: randomBytes,
              signal: active,
            });
            const encrypted = encryptedPort(directChannel, transport, { signal: active });
            directFailures = 0;
            onLog?.(`direct.ok kind=${data.pathKind ?? "direct"}`);
            return {
              port: encrypted,
              closed: transport.closed,
              pathKind: data.pathKind,
              ...(data.pathStats ? { stats: data.pathStats } : {}),
              close: async () => {
                encrypted.dispose?.();
              },
            };
          } finally {
            destroyEndpoint(identity);
          }
        } catch (err) {
          directFailures++;
          const msg = err instanceof Error ? err.message : String(err);
          onLog?.(`direct.err=${msg} count=${directFailures}`);
          throw err;
        }
      },
    });
    bindPort(pathSession.current().port);
    closedSignal = pathSession.closed;
    closeTransport = () => {
      detachActive?.();
      sessionAbort.abort();
      void pathSession?.close("closed");
    };
  } else {
    bindPort(initialRelay.port);
    closedSignal = initialRelay.closed;
    closeTransport = () => {
      detachActive?.();
      sessionAbort.abort();
      void initialRelay.close();
    };
  }

  // Accept extra fields from newer/older desktop builds instead of failing strict Zod validation.
  const lenientMethods: Record<string, { params: z.ZodTypeAny; result: z.ZodTypeAny }> = {};
  for (const [name, def] of Object.entries(Methods)) {
    lenientMethods[name] = { params: def.params, result: z.any() };
  }
  const lenientEvents: Record<string, z.ZodTypeAny> = {};
  for (const name of Object.keys(Events)) {
    lenientEvents[name] = z.any();
  }
  const peer = createPeer(switchingPort, { methods: lenientMethods, events: lenientEvents });

  closedSignal.addEventListener("abort", () => {
    onClosed("disconnected");
  });

  // Forward key real-time desktop events to ArkTS UI.
  for (const evt of [
    "chat.message",
    "chat.delta",
    "chat.done",
    "chat.error",
    "sidebar.changed",
    "inbox.changed",
    "approval.requested",
    "approval.resolved",
    "runs.changed",
  ] as const) {
    try {
      (peer as unknown as { on(e: string, fn: (p: unknown) => void): () => void }).on(
        evt,
        (payload: unknown) => {
          onEventJson(evt, JSON.stringify(payload ?? {}));
        },
      );
    } catch {
      // Ignore if event name differs across desktop versions.
    }
  }

  const self = (await (
    peer as unknown as {
      call(
        m: string,
        p?: unknown,
        s?: AbortSignal,
      ): Promise<{
        desktopId?: string;
        desktopName?: string;
        lanAddresses?: unknown;
        linkKeepalive?: boolean;
        direct?: { stunUrl?: string };
      }>;
    }
  ).call("devices.self", undefined, AbortSignal.timeout(8_000))) as {
    desktopId?: string;
    desktopName?: string;
    lanAddresses?: unknown;
    linkKeepalive?: boolean;
    direct?: { stunUrl?: string };
  };

  if (self.direct?.stunUrl && typeof self.direct.stunUrl === "string") {
    stunUrl = self.direct.stunUrl;
  }

  if (pathSession && self.linkKeepalive) {
    pathSession.enableKeepalive();
    onLog?.("keepalive.on");
  }

  // Register onChange ONLY AFTER `devices.self` completes (PathSession schedules WebRTC upgrade on onChange).
  if (pathSession) {
    pathSession.onChange(async (nextPath) => {
      bindPort(nextPath.port);
      if (nextPath.path === "direct") {
        path = "lan";
        const reported =
          nextPath.kind === "lan" ? "lan" : nextPath.kind === "punched" ? "punched" : "direct";
        onPathChange?.(reported);
      } else {
        path = "relay";
        onPathChange?.("relay");
      }
    });
  }

  return {
    desktopId: self.desktopId ?? "desktop",
    desktopName: self.desktopName ?? "Pi Bot Desktop",
    path,
    lanAddresses: sanitizeLanUrls(self.lanAddresses),
    async callJson(method: string, paramsJson?: string): Promise<string> {
      const params = paramsJson ? (JSON.parse(paramsJson) as unknown) : undefined;
      const result = await (
        peer as unknown as {
          call(m: string, p?: unknown, s?: AbortSignal): Promise<unknown>;
        }
      ).call(method, params, AbortSignal.timeout(15_000));
      return JSON.stringify(result ?? null);
    },
    close(): void {
      destroyEndpoint(keys);
      key.fill(0);
      closeTransport();
    },
  };
}
