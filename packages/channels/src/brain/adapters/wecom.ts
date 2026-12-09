import { createDecipheriv, createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { filenameFromContentDisposition, readBoundedBytes } from "./download-bytes.ts";
import {
  type ChannelAdapter,
  type ChannelAdapterCapabilities,
  type ChannelConnection,
  ChannelError,
  type InboundAttachment,
  InboundAttachmentError,
  type InboundMessage,
  type OutboundFile,
  type OutboundMessage,
} from "./types.ts";
import { buildWeComTemplateCard, formatWeComStreamMarkdown } from "./wecom-cards.ts";
import { type ChannelSocket, openWebSocket } from "./ws.ts";

const DEFAULT_WECOM_WS = "wss://openws.work.weixin.qq.com";
const DEFAULT_PING_INTERVAL_MS = 30_000;
const REQUEST_TIMEOUT_MS = 15_000;
const REQ_ID_TTL_MS = 5 * 60 * 1000;
const MAX_TEXT = 4000;
const MAX_TRACKED = 500;
/**
 * Long-connection media upload (`aibot_upload_media_init` → `_chunk` × n → `_finish`): chunks of at
 * most 512 KB before base64, at least 5 bytes in all, images (png/jpg/gif) up to 10 MB, files up
 * to 20 MB. https://developer.work.weixin.qq.com/document/path/101463
 */
const UPLOAD_CHUNK_BYTES = 512 * 1024;
const MIN_UPLOAD_BYTES = 5;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_FILENAME_BYTES = 256;
const UPLOAD_TIMEOUT_MS = 120_000;
/** A message callback's req_id may be replied to for 24 hours (same doc). */
const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;
const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif"]);
const IMAGE_MIME_EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
};

export const WECOM_CAPABILITIES: ChannelAdapterCapabilities = {
  streaming: "stream",
  topics: false,
  buttons: true,
  identityPerMessage: "card_header",
  suggestions: "card_menu",
  groups: true,
};

export interface WeComAdapterConfig {
  /** Overrides the WeCom Smart Bot WebSocket URL for local fake-server tests. */
  apiBaseUrl?: string;
  /** Heartbeat interval in ms (defaults to 30000). */
  pingIntervalMs?: number;
}

const FrameSchema = z.object({
  cmd: z.string().optional(),
  headers: z.object({ req_id: z.string().optional() }).passthrough().optional(),
  body: z.record(z.string(), z.unknown()).optional(),
  errcode: z.number().optional(),
  errmsg: z.string().optional(),
});

const UploadInitAckSchema = z.object({ upload_id: z.string().min(1) });
const UploadFinishAckSchema = z.object({ media_id: z.string().min(1) });

const WeComImageSchema = z
  .object({
    url: z.string().optional(),
    aeskey: z.string().optional(),
  })
  .passthrough();

const WeComFileSchema = z
  .object({
    url: z.string().optional(),
    aeskey: z.string().optional(),
    filename: z.string().optional(),
    name: z.string().optional(),
  })
  .passthrough();

const MsgCallbackBodySchema = z.object({
  msgid: z.string(),
  aibotid: z.string().optional(),
  chatid: z.string().optional(),
  chatname: z.string().optional(),
  chattype: z.enum(["single", "group"]).optional(),
  from: z.object({
    userid: z.string(),
    name: z.string().optional(),
  }),
  msgtype: z.string().optional(),
  text: z.object({ content: z.string().optional() }).optional(),
  image: WeComImageSchema.optional(),
  file: WeComFileSchema.optional(),
  mixed: z
    .object({
      msg_item: z
        .array(
          z
            .object({
              msgtype: z.string().optional(),
              text: z.object({ content: z.string().optional() }).optional(),
              image: WeComImageSchema.optional(),
              file: WeComFileSchema.optional(),
            })
            .passthrough(),
        )
        .optional(),
    })
    .optional(),
  quote: z
    .object({
      msgid: z.string().optional(),
      msgtype: z.string().optional(),
      text: z.object({ content: z.string().optional() }).optional(),
    })
    .optional(),
});

const EventCallbackBodySchema = z.object({
  msgid: z.string().optional(),
  aibotid: z.string().optional(),
  chatid: z.string().optional(),
  chattype: z.enum(["single", "group"]).optional(),
  from: z
    .object({
      userid: z.string(),
      name: z.string().optional(),
    })
    .optional(),
  event: z
    .object({
      eventtype: z.string(),
      event_key: z.string().optional(),
      template_card_event: z
        .object({
          card_type: z.string().optional(),
          event_key: z.string().optional(),
          task_id: z.string().optional(),
          selected_items: z.unknown().optional(),
        })
        .optional(),
    })
    .optional(),
});

