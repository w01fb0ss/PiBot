import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { menuCommands, plainCardMarkdown } from "../switch-card.ts";
import { filenameFromContentDisposition, readBoundedBytes } from "./download-bytes.ts";
import {
  type ChannelAdapter,
  type ChannelAdapterCapabilities,
  type ChannelConnection,
  ChannelError,
  type InboundAttachment,
  InboundAttachmentError,
  type InboundMessage,
  type OutboundButton,
  type OutboundFile,
  type OutboundMessage,
  type SuggestionItem,
} from "./types.ts";

const DEFAULT_API = "https://discord.com";
const REQUEST_TIMEOUT_MS = 20_000;
const UPLOAD_TIMEOUT_MS = 120_000;
// Discord's documented default per-file limit; servers with Boosts may allow more, but a bot cannot
// see that cheaply, and an oversize upload would only fail after sending every byte.
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const GATEWAY_READY_TIMEOUT_MS = 15_000;
const DEFAULT_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 60_000;
const MAX_TEXT = 1900;
const MAX_CACHE = 500;

/** GUILDS (1) | GUILD_MESSAGES (512) | DIRECT_MESSAGES (4096) | MESSAGE_CONTENT (32768). */
const GATEWAY_INTENTS = (1 << 0) | (1 << 9) | (1 << 12) | (1 << 15);
const USER_AGENT = "DiscordBot (https://pibot.local, 0.1)";

const OP_DISPATCH = 0;
const OP_HEARTBEAT = 1;
const OP_IDENTIFY = 2;
const OP_RESUME = 6;
const OP_RECONNECT = 7;
const OP_INVALID_SESSION = 9;
const OP_HELLO = 10;
const OP_HEARTBEAT_ACK = 11;

const THREAD_CHANNEL_TYPES = new Set([10, 11, 12]);

export const DISCORD_CAPABILITIES: ChannelAdapterCapabilities = {
  streaming: "edit",
  topics: true,
  buttons: true,
  identityPerMessage: "webhook",
  suggestions: "autocomplete",
  groups: true,
};

export interface DiscordAdapterConfig {
  /** Overrides the Discord API origin for local fake-server tests; defaults to discord.com. */
  apiBaseUrl?: string;
  /** Initial reconnect backoff in milliseconds; defaults to 1000. */
  initialBackoffMs?: number;
}

const UserSchema = z
  .object({
    id: z.string(),
    username: z.string(),
    global_name: z.string().nullable().optional(),
    bot: z.boolean().optional(),
  })
  .passthrough();

const GatewayBotSchema = z
  .object({
    url: z.string().min(1),
  })
  .passthrough();

const GatewayFrameSchema = z.object({
  op: z.number(),
  d: z.unknown().optional(),
  s: z.number().nullable().optional(),
  t: z.string().nullable().optional(),
});

const HelloDataSchema = z.object({
  heartbeat_interval: z.number().positive(),
});

const ReadyDataSchema = z
  .object({
    session_id: z.string(),
    resume_gateway_url: z.string().optional(),
    application: z.object({ id: z.string() }).passthrough().optional(),
  })
  .passthrough();

const ThreadSchema = z
  .object({
    id: z.string(),
    parent_id: z.string().nullable().optional(),
    type: z.number().optional(),
  })
  .passthrough();

const GuildCreateSchema = z
  .object({
    id: z.string(),
    threads: z.array(ThreadSchema).optional(),
  })
  .passthrough();

const DiscordAttachmentSchema = z
  .object({
    id: z.string(),
    filename: z.string().optional(),
    size: z.number().optional(),
    url: z.string(),
    proxy_url: z.string().optional(),
    content_type: z.string().optional(),
  })
  .passthrough();

const MessageCreateSchema = z
  .object({
    id: z.string(),
    channel_id: z.string(),
    guild_id: z.string().optional(),
    parent_id: z.string().optional(),
    channel_type: z.number().optional(),
    author: UserSchema,
    content: z.string().optional().default(""),
    webhook_id: z.string().optional(),
    mentions: z.array(z.object({ id: z.string() }).passthrough()).optional(),
    attachments: z.array(DiscordAttachmentSchema).optional(),
    message_reference: z
      .object({
        message_id: z.string().optional(),
        channel_id: z.string().optional(),
      })
      .passthrough()
      .optional(),
    referenced_message: z
      .object({
        id: z.string().optional(),
        author: z.object({ id: z.string() }).passthrough().optional(),
      })
      .passthrough()
      .nullable()
      .optional(),
    thread: ThreadSchema.optional(),
  })
  .passthrough();

const InteractionOptionSchema = z
  .object({
    name: z.string(),
    value: z.union([z.string(), z.number(), z.boolean()]).optional(),
    focused: z.boolean().optional(),
  })
  .passthrough();

