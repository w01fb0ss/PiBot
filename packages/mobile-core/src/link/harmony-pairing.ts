import {
  acceptIdentity,
  base64url,
  createEndpoint,
  decodePairing,
  deriveRoomKey,
  destroyEndpoint,
  dhPublic,
  encryptedPort,
  establishNoise,
  identityProof,
  pairingPrologue,
  pairingRoom,
  type RandomBytes,
  safetyCode,
  sharedSecret,
  unbase64,
} from "@pibot/link";
import { z } from "zod";
import { ensureGlobals } from "./harmony-globals.ts";
import {
  type HarmonySocketFactory,
  makeSocketConstructor,
  openRoom,
} from "./harmony-relay-socket.ts";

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
