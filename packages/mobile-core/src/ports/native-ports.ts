/**
 * Platform-independent Native Port contracts for Pi Bot mobile shells
 * (Expo Android/iOS and HarmonyOS NEXT ArkTS).
 *
 * Business code in `@pibot/mobile-core` depends exclusively on these ports;
 * concrete OS implementations (AssetStoreKit, ArkData, UserAuthKit, NetworkKit,
 * ScanKit, PushKit, ShareKit, etc.) are injected at the application edge.
 */

export type MobilePlatform = "harmony" | "android" | "ios";

/** Hardware-backed secret storage (HarmonyOS Asset Store Kit / HUKS, Expo SecureStore). */
export interface SecureStorePort {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

/** Local relational/KV persistence (HarmonyOS ArkData relationalStore, Expo SQLite). */
export interface SqlitePort {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
  removePrefix(prefix: string): Promise<void>;
  listPrefix(prefix: string): Promise<Array<{ key: string; value: string }>>;
  close(): Promise<void>;
}

/** Cryptographically secure random bytes (HarmonyOS CryptoArchitectureKit, Expo Crypto). */
export interface CryptoPort {
  randomBytes(length: number): Uint8Array;
  randomUuid(): string;
}

/** Biometric or device PIN gate (HarmonyOS UserAuthenticationKit, Expo LocalAuthentication). */
export interface BiometricAuthResult {
  verified: boolean;
  reason?: "cancelled" | "unavailable" | "failed";
}

export interface BiometricPort {
  isAvailable(): Promise<boolean>;
  authenticate(reason: string): Promise<BiometricAuthResult>;
}

/** Minimal WebSocket handle bridged from OS NetworkKit / global WebSocket. */
export interface NativeWebSocketHandle {
  send(data: string | Uint8Array): void;
  close(code?: number, reason?: string): void;
  onOpen(listener: () => void): () => void;
  onMessage(listener: (data: string | Uint8Array) => void): () => void;
  onClose(listener: (code: number, reason: string) => void): () => void;
  onError(listener: (message: string) => void): () => void;
}

export interface WebSocketPort {
  connect(url: string): NativeWebSocketHandle;
}

/** Local network mDNS discovery (HarmonyOS NetworkKit mdns, RN Zeroconf). */
export interface DiscoveredLanEndpoint {
  desktopId: string;
  host: string;
  port: number;
}

export interface MdnsPort {
  discover(timeoutMs: number): Promise<DiscoveredLanEndpoint[]>;
}

/** Optional WebRTC DataChannel port for STUN hole-punching (absent in Phase 1 HarmonyOS MVP). */
export interface WebRtcDataPort {
  readonly supported: boolean;
  openDataChannel?(offerSdp: string, stunUrls: readonly string[]): Promise<{ answerSdp: string }>;
}

/** System media / photo library access (HarmonyOS MediaLibraryKit / PhotoViewPicker). */
export interface MediaItemSummary {
  id: string;
  kind: "photo" | "video";
  name: string;
  mimeType: string;
  bytes: number;
  createdAt: string;
}

export interface MediaPort {
  pickMedia(maxCount: number): Promise<MediaItemSummary[]>;
  listRecentForDesktop(limit: number): Promise<MediaItemSummary[]>;
  readThumbnailBase64(id: string): Promise<string | null>;
}

/** Sandbox file storage and system document picker (HarmonyOS CoreFileKit). */
export interface PickedFile {
  id: string;
  name: string;
  mimeType: string;
  bytes: number;
  uri: string;
}

export interface FilePort {
  pickDocuments(maxCount: number): Promise<PickedFile[]>;
  readChunkBase64(uri: string, offset: number, length: number): Promise<string>;
  deleteCachedFile(blobId: string): Promise<void>;
  clearCache(): Promise<void>;
}

/** SMS OTP port: explicitly reports unsupported on HarmonyOS NEXT per PiBot Hard Rule #4. */
export interface SmsOtpResult {
  supported: boolean;
  code?: string;
  reason?: "unsupported_on_harmony" | "permission_denied" | "not_found";
}

export interface SmsPort {
  readonly supported: boolean;
  readLatestOtp(maxAgeSeconds: number): Promise<SmsOtpResult>;
}

/** Push registration, local notifications, and HarmonyOS Live View (实况窗). */
export type PushStatus = "ready" | "unconfigured" | "unsupported";

export interface LocalNoticePayload {
  id: string;
  title: string;
  body: string;
  channel: "approvals" | "tasks";
  route: string;
}

export interface LiveViewPayload {
  taskId: string;
  title: string;
  subtitle: string;
  progress: number;
  status: "running" | "waiting_approval" | "completed" | "failed";
}

export interface PushPort {
  availability(): Promise<PushStatus>;
  getPushToken(): Promise<string | null>;
  showLocalNotice(payload: LocalNoticePayload): Promise<void>;
  updateLiveView?(payload: LiveViewPayload): Promise<void>;
  endLiveView?(taskId: string): Promise<void>;
}

/** Aggregate native ports injected by each mobile shell at process startup. */
export interface MobileNativePorts {
  readonly platform: MobilePlatform;
  readonly appVersion: string;
  readonly secureStore: SecureStorePort;
  readonly sqlite: SqlitePort;
  readonly crypto: CryptoPort;
  readonly biometric: BiometricPort;
  readonly webSocket: WebSocketPort;
  readonly mdns: MdnsPort;
  readonly webRtc?: WebRtcDataPort;
  readonly media: MediaPort;
  readonly files: FilePort;
  readonly sms: SmsPort;
  readonly push: PushPort;
}
