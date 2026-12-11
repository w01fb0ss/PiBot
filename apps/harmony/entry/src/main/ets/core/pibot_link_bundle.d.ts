export interface HarmonyRawSocket {
  send(data: string | ArrayBuffer | Uint8Array): void;
  close(code?: number, reason?: string): void;
  onOpen(listener: () => void): () => void;
  onMessage(listener: (data: string | Uint8Array) => void): () => void;
  onClose(listener: (code: number, reason: string) => void): () => void;
  onError(listener: (message: string) => void): () => void;
}

export type HarmonySocketFactory = (url: string) => HarmonyRawSocket;
export type HarmonyRandomBytes = (length: number) => Uint8Array;

export interface DecodedPairingInfo {
  computerName: string;
  relay: string;
  expiresAt: number;
}

export interface PairWithDesktopResult {
  computerName: string;
  relay: string;
  publicKey: string;
  safetyCode: string;
  credentialJson: string;
}

export interface EncryptedSessionHandle {
  desktopId: string;
  desktopName: string;
  path: "lan" | "relay";
  lanAddresses: Array<string>;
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

export declare function decodePairingCode(qr: string): DecodedPairingInfo;

export declare function pairWithDesktop(
  qr: string,
  deviceName: string,
  createSocket: HarmonySocketFactory,
  randomBytes: HarmonyRandomBytes,
  onStage?: (stage: string) => void,
): Promise<PairWithDesktopResult>;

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
  getStatsEntries(): Promise<Array<Object>>;
  onIceCandidate(fn: (json: string) => void): () => void;
  onStateChange(fn: (iceState: string, connState: string) => void): () => void;
  close(): void;
}

export type HarmonyRtcFactory = (stunUrl?: string) => HarmonyRawRtcPeer;

export declare function connectEncryptedSession(
  credentialJson: string,
  createSocket: HarmonySocketFactory,
  randomBytes: HarmonyRandomBytes,
  onEventJson: (eventName: string, payloadJson: string, seq?: number) => void,
  onClosed: (reason: string) => void,
  onLog?: (msg: string) => void,
  createRawRtcPeer?: HarmonyRtcFactory,
  onPathChange?: (path: "lan" | "punched" | "direct" | "relay") => void,
): Promise<EncryptedSessionHandle>;