const InteractionCreateSchema = z
  .object({
    id: z.string(),
    token: z.string(),
    type: z.number(),
    guild_id: z.string().optional(),
    channel_id: z.string().optional(),
    channel: z
      .object({
        id: z.string().optional(),
        type: z.number().optional(),
        parent_id: z.string().nullable().optional(),
        name: z.string().optional(),
      })
      .passthrough()
      .optional(),
    member: z.object({ user: UserSchema.optional() }).passthrough().optional(),
    user: UserSchema.optional(),
    message: z
      .object({
        id: z.string(),
        channel_id: z.string().optional(),
      })
      .passthrough()
      .optional(),
    data: z
      .object({
        name: z.string().optional(),
        custom_id: z.string().optional(),
        options: z.array(InteractionOptionSchema).optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

const WebhookSchema = z
  .object({
    id: z.string(),
    token: z.string().optional(),
    name: z.string().nullable().optional(),
    user: z.object({ id: z.string() }).passthrough().optional(),
    application_id: z.string().nullable().optional(),
  })
  .passthrough();

const CreatedMessageSchema = z.object({ id: z.string() }).passthrough();
const ErrorBodySchema = z
  .object({
    code: z.number().optional(),
    retry_after: z.number().optional(),
  })
  .passthrough();

interface CachedWebhook {
  id: string;
  token: string;
}

interface SentWebhookRecord {
  id: string;
  token: string;
  threadId?: string;
}

function senderLabel(message: Pick<OutboundMessage, "label" | "sender">): string | undefined {
  const name = message.sender?.name ?? message.label;
  return name?.trim() ? name.trim() : undefined;
}

function displayName(user: z.infer<typeof UserSchema>): string {
  return user.global_name?.trim() || user.username;
}

function stripBotMention(text: string, botUserId: string): string {
  const escaped = botUserId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(`<@!?${escaped}>`, "g"), "").trim();
}

function withGatewayParams(baseUrl: string): string {
  if (baseUrl.includes("v=10")) return baseUrl;
  const sep = baseUrl.includes("?") ? "&" : "?";
  return `${baseUrl}${sep}v=10&encoding=json`;
}

function mapDiscordHttpError(
  status: number,
  body: unknown,
  retryAfterHeader?: string | null,
): ChannelError {
  const parsed = ErrorBodySchema.safeParse(body);
  const bodyRetry = parsed.success ? parsed.data.retry_after : undefined;
  const headerRetry = retryAfterHeader ? Number(retryAfterHeader) : undefined;
  const retryAfter =
    bodyRetry !== undefined && bodyRetry > 0
      ? Math.ceil(bodyRetry)
      : Number.isFinite(headerRetry) && (headerRetry ?? 0) > 0
        ? Math.ceil(headerRetry as number)
        : undefined;

  if (status === 401) return new ChannelError("credentials_invalid");
  if (status === 403) return new ChannelError("permission_missing");
  if (status === 429) return new ChannelError("rate_limited", retryAfter);
  if (status >= 500) return new ChannelError("platform_unavailable");
  return new ChannelError("internal");
}

function mapCloseCode(code: number): ChannelError {
  if (code === 4004) return new ChannelError("credentials_invalid");
  if (code === 4013 || code === 4014) return new ChannelError("permission_missing");
  return new ChannelError("network_unreachable");
}

function buildActionRows(buttons: OutboundButton[][] | undefined): unknown[] | undefined {
  if (buttons === undefined) return undefined;
  if (buttons.length === 0) return [];
  return buttons
    .filter((row) => row.length > 0)
    .slice(0, 5)
    .map((row) => ({
      type: 1,
      components: row.slice(0, 5).map((button) => ({
        type: 2,
        // 4 = Danger (deny), 3 = Success (allow once), 1 = Primary (other actions)
        style: button.data.endsWith(":d") ? 4 : button.data.endsWith(":o") ? 3 : 1,
        label: button.label.slice(0, 80),
        custom_id: button.data.slice(0, 100),
      })),
    }));
}

function buildAutocompleteChoices(items: SuggestionItem[]) {
  return items.slice(0, 25).map((item) => ({
    name: (item.description ? `${item.name} — ${item.description}` : item.name).slice(0, 100),
    value: item.insertText.trim().slice(0, 100),
  }));
}

function isAllowedDownloadUrl(rawUrl: string, allowedTestOrigin: string | null): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol === "https:") return true;
  if (
    parsed.protocol === "http:" &&
    allowedTestOrigin !== null &&
    parsed.origin === allowedTestOrigin
  ) {
    return true;
  }
  return false;
}

function inferAttachmentHintKind(filename?: string, contentType?: string): "image" | "file" {
  const ct = contentType?.toLowerCase() ?? "";
  if (
    ct.startsWith("image/png") ||
    ct.startsWith("image/jpeg") ||
    ct.startsWith("image/jpg") ||
    ct.startsWith("image/gif") ||
    ct.startsWith("image/webp")
  ) {
    return "image";
  }
  if (filename && /\.(png|jpe?g|gif|webp)$/i.test(filename)) return "image";
  return "file";
}

function rememberBounded<K, V>(map: Map<K, V>, key: K, value: V, limit: number) {
  map.set(key, value);
  if (map.size > limit) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

export function discordAdapter(config: DiscordAdapterConfig = {}): ChannelAdapter {
  const initialBackoffMs = config.initialBackoffMs ?? DEFAULT_BACKOFF_MS;

  return {
    platform: "discord",
    capabilities: DISCORD_CAPABILITIES,
    async connect(credentials, handlers, options) {
      if (credentials.platform !== "discord") throw new ChannelError("internal");
      const { token } = credentials;
      const overrideApiBase = options.apiBaseUrl ?? config.apiBaseUrl;
      const apiBase = (overrideApiBase ?? DEFAULT_API).replace(/\/+$/, "");
      const allowedTestOrigin = (() => {
        if (!overrideApiBase) return null;
        try {
          return new URL(overrideApiBase).origin;
        } catch {
          return null;
        }
      })();

      const connection = new AbortController();
      const signal = AbortSignal.any([options.signal, connection.signal]);

      let activeWs: WebSocket | undefined;
      let seq: number | null = null;
      let sessionId: string | null = null;
      let resumeGatewayUrl: string | null = null;

      const channelIsGuild = new Map<string, boolean>();
      const threadParents = new Map<string, string>();
      const webhookCache = new Map<string, CachedWebhook | "unsupported">();
      const sentViaWebhook = new Map<string, SentWebhookRecord>();
      const sentChannelForMessage = new Map<string, string>();

      const restCall = async (
        method: string,
        path: string,
        body: unknown,
        reqSignal: AbortSignal,
        auth = true,
        timeoutMs = REQUEST_TIMEOUT_MS,
      ): Promise<unknown> => {
        const headers: Record<string, string> = { "user-agent": USER_AGENT };
        if (auth) headers.authorization = `Bot ${token}`;
        // Multipart uploads leave the content type to fetch, which adds the boundary.
        const multipart = body instanceof FormData;
        if (body !== undefined && !multipart) headers["content-type"] = "application/json";
        let response: Response;
        try {
          response = await options.fetch(`${apiBase}${path}`, {
            method,
            headers,
            ...(multipart ? { body } : body !== undefined ? { body: JSON.stringify(body) } : {}),
            signal: AbortSignal.any([reqSignal, AbortSignal.timeout(timeoutMs)]),
          });
        } catch (error) {
          if (reqSignal.aborted) throw error;
          throw new ChannelError("network_unreachable");
        }
        if (response.status === 204) return null;
        const json = await response.json().catch(() => null);
        if (!response.ok) {
          throw mapDiscordHttpError(response.status, json, response.headers.get("retry-after"));
        }
        return json;
      };

      // Validate token and obtain bot identity + gateway URL before opening the socket.
      const me = UserSchema.parse(await restCall("GET", "/api/v10/users/@me", undefined, signal));
      const gatewayInfo = GatewayBotSchema.parse(
        await restCall("GET", "/api/v10/gateway/bot", undefined, signal),
      );
      const botUserId = me.id;
      let appId = me.id;
      const baseGatewayUrl = gatewayInfo.url;

      const syncCommands = async (commands = menuCommands([], handlers.language?.() ?? "en")) => {
        // Discord native commands are shared globally (or by guild), never personal to one
        // conversation/sender. Don't publish one person's Bot-specific commands to other users.
        const reserved = commands
          .filter((c) => ["switch", "pi", "help"].includes(c.name))
          .map((c) => ({
            name: c.name,
            description: (c.description || c.name).slice(0, 100),
            ...(c.name === "switch"
              ? {
                  options: [
                    {
                      type: 3,
                      name: "who",
                      description:
                        handlers.language?.() === "zh" ? "Bot 或群的名字" : "Bot or group name",
                      required: false,
                      autocomplete: true,
                    },
                  ],
                }
              : {}),
          }));
        await restCall("PUT", `/api/v10/applications/${appId}/commands`, reserved, signal).catch(
          () => {
            // Slash command sync is a convenience; text and replies work regardless.
          },
        );
      };

      const resolveWebhook = async (
        channelId: string,
        reqSignal: AbortSignal,
      ): Promise<CachedWebhook | null> => {
        const cached = webhookCache.get(channelId);
        if (cached === "unsupported") return null;
        if (cached) return cached;

        try {
          const list = z
            .array(WebhookSchema)
            .safeParse(
              await restCall(
                "GET",
                `/api/v10/channels/${channelId}/webhooks`,
                undefined,
                reqSignal,
              ),
            );
          if (list.success) {
            const own = list.data.find(
              (wh) =>
                wh.token &&
                (wh.user?.id === botUserId || wh.application_id === appId || wh.name === "Pi Bot"),
            );
            if (own?.token) {
              const found = { id: own.id, token: own.token };
              rememberBounded(webhookCache, channelId, found, MAX_CACHE);
              return found;
            }
          }
          const created = WebhookSchema.safeParse(
            await restCall(
              "POST",
              `/api/v10/channels/${channelId}/webhooks`,
              { name: "Pi Bot" },
              reqSignal,
            ),
          );
          if (created.success && created.data.token) {
            const found = { id: created.data.id, token: created.data.token };
            rememberBounded(webhookCache, channelId, found, MAX_CACHE);
            return found;
          }
        } catch (error) {
          if (
            error instanceof ChannelError &&
            (error.failure === "permission_missing" || error.failure === "internal")
          ) {
            rememberBounded(webhookCache, channelId, "unsupported", MAX_CACHE);
            return null;
          }
          throw error;
        }
        rememberBounded(webhookCache, channelId, "unsupported", MAX_CACHE);
        return null;
      };

      const buildInboundAttachments = (
        rawAttachments: z.infer<typeof DiscordAttachmentSchema>[] | undefined,
      ): InboundAttachment[] => {
        if (!rawAttachments?.length) return [];
        return rawAttachments.map((att) => ({
          hintKind: inferAttachmentHintKind(att.filename, att.content_type),
          ...(att.filename ? { name: att.filename } : {}),
          ...(att.size !== undefined ? { size: att.size } : {}),
          async download(downloadSignal, maxBytes) {
            const reqSignal = AbortSignal.any([signal, downloadSignal]);
            reqSignal.throwIfAborted();
            if (!isAllowedDownloadUrl(att.url, allowedTestOrigin)) {
              throw new InboundAttachmentError("download_failed");
            }
            let res: Response;
            try {
              // Discord CDN URLs are pre-signed; never send the Bot Authorization header to them.
              res = await options.fetch(att.url, { signal: reqSignal });
            } catch (error) {
              if (reqSignal.aborted) throw error;
              throw new InboundAttachmentError("download_failed");
            }
            if (res.status === 403) {
              await res.body?.cancel().catch(() => undefined);
              throw new InboundAttachmentError("permission_missing");
            }
            if (res.status === 413) {
              await res.body?.cancel().catch(() => undefined);
              throw new InboundAttachmentError("too_large");
            }
            if (!res.ok) {
              await res.body?.cancel().catch(() => undefined);
              throw new InboundAttachmentError("download_failed");
            }
            let bytes: Uint8Array;
            try {
              bytes = await readBoundedBytes(res, maxBytes, reqSignal);
            } catch (error) {
              if (error instanceof InboundAttachmentError) throw error;
              if (reqSignal.aborted) throw error;
              throw new InboundAttachmentError("download_failed");
            }
            const filename =
              att.filename ||
              filenameFromContentDisposition(res.headers.get("content-disposition"));
            return { bytes, ...(filename ? { filename } : {}) };
          },
        }));
      };

      const handleMessageCreate = (raw: unknown) => {
        const parsed = MessageCreateSchema.safeParse(raw);
        if (!parsed.success) return;
        const msg = parsed.data;
        if (msg.author.bot || msg.author.id === botUserId || msg.webhook_id) return;
        const attachments = buildInboundAttachments(msg.attachments);
        if (!msg.content.trim() && attachments.length === 0) return;

        if (msg.thread?.id && msg.thread.parent_id) {
          rememberBounded(threadParents, msg.thread.id, msg.thread.parent_id, MAX_CACHE);
        }

        const isGuild = Boolean(msg.guild_id);
        const parentFromMeta =
          msg.parent_id ??
          (msg.channel_type !== undefined && THREAD_CHANNEL_TYPES.has(msg.channel_type)
            ? threadParents.get(msg.channel_id)
            : threadParents.get(msg.channel_id));

        const chatId = parentFromMeta ?? msg.channel_id;
        const topic = parentFromMeta ? msg.channel_id : "";
        rememberBounded(channelIsGuild, chatId, isGuild, MAX_CACHE);

        const mentioned =
          Boolean(msg.mentions?.some((m) => m.id === botUserId)) ||
          new RegExp(`<@!?${botUserId}>`).test(msg.content);
        const repliedToBot = msg.referenced_message?.author?.id === botUserId;
        const addressed = !isGuild || mentioned || repliedToBot;
        const text = stripBotMention(msg.content, botUserId);
        if (!text && attachments.length === 0) return;

        const inbound: InboundMessage = {
          chatId,
          chatKind: isGuild ? "group" : "dm",
          chatTitle: isGuild ? chatId : displayName(msg.author),
          messageId: msg.id,
          topic,
          sender: {
            id: msg.author.id,
            name: displayName(msg.author),
            isBot: false,
          },
          text,
          addressed,
          ...(msg.message_reference?.message_id
            ? { replyTo: msg.message_reference.message_id }
            : {}),
          ...(attachments.length > 0 ? { attachments } : {}),
        };
        handlers.message(inbound);
      };

      const handleInteractionCreate = (raw: unknown) => {
        const parsed = InteractionCreateSchema.safeParse(raw);
        if (!parsed.success) return;
        const ix = parsed.data;
        const user = ix.member?.user ?? ix.user;
        if (!user) return;
        const sender = { id: user.id, name: displayName(user) };

        const isGuild = Boolean(ix.guild_id);
        const rawChannelId = ix.channel_id ?? ix.channel?.id ?? ix.message?.channel_id ?? "";
        const isThread =
          Boolean(ix.channel?.parent_id) ||
          (ix.channel?.type !== undefined && THREAD_CHANNEL_TYPES.has(ix.channel.type)) ||
          threadParents.has(rawChannelId);
        const parentId =
          ix.channel?.parent_id ?? (isThread ? threadParents.get(rawChannelId) : undefined);
        const chatId = parentId ?? rawChannelId;
        const topic = parentId ? rawChannelId : "";
        if (chatId) rememberBounded(channelIsGuild, chatId, isGuild, MAX_CACHE);

        const respondCallback = (body: Record<string, unknown>) =>
          restCall(
            "POST",
            `/api/v10/interactions/${ix.id}/${ix.token}/callback`,
            body,
            signal,
            false,
          );

        // Type 4: APPLICATION_COMMAND_AUTOCOMPLETE (the `who` option on switch).
        if (ix.type === 4) {
          if (!["switch", "ask"].includes(ix.data?.name ?? "") || !handlers.suggest) return;
          const focused = ix.data?.options?.find((opt) => opt.focused);
          if (focused && focused.name !== "who") return;
          const query = focused?.value !== undefined ? String(focused.value) : "";
          void handlers
            .suggest({
              sender,
              query,
              chatKind: isGuild ? "group" : "dm",
              ...(chatId ? { chatId } : {}),
            })
            .then((items) =>
              respondCallback({
                type: 8,
                data: { choices: buildAutocompleteChoices(items) },
              }),
            )
            .catch(() => {
              // Autocomplete tokens expire after 3 seconds; failure only hides the dropdown.
            });
          return;
        }

        // Type 2: APPLICATION_COMMAND (including stale /ask and alias commands).
        if (ix.type === 2) {
          if (!chatId || !ix.data?.name) return;
          const opts = ix.data.options ?? [];
          const name = ix.data.name;
          let text = "";
          let args = "";
          if (name === "ask") {
            const who = String(opts.find((o) => o.name === "who")?.value ?? "").trim();
            const body = String(opts.find((o) => o.name === "message")?.value ?? "").trim();
            text = `${who} ${body}`.trim();
          } else {
            args = String(
              opts.find((o) => o.name === (name === "switch" ? "who" : "message"))?.value ?? "",
            ).trim();
            text = `/${name} ${args}`.trim();
          }
          // Ephemeral ACK clears Discord's loading state while the real reply streams to the channel.
          void respondCallback({
            type: 4,
            data: { content: "✓", flags: 64 },
          }).catch(() => {
            // Interaction may have timed out before ACK.
          });
          if (!text) return;
          handlers.message({
            chatId,
            chatKind: isGuild ? "group" : "dm",
            chatTitle: isGuild ? (ix.channel?.name ?? chatId) : sender.name,
            messageId: `action:ix:${ix.id}`,
            topic,
            sender: { ...sender, isBot: Boolean(user.bot) },
            text,
            addressed: true,
            ...(name !== "ask" ? { command: { name, args } } : {}),
          });
          return;
        }

        // Type 3: MESSAGE_COMPONENT (button click on approval/picker cards).
        if (ix.type === 3) {
          const data = ix.data?.custom_id;
          const messageId = ix.message?.id;
          if (!data || !chatId || !messageId) return;
          let acked = false;
          handlers.action({
            chatId,
            chatKind: isGuild ? "group" : "dm",
            messageId,
            eventId: ix.id,
            ...(topic ? { topic } : {}),
            sender,
            data,
            ack: async (text) => {
              if (acked) return;
              acked = true;
              const body = text ? { type: 4, data: { content: text, flags: 64 } } : { type: 6 };
              await respondCallback(body).catch(() => {
                // Button interaction token may have expired; decision state is already saved.
              });
            },
          });
        }
      };

      const openGatewayOnce = async (
        gatewayUrl: string,
        reqSignal: AbortSignal,
      ): Promise<{
        ws: WebSocket;
        closed: Promise<{ code: number; immediateReconnect: boolean }>;
      }> => {
        return new Promise((resolve, reject) => {
          if (reqSignal.aborted) {
            reject(new ChannelError("internal"));
            return;
          }
          const ws = new WebSocket(withGatewayParams(gatewayUrl));
          activeWs = ws;
          let ready = false;
          let immediateReconnect = false;
          let heartbeatAcked = true;
          let jitterTimer: ReturnType<typeof setTimeout> | undefined;
          let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
          let resolveClosed!: (info: { code: number; immediateReconnect: boolean }) => void;
          const closed = new Promise<{ code: number; immediateReconnect: boolean }>((res) => {
            resolveClosed = res;
          });

          const clearHeartbeats = () => {
            clearTimeout(jitterTimer);
            clearInterval(heartbeatTimer);
            jitterTimer = undefined;
            heartbeatTimer = undefined;
          };

          const sendHeartbeat = () => {
            if (ws.readyState !== WebSocket.OPEN) return;
            if (!heartbeatAcked) {
              // Missed ACK means a zombie socket; close with non-1000 code so Resume remains valid.
              immediateReconnect = true;
              try {
                ws.close(4000, "heartbeat_timeout");
              } catch {
                // Already closing.
              }
              return;
            }
            heartbeatAcked = false;
            ws.send(JSON.stringify({ op: OP_HEARTBEAT, d: seq }));
          };

          const readyTimeout = setTimeout(() => {
            if (!ready) {
              cleanup();
              try {
                ws.close(4000, "ready_timeout");
              } catch {
                // Already closing.
              }
              reject(new ChannelError("network_unreachable"));
            }
          }, GATEWAY_READY_TIMEOUT_MS);

          const onAbort = () => {
            cleanup();
            try {
              ws.close(1000, "closed");
            } catch {
              // Socket may already be closing.
            }
            if (!ready) reject(new ChannelError("internal"));
          };

          const cleanup = () => {
            clearTimeout(readyTimeout);
            clearHeartbeats();
            reqSignal.removeEventListener("abort", onAbort);
          };

          reqSignal.addEventListener("abort", onAbort, { once: true });

          ws.addEventListener("message", (event) => {
            const raw = typeof event.data === "string" ? event.data : String(event.data);
            let json: unknown;
            try {
              json = JSON.parse(raw);
            } catch {
              return;
            }
            const parsed = GatewayFrameSchema.safeParse(json);
            if (!parsed.success) return;
            const frame = parsed.data;
            if (typeof frame.s === "number") seq = frame.s;

            if (frame.op === OP_HELLO) {
              const hello = HelloDataSchema.safeParse(frame.d);
              if (!hello.success) return;
              const intervalMs = hello.data.heartbeat_interval;
              clearHeartbeats();
              heartbeatAcked = true;
              const firstDelay = Math.max(10, Math.floor(intervalMs * Math.random()));
              jitterTimer = setTimeout(() => {
                sendHeartbeat();
                heartbeatTimer = setInterval(sendHeartbeat, intervalMs);
              }, firstDelay);

              if (sessionId && seq !== null) {
                ws.send(
                  JSON.stringify({
                    op: OP_RESUME,
                    d: { token, session_id: sessionId, seq },
                  }),
                );
              } else {
                ws.send(
                  JSON.stringify({
                    op: OP_IDENTIFY,
                    d: {
                      token,
                      intents: GATEWAY_INTENTS,
                      properties: {
                        os: process.platform,
                        browser: "pibot",
                        device: "pibot",
                      },
                    },
                  }),
                );
              }
              return;
            }

            if (frame.op === OP_HEARTBEAT) {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ op: OP_HEARTBEAT, d: seq }));
              }
              return;
            }

            if (frame.op === OP_HEARTBEAT_ACK) {
              heartbeatAcked = true;
              return;
            }

            if (frame.op === OP_RECONNECT) {
              immediateReconnect = true;
              try {
                ws.close(4000, "reconnect");
              } catch {
                // Already closing.
              }
              return;
            }

            if (frame.op === OP_INVALID_SESSION) {
              const resumable = frame.d === true;
              if (!resumable) {
                sessionId = null;
                seq = null;
                resumeGatewayUrl = null;
              }
              immediateReconnect = true;
              try {
                ws.close(4000, "invalid_session");
              } catch {
                // Already closing.
              }
              return;
            }

            if (frame.op !== OP_DISPATCH) return;

            if (frame.t === "READY") {
              const r = ReadyDataSchema.safeParse(frame.d);
              if (r.success) {
                sessionId = r.data.session_id;
                seq ??= 0;
                if (r.data.resume_gateway_url) resumeGatewayUrl = r.data.resume_gateway_url;
                if (r.data.application?.id) appId = r.data.application.id;
              }
              if (!ready) {
                ready = true;
                clearTimeout(readyTimeout);
                resolve({ ws, closed });
              }
              return;
            }

            if (frame.t === "RESUMED") {
              if (!ready) {
                ready = true;
                clearTimeout(readyTimeout);
                resolve({ ws, closed });
              }
              return;
            }

            if (frame.t === "GUILD_CREATE") {
              const guild = GuildCreateSchema.safeParse(frame.d);
              if (guild.success && guild.data.threads) {
                for (const thread of guild.data.threads) {
                  if (thread.parent_id) {
                    rememberBounded(threadParents, thread.id, thread.parent_id, MAX_CACHE);
                    rememberBounded(channelIsGuild, thread.parent_id, true, MAX_CACHE);
                  }
                }
              }
              return;
            }

            if (frame.t === "THREAD_CREATE") {
              const thread = ThreadSchema.safeParse(frame.d);
              if (thread.success && thread.data.parent_id) {
                rememberBounded(threadParents, thread.data.id, thread.data.parent_id, MAX_CACHE);
                rememberBounded(channelIsGuild, thread.data.parent_id, true, MAX_CACHE);
              }
              return;
            }

            if (frame.t === "MESSAGE_CREATE") {
              try {
                handleMessageCreate(frame.d);
              } catch {
                // Malformed inbound payload must not disrupt the Gateway session.
              }
              return;
            }

            if (frame.t === "INTERACTION_CREATE") {
              try {
                handleInteractionCreate(frame.d);
              } catch {
                // Malformed interaction payload must not disrupt the Gateway session.
              }
            }
          });

          ws.addEventListener("error", () => {
            if (!ready) {
              cleanup();
              reject(new ChannelError("network_unreachable"));
            }
          });

          ws.addEventListener("close", (event) => {
            cleanup();
            if (activeWs === ws) activeWs = undefined;
            if (!ready) reject(mapCloseCode(event.code));
            resolveClosed({ code: event.code, immediateReconnect });
          });
        });
      };

      const initialSocket = await openGatewayOnce(baseGatewayUrl, signal);
      void syncCommands();

      const supervise = async () => {
        let currentClosed = initialSocket.closed;
        let backoff = initialBackoffMs;
        let reported: string | undefined = "ok";

        while (!signal.aborted) {
          const { code, immediateReconnect } = await currentClosed;
          if (signal.aborted) return;

          if (code === 4004 || code === 4013 || code === 4014) {
            const failure = code === 4004 ? "credentials_invalid" : "permission_missing";
            handlers.status({ connected: false, failure });
            return;
          }
          if (code === 4007 || code === 4009) {
            sessionId = null;
            seq = null;
            resumeGatewayUrl = null;
          }

          if (!immediateReconnect && reported !== "network_unreachable") {
            handlers.status({ connected: false, failure: "network_unreachable" });
            reported = "network_unreachable";
          }

          if (!immediateReconnect) {
            await delay(backoff, undefined, { signal }).catch(() => {});
            if (signal.aborted) return;
          }

          try {
            const targetUrl = sessionId && resumeGatewayUrl ? resumeGatewayUrl : baseGatewayUrl;
            const next = await openGatewayOnce(targetUrl, signal);
            currentClosed = next.closed;
            backoff = initialBackoffMs;
            if (reported !== "ok") {
              handlers.status({ connected: true });
              reported = "ok";
            }
          } catch (error) {
            if (signal.aborted) return;
            const failure = error instanceof ChannelError ? error.failure : "internal";
            if (reported !== failure) {
              handlers.status({ connected: false, failure });
              reported = failure;
            }
            if (failure === "credentials_invalid" || failure === "permission_missing") return;
            // Clear stale session state if resume failed so the next attempt does a clean Identify.
            sessionId = null;
            seq = null;
            resumeGatewayUrl = null;
            const wait =
              error instanceof ChannelError && error.retryAfter ? error.retryAfter * 1000 : backoff;
            backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
            await delay(wait, undefined, { signal }).catch(() => {});
            currentClosed = Promise.resolve({ code: 0, immediateReconnect: false });
          }
        }
      };

      const supervising = supervise();

      const result: ChannelConnection = {
        platform: "discord",
        label: displayName(me),
        maxText: MAX_TEXT,
        capabilities: DISCORD_CAPABILITIES,

        async send(chatId, message, sendSignal) {
          const reqSignal = AbortSignal.any([signal, sendSignal]);
          const botName = senderLabel(message);
          const components = buildActionRows(message.buttons);
          const isGuild = channelIsGuild.get(chatId) === true;

          // Guild channels with a Bot identity send via a cached channel webhook so Discord shows the Bot's name.
          if (isGuild && botName) {
            const webhook = await resolveWebhook(chatId, reqSignal);
            if (webhook) {
              const query = message.topic
                ? `wait=true&thread_id=${encodeURIComponent(message.topic)}`
                : "wait=true";
              try {
                const raw = await restCall(
                  "POST",
                  `/api/v10/webhooks/${webhook.id}/${webhook.token}?${query}`,
                  {
                    content: plainCardMarkdown(message),
                    username: botName.slice(0, 80),
                    ...(components !== undefined ? { components } : {}),
                  },
                  reqSignal,
                  false,
                );
                const created = CreatedMessageSchema.parse(raw);
                rememberBounded(
                  sentViaWebhook,
                  created.id,
                  {
                    id: webhook.id,
                    token: webhook.token,
                    ...(message.topic ? { threadId: message.topic } : {}),
                  },
                  MAX_CACHE,
                );
                return created.id;
              } catch (error) {
                // If an admin deleted or revoked the cached webhook, evict it and fall back to prefix send.
                if (
                  error instanceof ChannelError &&
                  (error.failure === "permission_missing" || error.failure === "internal")
                ) {
                  webhookCache.delete(chatId);
                } else {
                  throw error;
                }
              }
            }
          }

          const targetChannel = message.topic || chatId;
          const markdown = plainCardMarkdown(message);
          const content = botName ? `**【${botName}】**\n${markdown}` : markdown;
          const raw = await restCall(
            "POST",
            `/api/v10/channels/${targetChannel}/messages`,
            {
              content,
              ...(message.replyTo
                ? {
                    message_reference: {
                      message_id: message.replyTo,
                      fail_if_not_exists: false,
                    },
                  }
                : {}),
              ...(components !== undefined ? { components } : {}),
            },
            reqSignal,
          );
          const created = CreatedMessageSchema.parse(raw);
          rememberBounded(sentChannelForMessage, created.id, targetChannel, MAX_CACHE);
          return created.id;
        },

        maxFileBytes: MAX_UPLOAD_BYTES,
        async sendFile(chatId, file: OutboundFile, fileSignal) {
          const targetChannel = file.topic || chatId;
          const botName = senderLabel(file);
          const form = new FormData();
          form.set(
            "payload_json",
            JSON.stringify({
              ...(botName ? { content: `**【${botName}】**` } : {}),
              ...(file.replyTo
                ? {
                    message_reference: {
                      message_id: file.replyTo,
                      fail_if_not_exists: false,
                    },
                  }
                : {}),
              attachments: [{ id: 0, filename: file.name }],
            }),
          );
          form.set("files[0]", new Blob([file.data], { type: file.mimeType }), file.name);
          const raw = await restCall(
            "POST",
            `/api/v10/channels/${targetChannel}/messages`,
            form,
            AbortSignal.any([signal, fileSignal]),
            true,
            UPLOAD_TIMEOUT_MS,
          );
          const created = CreatedMessageSchema.parse(raw);
          rememberBounded(sentChannelForMessage, created.id, targetChannel, MAX_CACHE);
          return created.id;
        },

        async edit(chatId, messageId, message, editSignal) {
          const reqSignal = AbortSignal.any([signal, editSignal]);
          const botName = senderLabel(message);
          const components = buildActionRows(message.buttons);
          const wh = sentViaWebhook.get(messageId);
          if (wh) {
            const query = wh.threadId ? `?thread_id=${encodeURIComponent(wh.threadId)}` : "";
            await restCall(
              "PATCH",
              `/api/v10/webhooks/${wh.id}/${wh.token}/messages/${messageId}${query}`,
              {
                content: plainCardMarkdown(message),
                ...(components !== undefined ? { components } : {}),
              },
              reqSignal,
              false,
            );
            return;
          }
          const targetChannel = message.topic || sentChannelForMessage.get(messageId) || chatId;
          const markdown = plainCardMarkdown(message);
          const content = botName ? `**【${botName}】**\n${markdown}` : markdown;
          await restCall(
            "PATCH",
            `/api/v10/channels/${targetChannel}/messages/${messageId}`,
            {
              content,
              ...(components !== undefined ? { components } : {}),
            },
            reqSignal,
          );
        },

        async createTopic(chatId, title, topicSignal) {
          try {
            const raw = await restCall(
              "POST",
              `/api/v10/channels/${chatId}/threads`,
              {
                name: title.slice(0, 100),
                type: 11,
                auto_archive_duration: 1440,
              },
              AbortSignal.any([signal, topicSignal]),
            );
            const parsed = z.object({ id: z.string() }).passthrough().safeParse(raw);
            if (!parsed.success) return null;
            rememberBounded(threadParents, parsed.data.id, chatId, MAX_CACHE);
            rememberBounded(channelIsGuild, chatId, true, MAX_CACHE);
            return parsed.data.id;
          } catch {
            // DM channels do not support threads; callers stay in the main chat.
            return null;
          }
        },

        typing(chatId, topic) {
          const targetChannel = topic || chatId;
          void restCall("POST", `/api/v10/channels/${targetChannel}/typing`, {}, signal).catch(
            () => {
              // Typing indicator is best effort.
            },
          );
        },

        async setCommands(commands, commandSignal, scope) {
          if (commandSignal.aborted || scope) return;
          await syncCommands(commands);
        },

        async close() {
          connection.abort();
          try {
            activeWs?.close(1000, "closed");
          } catch {
            // Socket may already be closed.
          }
          await supervising;
        },
      };

      return result;
    },
  };
}
