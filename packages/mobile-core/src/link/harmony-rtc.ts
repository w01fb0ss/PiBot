// @ohos/webrtc DataChannel / PeerConnection adapter for the shared direct-path negotiation.
import {
  DATA_CHANNEL_FRAGMENT,
  type DataChannelEvent,
  type DataChannelLike,
  dataOnlyRtcSdp,
  ICE_DISCONNECTED_GRACE_MS,
  iceVerdict,
  type PathStats,
  parseRtcCandidate,
  type RtcPeerFactory,
  type RtcPeerLike,
  rtcCandidateType,
  rtcPathStats,
} from "@pibot/link";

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

export function makeRtcPeerFactory(rawFactory: HarmonyRtcFactory): RtcPeerFactory {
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