const CREDENTIAL_ERRCODES = new Set([
  40001, 40013, 40014, 40056, 41001, 42001, 48002, 93001, 93002, 853000,
]);
const PERMISSION_ERRCODES = new Set([48001, 60011, 60020]);
const CONFLICT_ERRCODES = new Set([40058, 93010, 93011]);
const RATE_LIMIT_ERRCODES = new Set([45009, 45033]);
const CONFLICT_CLOSE_CODES = new Set([4001, 4002, 4009, 4409]);
const CONFLICT_PATTERN =
  /kick|duplicate|conflict|replaced|another|other\s+computer|occupied|already\s+connected|repeat|新连接|重复|顶掉|挤下线/i;
const CREDENTIAL_PATTERN = /secret|bot_id|invalid\s+cred|auth\s+fail|unauthorized/i;

function mapWeComError(errcode: number, errmsg?: string): ChannelError {
  if (CONFLICT_ERRCODES.has(errcode) || (errmsg && CONFLICT_PATTERN.test(errmsg))) {
    return new ChannelError("taken_by_other_computer");
  }
  if (CREDENTIAL_ERRCODES.has(errcode) || (errmsg && CREDENTIAL_PATTERN.test(errmsg))) {
    return new ChannelError("credentials_invalid");
  }
  if (PERMISSION_ERRCODES.has(errcode)) return new ChannelError("permission_missing");
  if (RATE_LIMIT_ERRCODES.has(errcode)) return new ChannelError("rate_limited");
  return new ChannelError("platform_unavailable");
}

function isKickClose(code: number, reason: string): boolean {
  return CONFLICT_CLOSE_CODES.has(code) || CONFLICT_PATTERN.test(reason);
}

function normalizeWsUrl(raw: string): string {
  const url = new URL(raw);
  if (url.protocol === "http:") url.protocol = "ws:";
  else if (url.protocol === "https:") url.protocol = "wss:";
  return url.toString();
}

