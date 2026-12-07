import { z } from "zod";

export const MAX_PAIRED_COMPUTERS = 16;

export const HarmonyPushTokenSchema = z
  .string()
  .max(256)
  .regex(/^HarmonyPushToken\[[A-Za-z0-9_.:-]{1,220}\]$/);

export const PairedComputerSchema = z.strictObject({
  id: z.string().min(1).max(128),
  name: z.string().min(1).max(200),
  relay: z.url().refine((value) => {
    const parsed = new URL(value);
    return (
      parsed.protocol === "wss:" &&
      !parsed.username &&
      !parsed.password &&
      !parsed.search &&
      !parsed.hash
    );
  }, "Relay URL must be a clean wss:// endpoint"),
  publicKey: z.string().min(1).max(512),
  safetyCode: z.string().regex(/^\d{6}$/),
  pairedAt: z.iso.datetime(),
  lastOnlineAt: z.iso.datetime().optional(),
});

export type PairedComputer = z.infer<typeof PairedComputerSchema>;

export const PairingDraftSchema = z.strictObject({
  computerId: z.string().min(1).max(128),
  computerName: z.string().min(1).max(200),
  relay: z.url(),
  publicKey: z.string().min(1).max(512),
  safetyCode: z.string().regex(/^\d{6}$/),
  /** Held strictly in runtime memory until 6-digit safety code confirmation. */
  credential: z.string().min(1).max(1024),
});

export type PairingDraft = z.infer<typeof PairingDraftSchema>;

export type ConnectionPath = "offline" | "connecting" | "lan" | "direct" | "relay";

export interface ConnectionSnapshot {
  computerId: string | null;
  computerName: string | null;
  path: ConnectionPath;
  lastOnlineAt: string | null;
  reconnectAttempt: number;
  error: string | null;
}

export interface ConversationSummary {
  id: string;
  kind: "bot" | "group";
  name: string;
  topicId: string;
  avatarTone: string;
  lastMessagePreview: string;
  updatedAt: string;
  unreadCount: number;
  offlineReplyEnabled: boolean;
}

export interface ChatMessageItem {
  id: string;
  clientId?: string;
  conversationId: string;
  role: "user" | "assistant" | "system";
  senderName: string;
  text: string;
  createdAt: string;
  status: "queued" | "streaming" | "sent" | "failed";
  toolSummary?: string;
}

export interface ApprovalCardItem {
  id: string;
  botName: string;
  actionTitle: string;
  summary: string;
  directory?: string;
  riskLevel: "standard" | "dangerous";
  rememberable: boolean;
  desktopOnly: boolean;
  desktopOnlyReason?: "login" | "outbound_draft" | "computer_control";
  policySteps: string[];
  expiresAt: string;
}

export interface TaskRunItem {
  id: string;
  kind: "single" | "group" | "routine";
  title: string;
  botName: string;
  status: "running" | "paused" | "waiting_approval" | "completed" | "failed";
  progressText: string;
  progressPercent: number;
  updatedAt: string;
}

export interface TodoItem {
  id: string;
  title: string;
  date: string;
  time?: string;
  endDate?: string;
  color: string;
  sticker?: string;
  completed: boolean;
  syncState: "synced" | "pending_sync";
  updatedAt: string;
}

export interface PhoneDataSwitches {
  computerId: string;
  photosEnabled: boolean;
  /** Always false on HarmonyOS NEXT; exposed explicitly so UI can explain the OS boundary. */
  smsOtpEnabled: boolean;
  smsOtpSupported: boolean;
  recentReads: Array<{
    id: string;
    kind: "photos" | "sms";
    summary: string;
    at: string;
  }>;
}

export interface OfflineLedgerEntry {
  id: string;
  provider: string;
  model: string;
  messageCount: number;
  at: string;
}

export interface OfflineReplyConfig {
  enabled: boolean;
  syncedModels: Array<{ provider: string; model: string }>;
  enabledBotIds: string[];
  ledger: OfflineLedgerEntry[];
}
