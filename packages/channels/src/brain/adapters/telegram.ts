import { setTimeout as delay } from "node:timers/promises";
import type { ChannelCredentials } from "@pibot/channels-contract";
import { z } from "zod";
import { plainCardMarkdown } from "../switch-card.ts";
import { filenameFromContentDisposition, readBoundedBytes } from "./download-bytes.ts";
import { markdownToTelegramHtml } from "./markdown.ts";
import {
  type ChannelAdapter,
  type ChannelAdapterCapabilities,
  type ChannelAdapterOptions,
  type ChannelConnection,
  ChannelError,
  type ChannelHandlers,
  type InboundAttachment,
  InboundAttachmentError,
  type InboundMessage,
  type OutboundMessage,
} from "./types.ts";

const DEFAULT_API = "https://api.telegram.org";
/** Long-poll wait; the request timeout adds a margin for slow networks. */
const DEFAULT_POLL_SECONDS = 30;
const REQUEST_TIMEOUT_MS = 20_000;
/** Escaped HTML can grow a little; replies are split before this. */
const MAX_TEXT = 3800;
/** Bot API limits: 50 MB per uploaded file, 10 MB for a photo. */
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const UPLOAD_TIMEOUT_MS = 120_000;

export const TELEGRAM_CAPABILITIES: ChannelAdapterCapabilities = {
  streaming: "draft",
  topics: true,
  buttons: true,
  identityPerMessage: "prefix",
  suggestions: "inline",
  groups: true,
};

export interface TelegramAdapterConfig {
  /** Overrides the Telegram Bot API origin for local fake-server tests; defaults to api.telegram.org. */
  apiBaseUrl?: string;
  /** Long-polling wait in seconds; defaults to 30. */
  pollSeconds?: number;
}

const ResponseSchema = z.object({
  ok: z.boolean(),
  result: z.unknown().optional(),
  error_code: z.number().optional(),
  description: z.string().optional(),
  parameters: z.object({ retry_after: z.number().optional() }).optional(),
});
const UserSchema = z.object({
  id: z.number(),
  is_bot: z.boolean(),
  first_name: z.string(),
  last_name: z.string().optional(),
  username: z.string().optional(),
});
const ChatSchema = z.object({
  id: z.number(),
  type: z.enum(["private", "group", "supergroup", "channel"]),
  title: z.string().optional(),
  first_name: z.string().optional(),
  last_name: z.string().optional(),
});
const EntitySchema = z.object({ type: z.string(), offset: z.number(), length: z.number() });
const TelegramPhotoSizeSchema = z.object({
  file_id: z.string(),
  file_size: z.number().optional(),
});
const TelegramFileSchema = z.object({
  file_id: z.string(),
  file_name: z.string().optional(),
  file_size: z.number().optional(),
});
const TelegramMediaSchema = z.object({
  file_id: z.string(),
  file_size: z.number().optional(),
});
const GetFileResultSchema = z.object({
  file_path: z.string().optional(),
  file_size: z.number().optional(),
});
const MessageSchema = z.object({
  message_id: z.number(),
  message_thread_id: z.number().optional(),
  is_topic_message: z.boolean().optional(),
  from: UserSchema.optional(),
  chat: ChatSchema,
  text: z.string().optional(),
  caption: z.string().optional(),
  entities: z.array(EntitySchema).optional(),
  caption_entities: z.array(EntitySchema).optional(),
  reply_to_message: z.object({ message_id: z.number(), from: UserSchema.optional() }).optional(),
  photo: z.array(TelegramPhotoSizeSchema).optional(),
  document: TelegramFileSchema.optional(),
  video: TelegramFileSchema.optional(),
  audio: TelegramFileSchema.optional(),
  voice: TelegramMediaSchema.optional(),
  animation: TelegramFileSchema.optional(),
  sticker: TelegramMediaSchema.optional(),
});
const InlineQuerySchema = z.object({
  id: z.string(),
  from: UserSchema,
  query: z.string(),
});
const UpdateIdSchema = z.object({
  update_id: z
    .int()
    .nonnegative()
    .max(Number.MAX_SAFE_INTEGER - 1),
});
const UpdateSchema = UpdateIdSchema.extend({
  message: MessageSchema.optional(),
  callback_query: z
    .object({
      id: z.string(),
      from: UserSchema,
      data: z.string().optional(),
      message: z
        .object({
          message_id: z.number(),
          message_thread_id: z.number().optional(),
          chat: ChatSchema,
        })
        .optional(),
    })
    .optional(),
  inline_query: InlineQuerySchema.optional(),
});

