import { IdSchema } from "@pibot/protocol-base";
import { z } from "zod";

/** Messaging apps Pi can be reached through. Each has exactly one account: Pi. */
export const ChannelPlatformSchema = z.enum([
  "telegram",
  "feishu",
  "dingtalk",
  "wecom",
  "slack",
  "discord",
]);
export type ChannelPlatform = z.infer<typeof ChannelPlatformSchema>;
export const CHANNEL_PLATFORMS = ChannelPlatformSchema.options;

const secret = z.string().min(1).max(4096);
const appId = z.string().trim().min(1).max(200);
/** What the person pastes from the platform's developer console; stored only in the secret store. */
export const ChannelCredentialsSchema = z.discriminatedUnion("platform", [
  z.strictObject({ platform: z.literal("telegram"), token: secret }),
  z.strictObject({ platform: z.literal("feishu"), appId, appSecret: secret, lark: z.boolean() }),
  z.strictObject({ platform: z.literal("dingtalk"), clientId: appId, clientSecret: secret }),
  z.strictObject({ platform: z.literal("wecom"), botId: appId, secret }),
  z.strictObject({ platform: z.literal("slack"), botToken: secret, appToken: secret }),
  z.strictObject({ platform: z.literal("discord"), token: secret }),
]);
export type ChannelCredentials = z.infer<typeof ChannelCredentialsSchema>;

/** Fixed codes only: never a platform's own error text, which can echo tokens or addresses. */
export const ChannelFailureSchema = z.enum([
  "credentials_invalid",
  "permission_missing",
  "app_not_published",
  "network_unreachable",
  "rate_limited",
  "taken_by_other_computer",
  "session_expired",
  "platform_unavailable",
  "unsupported",
  "secrets_unavailable",
  "internal",
]);
export type ChannelFailure = z.infer<typeof ChannelFailureSchema>;

export const ChannelStatusSchema = z.enum(["off", "connecting", "connected", "error"]);

export const ChannelAccountSchema = z.strictObject({
  id: IdSchema,
  platform: ChannelPlatformSchema,
  /** The platform's own name for Pi's bot (e.g. a Telegram @username), shown in Settings. */
  label: z.string().max(200).nullable(),
  enabled: z.boolean(),
  status: ChannelStatusSchema,
  failure: ChannelFailureSchema.nullable(),
  connectedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type ChannelAccount = z.infer<typeof ChannelAccountSchema>;

/** Who a message may be routed to. `null` targets in a list mean "anyone". */
export const ChannelTargetSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("bot"), botId: IdSchema }),
  z.strictObject({ kind: z.literal("group"), groupId: IdSchema }),
]);
export type ChannelTarget = z.infer<typeof ChannelTargetSchema>;

/**
 * The owner can reach every Bot and group and approve; an authorized person reaches only what the
 * owner allowed (default: Pi only) and never approves.
 */
export const ChannelPersonSchema = z.strictObject({
  id: IdSchema,
  accountId: IdSchema,
  displayName: z.string().max(200),
  /** True when the platform has supplied only an account identifier. */
  nameUnresolved: z.literal(true).optional(),
  role: z.enum(["owner", "authorized"]),
  /** null: every Bot and group (owner); otherwise the allowed targets. Pi is always allowed. */
  allowed: z.array(ChannelTargetSchema).max(500).nullable(),
  createdAt: z.iso.datetime(),
});
export type ChannelPerson = z.infer<typeof ChannelPersonSchema>;

export const PairingCodeSchema = z.string().regex(/^[A-HJ-NP-Z2-9]{8}$/);
/** Someone asked Pi for access in a private chat; the owner confirms by matching the code. */
export const ChannelPairingSchema = z.strictObject({
  id: IdSchema,
  accountId: IdSchema,
  displayName: z.string().max(200),
  nameUnresolved: z.literal(true).optional(),
  code: PairingCodeSchema,
  /** The first confirmed request on an account makes its sender the owner. */
  role: z.enum(["owner", "authorized"]),
  expiresAt: z.iso.datetime(),
});
export type ChannelPairing = z.infer<typeof ChannelPairingSchema>;

/** One chat on the platform: a private chat with a person, or a group Pi was added to. */
export const ChannelConversationSchema = z.strictObject({
  id: IdSchema,
  accountId: IdSchema,
  kind: z.enum(["dm", "group"]),
  title: z.string().max(200),
  /** dm: the person; group: null. */
  personId: IdSchema.nullable(),
  /** Where a message with no reply, topic or mention goes; null until the owner sets up a group. */
  target: ChannelTargetSchema.nullable(),
  status: z.enum(["pending", "active", "blocked"]),
  /** Group only: people in it who may direct Bots (in addition to the owner). */
  directors: z.array(IdSchema).max(200),
  lastMessageAt: z.iso.datetime().nullable(),
});
export type ChannelConversation = z.infer<typeof ChannelConversationSchema>;

export const ChannelNotifyEventSchema = z.enum([
  "approval",
  "question",
  "reply_done",
  "run_failed",
  "routine_done",
  "group_plan",
  "background_done",
]);
export type ChannelNotifyEvent = z.infer<typeof ChannelNotifyEventSchema>;
const minuteOfDay = z.number().int().min(0).max(1439);
export const ChannelNotifySettingsSchema = z.strictObject({
  /** Private chats with the owner that receive approvals and notifications. */
  targets: z.array(IdSchema).max(8),
  // Partial: settings saved by an older version lack newer events, which then take their default.
  events: z.partialRecord(ChannelNotifyEventSchema, z.boolean()),
  /** Notifications about desktop or phone conversations carry a short summary of the content. */
  summaries: z.boolean(),
  /** Local time; approvals still arrive, other notices wait and are merged. */
  quiet: z.strictObject({ from: minuteOfDay, to: minuteOfDay }).nullable(),
  /** Approval cards in the owner's private chat (buttons or numbered replies). */
  approvals: z.boolean(),
});
export type ChannelNotifySettings = z.infer<typeof ChannelNotifySettingsSchema>;
export const DEFAULT_NOTIFY_EVENTS: Record<ChannelNotifyEvent, boolean> = {
  approval: true,
  question: true,
  reply_done: true,
  run_failed: true,
  routine_done: true,
  group_plan: true,
  background_done: false,
};

/** An extra name a Bot or group answers to in mentions and slash commands (e.g. pinyin). */
export const ChannelAliasSchema = z.strictObject({
  target: ChannelTargetSchema,
  alias: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9_]{1,31}$/),
});
export type ChannelAlias = z.infer<typeof ChannelAliasSchema>;

/** Parses the messaging-app source metadata persisted on a user message's `usage` record. */
export const MessageChannelSourceSchema = z.object({
  platform: ChannelPlatformSchema,
  role: z.enum(["owner", "authorized"]),
  senderName: z.string().max(200).optional(),
});
export type MessageChannelSource = z.infer<typeof MessageChannelSourceSchema>;

export function messageChannelSource(usage: unknown): MessageChannelSource | undefined {
  if (!usage || typeof usage !== "object" || Array.isArray(usage)) return undefined;
  const raw = (usage as Record<string, unknown>).channel;
  const parsed = MessageChannelSourceSchema.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}
