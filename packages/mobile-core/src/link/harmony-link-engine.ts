import {
  acceptIdentity,
  base64url,
  createEndpoint,
  DirectSkipped,
  decodePairing,
  deriveRoomKey,
  destroyEndpoint,
  dhPublic,
  encryptedPort,
  endpointKeys,
  establishDirectNoise,
  establishNoise,
  identityProof,
  type LinkWire,
  negotiateDirect,
  PathSession,
  pairingPrologue,
  pairingRoom,
  type RandomBytes,
  roomTicket,
  safetyCode,
  sharedSecret,
  unbase64,
} from "@pibot/link";
import { Events, Methods } from "@pibot/protocol";
import { createPeer, type Port } from "@pibot/protocol-base";
import { z } from "zod";
import { ensureGlobals } from "./harmony-globals.ts";
import {
  type HarmonySocketFactory,
  makeSocketConstructor,
  openRoom,
} from "./harmony-relay-socket.ts";
import { type HarmonyRtcFactory, makeRtcPeerFactory } from "./harmony-rtc.ts";
import { createLenient, lenientEvents, lenientMethods } from "./lenient.ts";

export type { HarmonyRawSocket, HarmonySocketFactory } from "./harmony-relay-socket.ts";
export type { HarmonyRawDataChannel, HarmonyRawRtcPeer, HarmonyRtcFactory } from "./harmony-rtc.ts";