const fullName = (u: { first_name?: string; last_name?: string; username?: string }) => {
  const name = [u.first_name, u.last_name].filter(Boolean).join(" ").trim();
  const handle = u.username ? `@${u.username}` : "";
  return name && handle ? `${name}（${handle}）` : name || handle || "?";
};

const escapeHtml = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** Stable non-zero 31-bit integer draft_id required by Telegram's `sendMessageDraft`. */
function draftIdFor(streamId: string): number {
  let hash = 2166136261;
  for (let i = 0; i < streamId.length; i++) {
    hash ^= streamId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash & 0x7fffffff || 1;
}

/** Maps Bot API failures to fixed codes; the description is never passed on (it may echo input). */
function failure(status: number | undefined, retryAfter?: number): ChannelError {
  if (status === 401 || status === 404) return new ChannelError("credentials_invalid");
  if (status === 403) return new ChannelError("permission_missing");
  if (status === 409) return new ChannelError("taken_by_other_computer");
  if (status === 429) return new ChannelError("rate_limited", retryAfter);
  if (status !== undefined && status >= 500) return new ChannelError("platform_unavailable");
  return new ChannelError("internal");
}

function pickLargestPhoto(
  photos: z.infer<typeof TelegramPhotoSizeSchema>[],
): z.infer<typeof TelegramPhotoSizeSchema> | undefined {
  if (photos.length === 0) return undefined;
  const sized = photos.filter((p) => p.file_size !== undefined);
  if (sized.length === 0) return photos[photos.length - 1];
  return sized.reduce((best, item) =>
    (item.file_size ?? 0) >= (best.file_size ?? 0) ? item : best,
  );
}

function isSafeTelegramFilePath(filePath: string): boolean {
  if (!filePath) return false;
  if (filePath.startsWith("/") || filePath.includes("\\") || filePath.includes("..")) return false;
  if (/[\r\n?#]/.test(filePath)) return false;
  return true;
}

function senderLabel(message: Pick<OutboundMessage, "label" | "sender">): string | undefined {
  const name = message.sender?.name ?? message.label;
  return name?.trim() ? name.trim() : undefined;
}

function api(
  credentials: ChannelCredentials,
  options: ChannelAdapterOptions,
  config: TelegramAdapterConfig,
) {
  if (credentials.platform !== "telegram") throw new ChannelError("internal");
  const { token } = credentials;
  const base = (options.apiBaseUrl ?? config.apiBaseUrl ?? DEFAULT_API).replace(/\/+$/, "");
  return async (
    method: string,
    body: Record<string, unknown> | FormData,
    signal: AbortSignal,
    timeoutMs = REQUEST_TIMEOUT_MS,
  ) => {
    let response: Response;
    try {
      response = await options.fetch(`${base}/bot${token}/${method}`, {
        method: "POST",
        // Uploads are multipart; fetch sets that content type with its boundary.
        ...(body instanceof FormData
          ? { body }
          : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
      });
    } catch (error) {
      if (signal.aborted) throw error;
      throw new ChannelError("network_unreachable");
    }
    const parsed = ResponseSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw failure(response.status);
    if (!parsed.data.ok)
      throw failure(parsed.data.error_code ?? response.status, parsed.data.parameters?.retry_after);
    return parsed.data.result;
  };
}

function identify(me: z.infer<typeof UserSchema>) {
  if (!me.is_bot || !Number.isSafeInteger(me.id) || me.id < 1)
    throw new ChannelError("credentials_invalid");
  return {
    platformAccountId: String(me.id),
    label: fullName(me),
  };
}

export function telegramAdapter(config: TelegramAdapterConfig = {}): ChannelAdapter {
  const defaultPollSeconds = config.pollSeconds ?? DEFAULT_POLL_SECONDS;
  return {
    platform: "telegram",
    capabilities: TELEGRAM_CAPABILITIES,
    async probe(credentials, options) {
      const call = api(credentials, options, config);
      return identify(UserSchema.parse(await call("getMe", {}, options.signal)));
    },
    async connect(credentials, handlers, options) {
      if (credentials.platform !== "telegram") throw new ChannelError("internal");
      const { token } = credentials;
      const base = (options.apiBaseUrl ?? config.apiBaseUrl ?? DEFAULT_API).replace(/\/+$/, "");
      const pollSeconds = defaultPollSeconds;
      const call = api(credentials, options, config);
      const me = UserSchema.parse(await call("getMe", {}, options.signal));
      const identity = identify(me);
      const username = me.username?.toLowerCase() ?? "";
      const connection = new AbortController();
      const signal = AbortSignal.any([options.signal, connection.signal]);
      const savedOffset = Number(options.cursor);
      let offset =
        Number.isSafeInteger(savedOffset) &&
        savedOffset > 0 &&
        (!options.platformAccountId || options.platformAccountId === identity.platformAccountId)
          ? savedOffset
          : undefined;
      let draftSupported = true;

      const makeAttachment = (
        fileId: string,
        hintKind: "image" | "file",
        name?: string,
        size?: number,
      ): InboundAttachment => ({
        hintKind,
        ...(name ? { name } : {}),
        ...(size !== undefined ? { size } : {}),
        async download(downloadSignal, maxBytes) {
          const reqSignal = AbortSignal.any([signal, downloadSignal]);
          reqSignal.throwIfAborted();
          let metaRes: Response;
          try {
            metaRes = await options.fetch(`${base}/bot${token}/getFile`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ file_id: fileId }),
              signal: reqSignal,
            });
          } catch (error) {
            if (reqSignal.aborted) throw error;
            throw new InboundAttachmentError("download_failed");
          }
          const metaParsed = ResponseSchema.safeParse(await metaRes.json().catch(() => null));
          if (!metaParsed.success) throw new InboundAttachmentError("download_failed");
          if (!metaParsed.data.ok) {
            const desc = metaParsed.data.description?.toLowerCase() ?? "";
            if (desc.includes("too big") || desc.includes("too large")) {
              throw new InboundAttachmentError("too_large");
            }
            throw new InboundAttachmentError("download_failed");
          }
          const fileInfo = GetFileResultSchema.safeParse(metaParsed.data.result);
          if (!fileInfo.success) throw new InboundAttachmentError("download_failed");
          if (fileInfo.data.file_size !== undefined && fileInfo.data.file_size > maxBytes) {
            throw new InboundAttachmentError("too_large");
          }
          const filePath = fileInfo.data.file_path?.trim() ?? "";
          if (!isSafeTelegramFilePath(filePath)) {
            throw new InboundAttachmentError("download_failed");
          }
          let fileRes: Response;
          try {
            fileRes = await options.fetch(`${base}/file/bot${token}/${filePath}`, {
              method: "GET",
              signal: reqSignal,
            });
          } catch (error) {
            if (reqSignal.aborted) throw error;
            throw new InboundAttachmentError("download_failed");
          }
          if (fileRes.status === 413) {
            await fileRes.body?.cancel().catch(() => undefined);
            throw new InboundAttachmentError("too_large");
          }
          if (!fileRes.ok) {
            await fileRes.body?.cancel().catch(() => undefined);
            throw new InboundAttachmentError("download_failed");
          }
          let bytes: Uint8Array;
          try {
            bytes = await readBoundedBytes(fileRes, maxBytes, reqSignal);
          } catch (error) {
            if (error instanceof InboundAttachmentError) throw error;
            if (reqSignal.aborted) throw error;
            throw new InboundAttachmentError("download_failed");
          }
          const filename =
            name ||
            filenameFromContentDisposition(fileRes.headers.get("content-disposition")) ||
            filePath.split("/").at(-1);
          return { bytes, ...(filename ? { filename } : {}) };
        },
      });

      const extractAttachments = (message: z.infer<typeof MessageSchema>): InboundAttachment[] => {
        const list: InboundAttachment[] = [];
        const seen = new Set<string>();
        const push = (fileId: string, hintKind: "image" | "file", name?: string, size?: number) => {
          if (!fileId || seen.has(fileId)) return;
          seen.add(fileId);
          list.push(makeAttachment(fileId, hintKind, name, size));
        };
        if (message.photo?.length) {
          const largest = pickLargestPhoto(message.photo);
          if (largest) push(largest.file_id, "image", undefined, largest.file_size);
        }
        if (message.document) {
          push(
            message.document.file_id,
            "file",
            message.document.file_name,
            message.document.file_size,
          );
        }
        if (message.video) {
          push(message.video.file_id, "file", message.video.file_name, message.video.file_size);
        }
        if (message.audio) {
          push(message.audio.file_id, "file", message.audio.file_name, message.audio.file_size);
        }
        if (message.voice) {
          push(message.voice.file_id, "file", undefined, message.voice.file_size);
        }
        if (message.animation) {
          push(
            message.animation.file_id,
            "file",
            message.animation.file_name,
            message.animation.file_size,
          );
        }
        if (message.sticker) {
          push(message.sticker.file_id, "file", undefined, message.sticker.file_size);
        }
        return list;
      };

      const toInbound = (message: z.infer<typeof MessageSchema>): InboundMessage | undefined => {
        if (!message.from) return undefined;
        const attachments = extractAttachments(message);
        const raw = message.text ?? message.caption ?? "";
        if (!raw && attachments.length === 0) return undefined;
        const dm = message.chat.type === "private";
        const entities = message.entities ?? message.caption_entities ?? [];
        let addressed = dm;
        let text = raw;
        let command: InboundMessage["command"];
        const first = entities[0];
        if (raw && first?.type === "bot_command" && first.offset === 0) {
          const [name = "", target] = raw.slice(1, first.length).toLowerCase().split("@");
          // `/cmd@otherbot` belongs to another bot in the same group.
          if (!target || target === username) {
            command = { name, args: raw.slice(first.length).trim() };
            addressed = true;
          } else {
            return undefined;
          }
        }
        if (raw) {
          for (const entity of entities) {
            if (entity.type !== "mention") continue;
            if (
              raw.slice(entity.offset + 1, entity.offset + entity.length).toLowerCase() === username
            ) {
              addressed = true;
              text = (
                raw.slice(0, entity.offset) + raw.slice(entity.offset + entity.length)
              ).trim();
            }
          }
        }
        if (message.reply_to_message?.from?.id === me.id) addressed = true;
        // Private chats with topics enabled carry `message_thread_id`; forum groups also set `is_topic_message`.
        const topic = dm
          ? message.message_thread_id
            ? String(message.message_thread_id)
            : ""
          : message.is_topic_message && message.message_thread_id
            ? String(message.message_thread_id)
            : "";
        return {
          chatId: String(message.chat.id),
          chatKind: dm ? "dm" : "group",
          chatTitle: dm ? fullName(message.from) : (message.chat.title ?? "?"),
          messageId: String(message.message_id),
          topic,
          sender: {
            id: String(message.from.id),
            name: fullName(message.from),
            isBot: message.from.is_bot,
          },
          text,
          addressed,
          ...(message.reply_to_message
            ? { replyTo: String(message.reply_to_message.message_id) }
            : {}),
          ...(command ? { command } : {}),
          ...(attachments.length > 0 ? { attachments } : {}),
        };
      };

      const dispatch = async (update: z.infer<typeof UpdateSchema>, h: ChannelHandlers) => {
        if (update.message) {
          const inbound = toInbound(update.message);
          if (inbound) await h.message(inbound);
        }
        const press = update.callback_query;
        if (press?.message && press.data) {
          await h.action({
            chatId: String(press.message.chat.id),
            chatKind: press.message.chat.type === "private" ? "dm" : "group",
            messageId: String(press.message.message_id),
            eventId: press.id,
            ...(press.message.message_thread_id
              ? { topic: String(press.message.message_thread_id) }
              : {}),
            sender: { id: String(press.from.id), name: fullName(press.from) },
            data: press.data,
            ack: async (text) => {
              await call(
                "answerCallbackQuery",
                { callback_query_id: press.id, ...(text ? { text } : {}) },
                signal,
              ).catch(() => {
                // The spinner times out by itself on Telegram's side; nothing to undo.
              });
            },
          });
        }
        const inline = update.inline_query;
        if (inline && h.suggest) {
          void h
            .suggest({
              sender: { id: String(inline.from.id), name: fullName(inline.from) },
              query: inline.query,
            })
            .then((items) =>
              call(
                "answerInlineQuery",
                {
                  inline_query_id: inline.id,
                  cache_time: 5,
                  is_personal: true,
                  results: items.slice(0, 50).map((item) => ({
                    type: "article",
                    id: `${item.kind}:${item.id}`.slice(0, 64),
                    title: item.name,
                    ...(item.description ? { description: item.description.slice(0, 120) } : {}),
                    // Inline results are submitted immediately, not inserted into a draft.
                    // Choosing a Bot without a message is a switch rather than a one-off address.
                    input_message_content: { message_text: `/switch ${item.name}` },
                  })),
                },
                signal,
              ),
            )
            .catch(() => {
              // Inline suggestion queries expire quickly; a missed query only hides the dropdown.
            });
        }
      };

      const poll = async () => {
        let backoff = 1000;
        let reported: string | undefined;
        while (!signal.aborted) {
          try {
            const batch = z.array(z.unknown()).parse(
              await call(
                "getUpdates",
                {
                  timeout: pollSeconds,
                  allowed_updates: ["message", "callback_query", "inline_query"],
                  ...(offset !== undefined ? { offset } : {}),
                },
                signal,
                (pollSeconds + 15) * 1000,
              ),
            );
            const updates = batch
              .flatMap((raw) => {
                const record = UpdateIdSchema.safeParse(raw);
                return record.success ? [{ id: record.data.update_id, raw }] : [];
              })
              .sort((a, b) => a.id - b.id);
            // The offset can only acknowledge an actual update id. A whole batch with no
            // usable id goes through retry backoff rather than spinning on the same response.
            if (batch.length && !updates.length) throw new ChannelError("platform_unavailable");
            for (const { id, raw } of updates) {
              if (signal.aborted) return;
              if (offset !== undefined && id < offset) continue;
              const update = UpdateSchema.safeParse(raw);
              if (update.success) await dispatch(update.data, handlers);
              if (signal.aborted) return;
              // Telegram treats the next request as acknowledgement. Failed admissions stay
              // eligible for a retry, while malformed payloads with a valid id are skipped.
              const next = id + 1;
              handlers.cursor(String(next));
              offset = next;
            }
            if (reported !== "ok") handlers.status({ connected: true });
            reported = "ok";
            backoff = 1000;
          } catch (error) {
            if (signal.aborted) return;
            const code = error instanceof ChannelError ? error.failure : "internal";
            if (reported !== code) handlers.status({ connected: false, failure: code });
            reported = code;
            // A wrong token stays wrong; the person fixes it in Settings, which reconnects.
            if (code === "credentials_invalid") return;
            const wait =
              error instanceof ChannelError && error.retryAfter ? error.retryAfter * 1000 : backoff;
            backoff = Math.min(backoff * 2, 60_000);
            await delay(wait, undefined, { signal }).catch(() => {});
          }
        }
      };
      let polling: Promise<void> | undefined;

      const body = (chatId: string, message: OutboundMessage) => {
        const html = markdownToTelegramHtml(plainCardMarkdown(message));
        const label = senderLabel(message);
        return {
          chat_id: chatId,
          text: label ? `<b>【${escapeHtml(label)}】</b>\n${html}` : html,
          parse_mode: "HTML",
          link_preview_options: { is_disabled: true },
          ...(message.topic ? { message_thread_id: Number(message.topic) } : {}),
          ...(message.replyTo
            ? {
                reply_parameters: {
                  message_id: Number(message.replyTo),
                  allow_sending_without_reply: true,
                },
              }
            : {}),
          ...(message.buttons
            ? {
                reply_markup: {
                  inline_keyboard: message.buttons.map((row) =>
                    row.map((b) => ({ text: b.label, callback_data: b.data })),
                  ),
                },
              }
            : {}),
        };
      };
      // Telegram refuses HTML it cannot parse; plain text then still reaches the person.
      const withFallback = async <T>(attempt: (plain: boolean) => Promise<T>) => {
        try {
          return await attempt(false);
        } catch (error) {
          if (error instanceof ChannelError && error.failure === "internal") return attempt(true);
          throw error;
        }
      };
      const plainBody = (chatId: string, message: OutboundMessage) => {
        const { parse_mode: _parse, ...rest } = body(chatId, message);
        const label = senderLabel(message);
        return { ...rest, text: (label ? `【${label}】\n` : "") + plainCardMarkdown(message) };
      };

      const result: ChannelConnection = {
        platform: "telegram",
        ...identity,
        maxText: MAX_TEXT,
        capabilities: TELEGRAM_CAPABILITIES,
        start() {
          if (!signal.aborted) polling ??= poll();
        },
        async send(chatId, message, sendSignal) {
          const sent = await withFallback((plain) =>
            call(
              "sendMessage",
              plain ? plainBody(chatId, message) : body(chatId, message),
              AbortSignal.any([signal, sendSignal]),
            ),
          );
          return String(z.object({ message_id: z.number() }).parse(sent).message_id);
        },
        maxFileBytes: MAX_UPLOAD_BYTES,
        async sendFile(chatId, file, fileSignal) {
          // Photos above Telegram's photo limit still arrive, as a document.
          const photo = file.kind === "image" && file.data.byteLength <= MAX_PHOTO_BYTES;
          const form = new FormData();
          form.set("chat_id", chatId);
          form.set(
            photo ? "photo" : "document",
            new Blob([file.data], { type: file.mimeType }),
            file.name,
          );
          const label = senderLabel(file);
          if (label) form.set("caption", `【${label}】`);
          if (file.topic) form.set("message_thread_id", file.topic);
          if (file.replyTo)
            form.set(
              "reply_parameters",
              JSON.stringify({
                message_id: Number(file.replyTo),
                allow_sending_without_reply: true,
              }),
            );
          const sent = await call(
            photo ? "sendPhoto" : "sendDocument",
            form,
            AbortSignal.any([signal, fileSignal]),
            UPLOAD_TIMEOUT_MS,
          );
          return String(z.object({ message_id: z.number() }).parse(sent).message_id);
        },
        async edit(chatId, messageId, message, editSignal) {
          const editable = (plain: boolean) => {
            const { chat_id, text, parse_mode, link_preview_options, reply_markup } = {
              parse_mode: undefined,
              reply_markup: undefined,
              ...(plain ? plainBody(chatId, message) : body(chatId, message)),
            } as Record<string, unknown>;
            return {
              chat_id,
              message_id: Number(messageId),
              text,
              parse_mode,
              link_preview_options,
              reply_markup,
            };
          };
          try {
            await withFallback((plain) =>
              call("editMessageText", editable(plain), AbortSignal.any([signal, editSignal])),
            );
          } catch (error) {
            // "message is not modified" arrives as a 400; the text on screen is already right.
            if (!(error instanceof ChannelError && error.failure === "internal")) throw error;
          }
        },
        async stream(chatId, streamId, message, streamSignal) {
          if (!draftSupported) return { supported: false };
          const label = senderLabel(message);
          const html = markdownToTelegramHtml(plainCardMarkdown(message));
          try {
            await call(
              "sendMessageDraft",
              {
                chat_id: chatId,
                draft_id: draftIdFor(streamId),
                text: label ? `<b>【${escapeHtml(label)}】</b>\n${html}` : html,
                parse_mode: "HTML",
                ...(message.topic ? { message_thread_id: Number(message.topic) } : {}),
              },
              AbortSignal.any([signal, streamSignal]),
            );
            return { supported: true };
          } catch (error) {
            // Older Bot API clients or chats without draft support return 400/404; fall back to edit.
            if (
              error instanceof ChannelError &&
              (error.failure === "internal" ||
                error.failure === "credentials_invalid" ||
                error.failure === "unsupported")
            ) {
              draftSupported = false;
              return { supported: false };
            }
            throw error;
          }
        },
        async finishStream(chatId, _streamId, message, finishSignal) {
          return result.send(chatId, message, finishSignal);
        },
        async createTopic(chatId, title, topicSignal) {
          try {
            const created = await call(
              "createForumTopic",
              { chat_id: chatId, name: title.slice(0, 128) },
              AbortSignal.any([signal, topicSignal]),
            );
            const parsed = z.object({ message_thread_id: z.number() }).safeParse(created);
            return parsed.success ? String(parsed.data.message_thread_id) : null;
          } catch {
            // Regular chats without topics reject createForumTopic; callers stay in the main chat.
            return null;
          }
        },
        typing(chatId, topic) {
          void call(
            "sendChatAction",
            {
              chat_id: chatId,
              action: "typing",
              ...(topic ? { message_thread_id: Number(topic) } : {}),
            },
            signal,
          ).catch(() => {
            // Only a hint; the reply itself follows.
          });
        },
        async setCommands(commands, commandSignal, scope) {
          const chatId = scope ? Number(scope.chatId) : undefined;
          const senderId = scope ? Number(scope.senderId) : undefined;
          if (scope && (!Number.isSafeInteger(chatId) || !Number.isSafeInteger(senderId))) return;
          await call(
            "setMyCommands",
            {
              commands: commands
                .filter((c) => /^[a-z0-9_]{1,32}$/.test(c.name))
                .slice(0, 100)
                .map((c) => ({
                  command: c.name,
                  description: c.description.slice(0, 256) || c.name,
                })),
              ...(scope
                ? {
                    scope:
                      scope.chatKind === "dm"
                        ? { type: "chat", chat_id: chatId }
                        : { type: "chat_member", chat_id: chatId, user_id: senderId },
                  }
                : {}),
            },
            AbortSignal.any([signal, commandSignal]),
          );
        },
        async close() {
          connection.abort();
          await polling;
        },
      };
      return result;
    },
  };
}
