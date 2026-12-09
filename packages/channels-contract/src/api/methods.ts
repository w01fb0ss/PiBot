import { IdSchema } from "@pibot/protocol-base";
import { z } from "zod";
import {
  ChannelAccountSchema,
  ChannelAliasSchema,
  ChannelConversationSchema,
  ChannelCredentialsSchema,
  ChannelNotifySettingsSchema,
  ChannelPairingSchema,
  ChannelPersonSchema,
  ChannelPlatformSchema,
  ChannelTargetSchema,
} from "./entities.ts";

const page = z.strictObject({
  after: z.string().max(200).optional(),
  limit: z.number().int().min(1).max(100).default(50),
});
const nextAfter = z.string().max(200).nullable();

/** Desktop and CLI only. Phones and messaging apps never reach these. */
export const ChannelMethods = {
  "channels.list": {
    params: z.strictObject({}),
    result: z.strictObject({ accounts: z.array(ChannelAccountSchema).max(16) }),
  },
  /**
   * Connects Pi's bot on a messaging platform. The person read what passes through the platform's
   * servers first (`disclosureAccepted`).
   */
  "channels.connect": {
    params: z.strictObject({
      credentials: ChannelCredentialsSchema,
      disclosureAccepted: z.literal(true),
    }),
    result: ChannelAccountSchema,
  },
  "channels.setEnabled": {
    params: z.strictObject({ id: IdSchema, enabled: z.boolean() }),
    result: ChannelAccountSchema,
  },
  /** Forgets the account, its credentials, people and chat mappings (Pi Bot conversations stay). */
  "channels.remove": {
    params: z.strictObject({ id: IdSchema }),
    result: z.null(),
  },
  "channels.pairing.list": {
    params: z.strictObject({ accountId: IdSchema.optional() }),
    result: z.strictObject({ requests: z.array(ChannelPairingSchema).max(48) }),
  },
  "channels.pairing.resolve": {
    params: z.strictObject({ id: IdSchema, approve: z.boolean() }),
    result: z.null(),
  },
  "channels.people.list": {
    params: z.strictObject({ accountId: IdSchema, ...page.shape }),
    result: z.strictObject({ items: z.array(ChannelPersonSchema), nextAfter }),
  },
  "channels.people.update": {
    params: z.strictObject({
      id: IdSchema,
      allowed: z.array(ChannelTargetSchema).max(500).nullable(),
    }),
    result: ChannelPersonSchema,
  },
  "channels.people.remove": {
    params: z.strictObject({ id: IdSchema }),
    result: z.null(),
  },
  "channels.conversations.list": {
    params: z.strictObject({ accountId: IdSchema.optional(), ...page.shape }),
    result: z.strictObject({ items: z.array(ChannelConversationSchema), nextAfter }),
  },
  /** The owner sets what a group (or a private chat) talks to by default, and who directs Bots. */
  "channels.conversations.update": {
    params: z.strictObject({
      id: IdSchema,
      target: ChannelTargetSchema.nullable().optional(),
      status: z.enum(["active", "blocked"]).optional(),
      directors: z.array(IdSchema).max(200).optional(),
    }),
    result: ChannelConversationSchema,
  },
  "channels.notify.get": {
    params: z.strictObject({}),
    result: ChannelNotifySettingsSchema,
  },
  "channels.notify.set": {
    params: ChannelNotifySettingsSchema,
    result: ChannelNotifySettingsSchema,
  },
  "channels.aliases.list": {
    params: z.strictObject({}),
    result: z.strictObject({ aliases: z.array(ChannelAliasSchema).max(1000) }),
  },
  "channels.aliases.set": {
    params: z.strictObject({ target: ChannelTargetSchema, alias: ChannelAliasSchema.shape.alias }),
    result: ChannelAliasSchema,
  },
  "channels.aliases.remove": {
    params: z.strictObject({ target: ChannelTargetSchema }),
    result: z.null(),
  },
} as const;

export const ChannelEvents = {
  /** Accounts, people, pairing requests or chat mappings changed: views refetch. */
  "channels.changed": z.strictObject({ platform: ChannelPlatformSchema.optional() }),
} as const;