function trackBounded<V>(map: Map<string, V>, key: string, value: V): void {
  map.set(key, value);
  if (map.size > MAX_TRACKED) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

interface WeComAttachmentDescriptor {
  hintKind: "image" | "file";
  url: string;
  aeskey?: string;
  name?: string;
}

function extractWeComText(body: z.infer<typeof MsgCallbackBodySchema>): string {
  if (body.text?.content) return body.text.content;
  if (body.mixed?.msg_item?.length) {
    return body.mixed.msg_item
      .map((item) => item.text?.content ?? "")
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

function extractWeComAttachments(
  body: z.infer<typeof MsgCallbackBodySchema>,
): WeComAttachmentDescriptor[] {
  const out: WeComAttachmentDescriptor[] = [];

  if (body.msgtype === "image" || (!body.msgtype && body.image)) {
    if (body.image?.url) {
      out.push({
        hintKind: "image",
        url: body.image.url,
        ...(body.image.aeskey ? { aeskey: body.image.aeskey } : {}),
      });
    }
    return out;
  }

  if (body.msgtype === "file" || (!body.msgtype && body.file)) {
    if (body.file?.url) {
      const name = (body.file.filename ?? body.file.name)?.trim() || undefined;
      out.push({
        hintKind: "file",
        url: body.file.url,
        ...(body.file.aeskey ? { aeskey: body.file.aeskey } : {}),
        ...(name ? { name } : {}),
      });
    }
    return out;
  }

  if (body.msgtype === "mixed" || body.mixed?.msg_item?.length) {
    for (const item of body.mixed?.msg_item ?? []) {
      if ((item.msgtype === "image" || (!item.msgtype && item.image)) && item.image?.url) {
        out.push({
          hintKind: "image",
          url: item.image.url,
          ...(item.image.aeskey ? { aeskey: item.image.aeskey } : {}),
        });
      } else if ((item.msgtype === "file" || (!item.msgtype && item.file)) && item.file?.url) {
        const name = (item.file.filename ?? item.file.name)?.trim() || undefined;
        out.push({
          hintKind: "file",
          url: item.file.url,
          ...(item.file.aeskey ? { aeskey: item.file.aeskey } : {}),
          ...(name ? { name } : {}),
        });
      }
    }
  }

  return out;
}

function isAllowedDownloadUrl(rawUrl: string, apiBaseUrl?: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol === "https:") return true;
  if (apiBaseUrl) {
    try {
      const base = new URL(apiBaseUrl);
      if (base.protocol === "ws:") base.protocol = "http:";
      else if (base.protocol === "wss:") base.protocol = "https:";
      if (parsed.origin === base.origin) return true;
    } catch {
      // Ignore malformed override URL.
    }
  }
  return false;
}

function decodeWeComAesKey(raw: string): Buffer {
  const trimmed = raw.trim();
  if (!trimmed || !/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) {
    throw new InboundAttachmentError("decrypt_failed");
  }
  const rem = trimmed.length % 4;
  if (rem === 1) throw new InboundAttachmentError("decrypt_failed");
  const padded = rem === 0 ? trimmed : `${trimmed}${"=".repeat(4 - rem)}`;
  const key = Buffer.from(padded, "base64");
  if (key.byteLength !== 32) {
    throw new InboundAttachmentError("decrypt_failed");
  }
  return key;
}

function decryptWeComMedia(ciphertext: Uint8Array, aeskey: string): Uint8Array {
  const key = decodeWeComAesKey(aeskey);
  if (ciphertext.byteLength === 0 || ciphertext.byteLength % 16 !== 0) {
    throw new InboundAttachmentError("decrypt_failed");
  }
  let decrypted: Buffer;
  try {
    const iv = key.subarray(0, 16);
    const decipher = createDecipheriv("aes-256-cbc", key, iv);
    decipher.setAutoPadding(false);
    decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new InboundAttachmentError("decrypt_failed");
  }
  if (decrypted.byteLength === 0) {
    throw new InboundAttachmentError("decrypt_failed");
  }
  const pad = decrypted[decrypted.byteLength - 1];
  if (pad === undefined || pad < 1 || pad > 32 || pad > decrypted.byteLength) {
    throw new InboundAttachmentError("decrypt_failed");
  }
  for (let i = decrypted.byteLength - pad; i < decrypted.byteLength; i++) {
    if (decrypted[i] !== pad) {
      throw new InboundAttachmentError("decrypt_failed");
    }
  }
  return new Uint8Array(decrypted.buffer, decrypted.byteOffset, decrypted.byteLength - pad);
}

/**
 * WeCom shows only png/jpg/gif up to 10 MB as inline images; anything else still arrives as a
 * file. The upload judges format by the name, so a bare image name gets its MIME extension.
 */
function wecomMedia(file: OutboundFile): { type: "image" | "file"; name: string } {
  const dot = file.name.lastIndexOf(".");
  const ext = dot > 0 ? file.name.slice(dot + 1).toLowerCase() : "";
  if (file.kind === "image" && file.data.byteLength <= MAX_IMAGE_BYTES) {
    if (IMAGE_EXTENSIONS.has(ext)) return { type: "image", name: uploadFilename(file.name) };
    const fromMime = IMAGE_MIME_EXTENSIONS[file.mimeType];
    if (fromMime) return { type: "image", name: uploadFilename(`${file.name}.${fromMime}`) };
  }
  return { type: "file", name: uploadFilename(file.name) };
}

/** Trims a long name to the upload limit in UTF-8 bytes while keeping its extension. */
function uploadFilename(name: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(name).byteLength <= MAX_FILENAME_BYTES) return name;
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 && name.length - dot <= 16 ? name.slice(dot) : "";
  let stem = Array.from(ext ? name.slice(0, dot) : name);
  while (stem.length && encoder.encode(stem.join("") + ext).byteLength > MAX_FILENAME_BYTES) {
    stem = stem.slice(0, -1);
  }
  return stem.join("") + ext;
}

function stripLeadingGroupMention(text: string): string {
  // WeCom prefixes group messages with `@BotName ` (sometimes using Unicode space \u2005).
  return text.replace(/^@[^\s\u2005]+[\s\u2005]+/, "").trim();
}

interface PendingAck {
  resolve(frame: z.infer<typeof FrameSchema>): void;
  reject(error: Error): void;
  timer: ReturnType<typeof setTimeout>;
}

interface ActiveRequest {
  reqId: string;
  chatType: "single" | "group";
  receivedAt: number;
}

export function wecomAdapter(config: WeComAdapterConfig = {}): ChannelAdapter {
  const pingIntervalMs = config.pingIntervalMs ?? DEFAULT_PING_INTERVAL_MS;
  return {
    platform: "wecom",
    capabilities: WECOM_CAPABILITIES,
    async connect(credentials, handlers, options) {
      if (credentials.platform !== "wecom") throw new ChannelError("internal");
      const { botId, secret } = credentials;
      const wsUrl = normalizeWsUrl(options.apiBaseUrl ?? config.apiBaseUrl ?? DEFAULT_WECOM_WS);

      const connection = new AbortController();
      const signal = AbortSignal.any([options.signal, connection.signal]);

      const pendingAcks = new Map<string, PendingAck>();
      const activeRequests = new Map<string, ActiveRequest>();
      const activeStreams = new Map<string, { reqId: string; chatId: string }>();
      const cardEventReqIds = new Map<string, { reqId: string; at: number }>();
      const chatTypes = new Map<string, "single" | "group">();
      // Unlike activeRequests this survives the text reply, so the reply's files can follow it.
      const replyRequests = new Map<string, ActiveRequest>();

      let currentSocket: ChannelSocket | undefined;
      let pingTimer: ReturnType<typeof setInterval> | undefined;
      let missedPongs = 0;
      let takenOver = false;

      const failPendingAcks = (error: Error) => {
        for (const [id, pending] of pendingAcks) {
          clearTimeout(pending.timer);
          pending.reject(error);
          pendingAcks.delete(id);
        }
      };

      const sendCommand = (
        socket: ChannelSocket,
        cmd: string,
        reqId: string,
        body: Record<string, unknown> | undefined,
        callSignal: AbortSignal,
      ): Promise<z.infer<typeof FrameSchema>> => {
        if (!socket.isOpen) return Promise.reject(new ChannelError("network_unreachable"));
        return new Promise((resolve, reject) => {
          if (callSignal.aborted) {
            reject(callSignal.reason ?? new ChannelError("internal"));
            return;
          }
          const onAbort = () => {
            const p = pendingAcks.get(reqId);
            if (!p) return;
            clearTimeout(p.timer);
            pendingAcks.delete(reqId);
            reject(callSignal.reason ?? new ChannelError("internal"));
          };
          const timer = setTimeout(() => {
            callSignal.removeEventListener("abort", onAbort);
            pendingAcks.delete(reqId);
            reject(new ChannelError("network_unreachable"));
          }, REQUEST_TIMEOUT_MS);

          pendingAcks.set(reqId, {
            resolve: (frame) => {
              callSignal.removeEventListener("abort", onAbort);
              resolve(frame);
            },
            reject: (err) => {
              callSignal.removeEventListener("abort", onAbort);
              reject(err);
            },
            timer,
          });
          callSignal.addEventListener("abort", onAbort, { once: true });

          const payload: Record<string, unknown> = {
            cmd,
            headers: { req_id: reqId },
            ...(body !== undefined ? { body } : {}),
          };
          socket.sendText(JSON.stringify(payload));
        });
      };

      const requireSocket = (): ChannelSocket => {
        if (takenOver) throw new ChannelError("taken_by_other_computer");
        if (!currentSocket?.isOpen) throw new ChannelError("network_unreachable");
        return currentSocket;
      };

      const sendChecked = async (
        cmd: string,
        reqId: string,
        body: Record<string, unknown>,
        callSignal: AbortSignal,
      ): Promise<z.infer<typeof FrameSchema>> => {
        const socket = requireSocket();
        const ack = await sendCommand(socket, cmd, reqId, body, callSignal);
        if (ack.errcode !== undefined && ack.errcode !== 0) {
          throw mapWeComError(ack.errcode, ack.errmsg);
        }
        return ack;
      };

      const freshRequest = (chatId: string): ActiveRequest | undefined => {
        const entry = activeRequests.get(chatId);
        if (!entry) return undefined;
        if (Date.now() - entry.receivedAt > REQ_ID_TTL_MS) {
          activeRequests.delete(chatId);
          return undefined;
        }
        return entry;
      };

      const markTakenOver = (socket?: ChannelSocket) => {
        if (takenOver) return;
        takenOver = true;
        clearInterval(pingTimer);
        pingTimer = undefined;
        handlers.status({ connected: false, failure: "taken_by_other_computer" });
        failPendingAcks(new ChannelError("taken_by_other_computer"));
        socket?.close(1000, "taken_over");
      };

      const downloadAttachment = async (
        descriptor: WeComAttachmentDescriptor,
        downloadSignal: AbortSignal,
        maxBytes: number,
      ): Promise<{ bytes: Uint8Array; filename?: string }> => {
        const overrideBase = options.apiBaseUrl ?? config.apiBaseUrl;
        if (!isAllowedDownloadUrl(descriptor.url, overrideBase)) {
          throw new InboundAttachmentError("download_failed");
        }
        const reqSignal = AbortSignal.any([
          signal,
          downloadSignal,
          AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
        ]);
        let response: Response;
        try {
          response = await options.fetch(descriptor.url, { signal: reqSignal });
        } catch (error) {
          if (downloadSignal.aborted) throw error;
          throw new InboundAttachmentError("download_failed");
        }
        if (!response.ok) {
          await response.body?.cancel().catch(() => undefined);
          if (response.status === 403) {
            throw new InboundAttachmentError("permission_missing");
          }
          throw new InboundAttachmentError("download_failed");
        }

        // Allow up to 64 extra bytes before decrypting to accommodate PKCS#7 padding.
        const readLimit = descriptor.aeskey ? maxBytes + 64 : maxBytes;
        let rawBytes: Uint8Array;
        try {
          rawBytes = await readBoundedBytes(response, readLimit, reqSignal);
        } catch (error) {
          if (error instanceof InboundAttachmentError) throw error;
          if (downloadSignal.aborted) throw error;
          throw new InboundAttachmentError("download_failed");
        }

        const bytes = descriptor.aeskey ? decryptWeComMedia(rawBytes, descriptor.aeskey) : rawBytes;
        if (bytes.byteLength > maxBytes) {
          throw new InboundAttachmentError("too_large");
        }

        const filename =
          descriptor.name ??
          filenameFromContentDisposition(response.headers.get("content-disposition"));
        return { bytes, ...(filename ? { filename } : {}) };
      };

      const handleMsgCallback = (reqId: string, body: Record<string, unknown>) => {
        const parsed = MsgCallbackBodySchema.safeParse(body);
        if (!parsed.success) return;
        const msg = parsed.data;
        const rawText = extractWeComText(msg);
        const descriptors = extractWeComAttachments(msg);
        if (!rawText.trim() && descriptors.length === 0) return;

        const isDm = msg.chattype === "single" || !msg.chatid;
        const chatType: "single" | "group" = isDm ? "single" : "group";
        const chatId = isDm ? msg.from.userid : (msg.chatid as string);
        const senderName = msg.from.name?.trim() || msg.from.userid;

        trackBounded(chatTypes, chatId, chatType);
        trackBounded(activeRequests, chatId, { reqId, chatType, receivedAt: Date.now() });
        trackBounded(replyRequests, chatId, { reqId, chatType, receivedAt: Date.now() });

        const text = isDm ? rawText.trim() : stripLeadingGroupMention(rawText);
        if (!text && descriptors.length === 0) return;

        const attachments: InboundAttachment[] = descriptors.map((descriptor) => ({
          hintKind: descriptor.hintKind,
          ...(descriptor.name ? { name: descriptor.name } : {}),
          download: (downloadSignal, maxBytes) =>
            downloadAttachment(descriptor, downloadSignal, maxBytes),
        }));

        const inbound: InboundMessage = {
          chatId,
          chatKind: isDm ? "dm" : "group",
          chatTitle: isDm ? senderName : (msg.chatname ?? chatId),
          messageId: msg.msgid,
          topic: "",
          sender: { id: msg.from.userid, name: senderName, isBot: false },
          text,
          addressed: true,
          ...(msg.quote?.msgid ? { replyTo: msg.quote.msgid } : {}),
          ...(attachments.length ? { attachments } : {}),
          rawMeta: { reqId, chattype: chatType },
        };
        handlers.message(inbound);
      };

      const handleEventCallback = async (
        socket: ChannelSocket,
        reqId: string,
        body: Record<string, unknown>,
      ) => {
        const parsed = EventCallbackBodySchema.safeParse(body);
        if (!parsed.success || !parsed.data.event) return;
        const { event, from, chatid, chattype, msgid } = parsed.data;

        if (event.eventtype === "disconnected_event") {
          markTakenOver(socket);
          return;
        }

        const isDm = chattype === "single" || !chatid;
        const chatType: "single" | "group" = isDm ? "single" : "group";
        const senderId = from?.userid;
        const senderName = from?.name?.trim() || senderId || "?";
        const chatId = isDm ? senderId : chatid;
        if (!senderId || !chatId) return;

        trackBounded(chatTypes, chatId, chatType);

        const cardEvent = event.template_card_event;
        const eventKey = cardEvent?.event_key ?? event.event_key ?? "";
        const taskId = cardEvent?.task_id ?? msgid ?? "";

        if (taskId) {
          trackBounded(cardEventReqIds, taskId, { reqId, at: Date.now() });
        }

        // Legacy menu and picker cards also use the shared switch flow instead of an adapter-local
        // picker that merely told the person to type a name.
        if (
          eventKey === "who" ||
          eventKey === "pibot_who" ||
          eventKey === "pibot_who_open" ||
          eventKey.startsWith("pibot_who_pick:")
        ) {
          const args = eventKey.startsWith("pibot_who_pick:")
            ? eventKey.slice("pibot_who_pick:".length).trim()
            : "";
          await handlers.message({
            chatId,
            chatKind: isDm ? "dm" : "group",
            chatTitle: senderName,
            messageId: `action:${reqId}`,
            topic: "",
            sender: { id: senderId, name: senderName, isBot: false },
            text: `/switch ${args}`.trim(),
            command: { name: "switch", args },
            addressed: true,
          });
          return;
        }

        if (event.eventtype === "template_card_event" && eventKey) {
          handlers.action({
            chatId,
            chatKind: isDm ? "dm" : "group",
            messageId: taskId,
            eventId: reqId,
            sender: { id: senderId, name: senderName },
            data: eventKey,
            ack: async (text) => {
              if (!text) return;
              await sendChecked(
                "aibot_respond_msg",
                reqId,
                {
                  msgtype: "template_card",
                  template_card: buildWeComTemplateCard(
                    { markdown: text, card: { kind: "notice", title: "提示" } },
                    `pibot_ack_${randomUUID().slice(0, 12)}`,
                  ),
                },
                signal,
              ).catch(() => {
                // Best-effort feedback notice.
              });
            },
          });
        }
      };

      const startHeartbeat = (socket: ChannelSocket) => {
        clearInterval(pingTimer);
        missedPongs = 0;
        pingTimer = setInterval(() => {
          if (!socket.isOpen || signal.aborted || takenOver) return;
          const reqId = `ping_${randomUUID()}`;
          void sendCommand(socket, "ping", reqId, undefined, signal)
            .then(() => {
              missedPongs = 0;
            })
            .catch(() => {
              if (signal.aborted || takenOver) return;
              missedPongs++;
              if (missedPongs >= 2) {
                socket.close(1001, "heartbeat_timeout");
              }
            });
        }, pingIntervalMs);
      };

      const connectAndSubscribe = async (
        connectSignal: AbortSignal,
      ): Promise<{ socket: ChannelSocket; closed: Promise<{ code: number; reason: string }> }> => {
        const socket = await openWebSocket(wsUrl, {
          signal: connectSignal,
          handwrittenHandshake: true,
          ...(options.proxyUrl ? { proxyUrl: options.proxyUrl } : {}),
        });
        currentSocket = socket;

        const closed = new Promise<{ code: number; reason: string }>((resolveClosed) => {
          let done = false;
          const finish = (info: { code: number; reason: string }) => {
            if (done) return;
            done = true;
            clearInterval(pingTimer);
            pingTimer = undefined;
            if (currentSocket === socket) currentSocket = undefined;
            failPendingAcks(
              takenOver || isKickClose(info.code, info.reason)
                ? new ChannelError("taken_by_other_computer")
                : new ChannelError("network_unreachable"),
            );
            resolveClosed(info);
          };

          socket.onMessage((raw) => {
            if (typeof raw !== "string") return;
            let json: unknown;
            try {
              json = JSON.parse(raw);
            } catch {
              return;
            }
            const parsed = FrameSchema.safeParse(json);
            if (!parsed.success) return;
            const frame = parsed.data;
            const reqId = frame.headers?.req_id;

            if (frame.cmd === "aibot_kick" || frame.cmd === "kick" || frame.cmd === "disconnect") {
              markTakenOver(socket);
              return;
            }

            if (frame.cmd === "ping" && reqId) {
              socket.sendText(
                JSON.stringify({ headers: { req_id: reqId }, errcode: 0, errmsg: "ok" }),
              );
              return;
            }

            if (reqId && pendingAcks.has(reqId) && !frame.cmd) {
              const pending = pendingAcks.get(reqId);
              if (pending) {
                clearTimeout(pending.timer);
                pendingAcks.delete(reqId);
                pending.resolve(frame);
              }
              return;
            }

            // Some servers echo `cmd` on ACK frames (e.g. `aibot_subscribe` or `pong`).
            if (
              reqId &&
              pendingAcks.has(reqId) &&
              (frame.errcode !== undefined || frame.cmd === "pong")
            ) {
              const pending = pendingAcks.get(reqId);
              if (pending) {
                clearTimeout(pending.timer);
                pendingAcks.delete(reqId);
                pending.resolve(frame);
              }
              return;
            }

            if (frame.cmd === "aibot_msg_callback" && reqId && frame.body) {
              try {
                handleMsgCallback(reqId, frame.body);
              } catch {
                // Malformed callback must not halt the socket.
              }
              return;
            }

            if (frame.cmd === "aibot_event_callback" && reqId && frame.body) {
              void handleEventCallback(socket, reqId, frame.body).catch(() => {
                // Event handler errors are isolated per callback.
              });
            }
          });

          socket.onError(() => {
            // Close event follows and settles `closed`.
          });
          socket.onClose((info) => finish(info));
        });

        try {
          const subReqId = `aibot_subscribe_${randomUUID()}`;
          const ack = await sendCommand(
            socket,
            "aibot_subscribe",
            subReqId,
            { bot_id: botId, secret },
            connectSignal,
          );
          if (ack.errcode !== undefined && ack.errcode !== 0) {
            throw mapWeComError(ack.errcode, ack.errmsg);
          }
        } catch (error) {
          socket.close(1000, "subscribe_failed");
          await closed;
          throw error;
        }

        startHeartbeat(socket);
        return { socket, closed };
      };

      const first = await connectAndSubscribe(signal);

      const loop = (async () => {
        let closeInfo = await first.closed;
        let backoff = 1000;
        let reported: string | undefined;

        while (!signal.aborted) {
          if (takenOver || isKickClose(closeInfo.code, closeInfo.reason)) {
            markTakenOver();
            return;
          }
          if (reported !== "network_unreachable") {
            handlers.status({ connected: false, failure: "network_unreachable" });
            reported = "network_unreachable";
          }
          await delay(backoff, undefined, { signal }).catch(() => {});
          if (signal.aborted || takenOver) return;
          try {
            const next = await connectAndSubscribe(signal);
            backoff = 1000;
            reported = "ok";
            handlers.status({ connected: true });
            closeInfo = await next.closed;
          } catch (error) {
            if (signal.aborted || takenOver) return;
            const code = error instanceof ChannelError ? error.failure : "network_unreachable";
            if (reported !== code) {
              handlers.status({ connected: false, failure: code });
              reported = code;
            }
            if (code === "credentials_invalid" || code === "taken_by_other_computer") {
              if (code === "taken_by_other_computer") takenOver = true;
              return;
            }
            backoff = Math.min(backoff * 2, 60_000);
          }
        }
      })();

      const proactiveSend = async (
        chatId: string,
        message: OutboundMessage,
        taskId: string,
        callSignal: AbortSignal,
      ): Promise<string> => {
        const chatType = chatTypes.get(chatId) ?? "single";
        const chatTypeNum = chatType === "group" ? 2 : 1;
        const asCard =
          Boolean(message.buttons?.length) ||
          message.card?.kind === "approval" ||
          message.card?.kind === "notice" ||
          message.card?.kind === "picker";

        const body: Record<string, unknown> = asCard
          ? {
              chatid: chatId,
              chat_type: chatTypeNum,
              msgtype: "template_card",
              template_card: buildWeComTemplateCard(message, taskId),
            }
          : {
              chatid: chatId,
              chat_type: chatTypeNum,
              msgtype: "markdown",
              markdown: { content: formatWeComStreamMarkdown(message) },
            };

        await sendChecked("aibot_send_msg", `send_${randomUUID()}`, body, callSignal);
        return taskId;
      };

      const uploadMedia = async (
        type: "image" | "file",
        name: string,
        data: Uint8Array,
        callSignal: AbortSignal,
      ): Promise<string> => {
        const totalChunks = Math.ceil(data.byteLength / UPLOAD_CHUNK_BYTES);
        const init = UploadInitAckSchema.safeParse(
          (
            await sendChecked(
              "aibot_upload_media_init",
              `upload_init_${randomUUID()}`,
              {
                type,
                filename: name,
                total_size: data.byteLength,
                total_chunks: totalChunks,
                md5: createHash("md5").update(data).digest("hex"),
              },
              callSignal,
            )
          ).body,
        );
        if (!init.success) throw new ChannelError("platform_unavailable");
        // Sequential on purpose: WeCom answers bursts of parallel chunks with system errors.
        for (let index = 0; index < totalChunks; index++) {
          const start = index * UPLOAD_CHUNK_BYTES;
          const chunk = data.subarray(start, Math.min(start + UPLOAD_CHUNK_BYTES, data.byteLength));
          await sendChecked(
            "aibot_upload_media_chunk",
            `upload_chunk_${randomUUID()}`,
            {
              upload_id: init.data.upload_id,
              chunk_index: index,
              base64_data: Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength).toString(
                "base64",
              ),
            },
            callSignal,
          );
        }
        const finish = UploadFinishAckSchema.safeParse(
          (
            await sendChecked(
              "aibot_upload_media_finish",
              `upload_finish_${randomUUID()}`,
              { upload_id: init.data.upload_id },
              callSignal,
            )
          ).body,
        );
        if (!finish.success) throw new ChannelError("platform_unavailable");
        return finish.data.media_id;
      };

      const result: ChannelConnection = {
        platform: "wecom",
        label: botId,
        maxText: MAX_TEXT,
        capabilities: WECOM_CAPABILITIES,
        async send(chatId, message, sendSignal) {
          const combinedSignal = AbortSignal.any([signal, sendSignal]);
          const taskId = `pibot_${randomUUID().slice(0, 16)}`;
          const isProactiveCard =
            message.card?.kind === "approval" || message.card?.kind === "notice";
          const req = !isProactiveCard ? freshRequest(chatId) : undefined;

          if (req) {
            const asCard = Boolean(message.buttons?.length) || message.card?.kind === "picker";
            const body: Record<string, unknown> = asCard
              ? {
                  msgtype: "template_card",
                  template_card: buildWeComTemplateCard(message, taskId),
                }
              : {
                  msgtype: "stream",
                  stream: {
                    id: taskId,
                    finish: true,
                    content: formatWeComStreamMarkdown(message),
                  },
                };
            try {
              await sendChecked("aibot_respond_msg", req.reqId, body, combinedSignal);
              activeRequests.delete(chatId);
              return taskId;
            } catch (error) {
              // Fall back to proactive send if the inbound req_id expired on WeCom's side.
              if (error instanceof ChannelError && error.failure === "taken_by_other_computer") {
                throw error;
              }
            }
          }
          return proactiveSend(chatId, message, taskId, combinedSignal);
        },
        maxFileBytes: MAX_FILE_BYTES,
        // Media messages carry no caption, so a Bot's name label cannot ride along with the file.
        async sendFile(chatId, file, fileSignal) {
          if (file.data.byteLength < MIN_UPLOAD_BYTES) throw new ChannelError("unsupported");
          const combinedSignal = AbortSignal.any([
            signal,
            fileSignal,
            AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
          ]);
          const { type, name } = wecomMedia(file);
          const mediaId = await uploadMedia(type, name, file.data, combinedSignal);
          const media = { msgtype: type, [type]: { media_id: mediaId } };
          const taskId = `pibot_${randomUUID().slice(0, 16)}`;
          const req = replyRequests.get(chatId);
          const chatType = req?.chatType ?? chatTypes.get(chatId) ?? "single";
          // Proactive push first: replying on a callback's req_id could collide with a newer
          // message's stream on that same id. The official SDK's sendMediaMessage uses this path.
          try {
            await sendChecked(
              "aibot_send_msg",
              `send_${randomUUID()}`,
              { chatid: chatId, chat_type: chatType === "group" ? 2 : 1, ...media },
              combinedSignal,
            );
            return taskId;
          } catch (error) {
            const fallback =
              req &&
              Date.now() - req.receivedAt <= REPLY_WINDOW_MS &&
              !combinedSignal.aborted &&
              !(error instanceof ChannelError && error.failure === "taken_by_other_computer");
            if (!fallback) throw error;
          }
          // The doc's aibot_send_msg field table names only markdown and template cards, while
          // aibot_respond_msg lists image and file explicitly; try that before giving up.
          await sendChecked("aibot_respond_msg", req.reqId, media, combinedSignal);
          return taskId;
        },
        async edit(chatId, messageId, message, editSignal) {
          const combinedSignal = AbortSignal.any([signal, editSignal]);
          const card = buildWeComTemplateCard({ ...message, buttons: [] }, messageId);
          const eventEntry = cardEventReqIds.get(messageId);
          if (eventEntry && Date.now() - eventEntry.at <= REQ_ID_TTL_MS) {
            cardEventReqIds.delete(messageId);
            await sendChecked(
              "aibot_respond_update_msg",
              eventEntry.reqId,
              { response_type: "update_template_card", template_card: card },
              combinedSignal,
            );
            return;
          }
          // Resolved on another device (desktop/phone/another IM): push a resolved status notice card.
          await proactiveSend(
            chatId,
            { ...message, buttons: [], card: { kind: "notice", status: "resolved" } },
            messageId,
            combinedSignal,
          );
        },
        async stream(chatId, streamId, message, streamSignal) {
          const combinedSignal = AbortSignal.any([signal, streamSignal]);
          const existing = activeStreams.get(streamId);
          const reqId = existing?.reqId ?? freshRequest(chatId)?.reqId;
          if (!reqId) return { supported: false };

          trackBounded(activeStreams, streamId, { reqId, chatId });
          await sendChecked(
            "aibot_respond_msg",
            reqId,
            {
              msgtype: "stream",
              stream: {
                id: streamId,
                finish: false,
                content: formatWeComStreamMarkdown(message),
              },
            },
            combinedSignal,
          );
          // Omit `messageId` so ReplyDelivery continues streaming and commits via `finishStream`.
          return { supported: true };
        },
        async finishStream(chatId, streamId, message, finishSignal) {
          const combinedSignal = AbortSignal.any([signal, finishSignal]);
          const existing = activeStreams.get(streamId);
          activeStreams.delete(streamId);
          const reqId = existing?.reqId ?? freshRequest(chatId)?.reqId;
          if (reqId) {
            activeRequests.delete(chatId);
            await sendChecked(
              "aibot_respond_msg",
              reqId,
              {
                msgtype: "stream",
                stream: {
                  id: streamId,
                  finish: true,
                  content: formatWeComStreamMarkdown(message),
                },
              },
              combinedSignal,
            );
            return streamId;
          }
          return proactiveSend(chatId, message, streamId, combinedSignal);
        },
        async close() {
          connection.abort();
          clearInterval(pingTimer);
          pingTimer = undefined;
          failPendingAcks(new ChannelError("internal"));
          currentSocket?.close(1000, "closed");
          await loop;
        },
      };

      return result;
    },
  };
}