// Stored credential written at pairing time; parsed at the boundary before any key material is used.
const StoredCredentialSchema = z.object({
  seed: z.string().min(1).max(128),
  roomKey: z.string().min(1).max(128),
  publicKey: z.string().min(1).max(128),
  relay: z
    .string()
    .regex(/^wss?:\/\//)
    .max(512),
  lanAddresses: z.array(z.string().max(256)).max(12).optional(),
});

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
  onStage?.("pairStageRelay1");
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
    onStage?.("pairStageNoise2");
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
    onStage?.("pairStageIdentity3");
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

export interface EncryptedSessionHandle {
  desktopId: string;
  desktopName: string;
  path: "lan" | "relay";
  lanAddresses: string[];
  eventStreamId?: string;
  eventStreamSeq?: number;
  supportsRoutineProposals: boolean;
  supportsGroupEvidence: boolean;
  supportsRelayReason: boolean;
  supportsEndpointCapabilities: boolean;
  resumeEvents(afterSeq: number): Promise<number>;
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

export async function connectEncryptedSession(
  credentialJson: string,
  createSocket: HarmonySocketFactory,
  randomBytes: RandomBytes,
  onEventJson: (eventName: string, payloadJson: string, seq?: number) => void,
  onClosed: (reason: string) => void,
  onLog?: (msg: string) => void,
  createRawRtcPeer?: HarmonyRtcFactory,
  onPathChange?: (path: "lan" | "punched" | "direct" | "relay") => void,
): Promise<EncryptedSessionHandle> {
  ensureGlobals(randomBytes);
  const cred = StoredCredentialSchema.parse(JSON.parse(credentialJson));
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

  // Any failure before the handle is returned must wipe key material and release the relay.
  let initialRelay: LinkWire | undefined;
  const failSetup = (err: unknown): never => {
    sessionAbort.abort();
    try {
      if (pathSession) void pathSession.close("user");
      else if (initialRelay) void initialRelay.close();
    } finally {
      destroyEndpoint(keys);
      key.fill(0);
    }
    throw err;
  };
  try {
    initialRelay = await openRelayWire(sessionAbort.signal);
  } catch (err) {
    return failSetup(err);
  }
  const relayWire: LinkWire = initialRelay;

  let directFailures = 0;

  if (rtcPeerFactory) {
    pathSession = new PathSession({
      relay: relayWire,
      reconnect: (active: AbortSignal, period?: number) => openRelayWire(active, period),
      signal: sessionAbort.signal,
      role: "initiator",
      onEvent: (ev) => {
        const info = ev as { event: string; path?: string; reason?: string };
        onLog?.(`path.${info.event}:${info.path ?? ""}${info.reason ? `(${info.reason})` : ""}`);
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
      void pathSession?.close("user");
    };
  } else {
    bindPort(relayWire.port);
    closedSignal = relayWire.closed;
    closeTransport = () => {
      detachActive?.();
      sessionAbort.abort();
      void relayWire.close();
    };
  }

  // Same reading rules as apps/mobile: unknown keys from a newer desktop are stripped, known
  // fields keep their schema checks; requests the phone sends stay strict.
  const lenient = createLenient();
  const baseMethods = lenientMethods(Methods, lenient);
  const methodsWithDiag = new Proxy(baseMethods, {
    get(target, prop, receiver) {
      const entry = Reflect.get(target, prop, receiver) as
        | { params: z.ZodType; result: z.ZodType }
        | undefined;
      if (!entry || typeof prop !== "string") return entry;
      const origResult = entry.result;
      return {
        ...entry,
        result: new Proxy(origResult, {
          get(rTarget, rProp, rReceiver) {
            if (rProp === "safeParse") {
              return (val: unknown) => {
                const parsed = origResult.safeParse(val);
                if (!parsed.success) {
                  const summary = parsed.error.issues
                    .slice(0, 6)
                    .map((i) => `${i.path.join(".")}:${i.code}:${i.message}`)
                    .join(" | ");
                  onLog?.(`rpc.result_invalid method=${prop} ${summary}`);
                }
                return parsed;
              };
            }
            return Reflect.get(rTarget, rProp, rReceiver);
          },
        }),
      };
    },
  });
  const peer = createPeer(switchingPort, {
    methods: methodsWithDiag,
    events: lenientEvents(Events, lenient),
  });

  // Forward all real-time desktop events in the protocol catalog to ArkTS UI with sequence numbers.
  for (const evt of Object.keys(Events)) {
    try {
      (
        peer as unknown as {
          on(e: string, fn: (p: unknown, meta?: { seq?: number }) => void): () => void;
        }
      ).on(evt, (payload: unknown, meta?: { seq?: number }) => {
        onEventJson(evt, JSON.stringify(payload ?? {}), meta?.seq);
      });
    } catch {
      // Ignore if event name differs across desktop versions.
    }
  }

  type SelfInfo = {
    desktopId?: string;
    desktopName?: string;
    lanAddresses?: unknown;
    linkKeepalive?: boolean | number;
    endpointCapabilities?: number;
    relayReason?: number;
    groupEvidence?: number;
    routineProposals?: number;
    eventStream?: { id?: string; seq?: number };
    direct?: { stunUrl?: string };
  };
  let self: SelfInfo;
  try {
    const selfCaps = {
      extendedThinking: 1 as const,
      runOrigin: 2 as const,
      groupEvidence: 1 as const,
      memoryLayers: 1 as const,
    };
    const callPeer = peer as unknown as {
      call(m: string, p?: unknown, s?: AbortSignal): Promise<SelfInfo>;
    };
    try {
      self = (await callPeer.call(
        "devices.self",
        selfCaps,
        AbortSignal.timeout(8_000),
      )) as SelfInfo;
    } catch {
      // Older desktop builds reject unknown devices.self capability keys; fall back cleanly.
      self = (await callPeer.call(
        "devices.self",
        undefined,
        AbortSignal.timeout(8_000),
      )) as SelfInfo;
    }
  } catch (err) {
    detachActive?.();
    return failSetup(err);
  }

  // Only report closure once the handle exists; a setup failure is reported by the thrown error.
  closedSignal.addEventListener("abort", () => {
    onClosed("disconnected");
  });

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
    eventStreamId: self.eventStream?.id,
    eventStreamSeq: self.eventStream?.seq,
    supportsRoutineProposals: self.routineProposals === 1,
    supportsGroupEvidence: self.groupEvidence === 1,
    supportsRelayReason: self.relayReason === 1,
    supportsEndpointCapabilities: self.endpointCapabilities === 1,
    async resumeEvents(afterSeq: number): Promise<number> {
      const resumed = (await (
        peer as unknown as {
          call(
            m: string,
            p?: unknown,
            s?: AbortSignal,
          ): Promise<Array<{ method?: string; params?: { seq?: number; payload?: unknown } }>>;
        }
      ).call("events.resume", { afterSeq }, AbortSignal.timeout(10_000))) as Array<{
        method?: string;
        params?: { seq?: number; payload?: unknown };
      }>;
      if (!Array.isArray(resumed)) return 0;
      for (const item of resumed) {
        if (item?.method) {
          onEventJson(item.method, JSON.stringify(item.params?.payload ?? {}), item.params?.seq);
        }
      }
      return resumed.length;
    },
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
