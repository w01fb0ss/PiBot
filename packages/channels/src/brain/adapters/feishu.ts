import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { channelsEn, channelsZh } from "@pibot/channels-contract/i18n";
import { z } from "zod";
import { filenameFromContentDisposition, readBoundedBytes } from "./download-bytes.ts";
import { buildFeishuCard } from "./feishu-cards.ts";
import {
  decodeFeishuFrame,
  encodeFeishuFrame,
  FEISHU_FRAME_CONTROL,
  FEISHU_FRAME_DATA,
  type FeishuFrame,
  FrameChunkAssembler,
  frameHeader,
} from "./feishu-proto.ts";
import { personNameResolver } from "./person-names.ts";
import {
  type ChannelAdapter,
  type ChannelAdapterCapabilities,
  type ChannelConnection,
  ChannelError,
  type InboundAttachment,
  InboundAttachmentError,
  type InboundMessage,
  type OutboundFile,
} from "./types.ts";
import { type ChannelSocket, openWebSocket } from "./ws.ts";

const FEISHU_API = "https://open.feishu.cn";
const LARK_API = "https://open.larksuite.com";
const REQUEST_TIMEOUT_MS = 20_000;
const DEFAULT_PING_INTERVAL_MS = 120_000;
const CARD_ACK_WAIT_MS = 2_000;
const MAX_TEXT = 4000;
/** Uploads carry up to 30 MB, so they get far longer than a JSON call. */
const UPLOAD_TIMEOUT_MS = 120_000;
/** im/v1/files rejects anything above 30 MB; im/v1/images above 10 MB. */
const MAX_UPLOAD_BYTES = 30 * 1024 * 1024;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
/** Formats im/v1/images accepts; anything else (SVG, AVIF…) is sent as a file instead. */
const IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/bmp",
  "image/x-icon",
  "image/vnd.microsoft.icon",
  "image/tiff",
  "image/heic",
]);
const MAX_TRACKED_IDS = 1000;

export const FEISHU_CAPABILITIES: ChannelAdapterCapabilities = {
  streaming: "card",
  topics: true,
  buttons: true,
  identityPerMessage: "card_header",
  suggestions: "card_menu",
  groups: true,
};

export interface FeishuAdapterConfig {
  /** Overrides the Feishu/Lark OpenAPI origin for local fake-server tests. */
  apiBaseUrl?: string;
  /** Minimum heartbeat interval clamp in ms (default 5000; lower only in local tests). */
  minPingIntervalMs?: number;
}

const TokenResponseSchema = z.object({
  code: z.number(),
  msg: z.string().optional(),
  tenant_access_token: z.string().optional(),
  expire: z.number().optional(),
});

const BotInfoResponseSchema = z.object({
  code: z.number(),
  msg: z.string().optional(),
  bot: z
    .object({
      app_name: z.string().optional(),
      open_id: z.string().optional(),
    })
    .optional(),
});

const UserInfoResponseSchema = z.object({
  data: z
    .object({
      user: z.object({ name: z.string().optional(), open_id: z.string().optional() }).optional(),
    })
    .optional(),
});

const WsEndpointResponseSchema = z.object({
  code: z.number(),
  msg: z.string().optional(),
  data: z
    .object({
      URL: z.string().min(1),
      ClientConfig: z
        .object({
          ReconnectCount: z.number().optional(),
          ReconnectInterval: z.number().optional(),
          ReconnectNonce: z.number().optional(),
          PingInterval: z.number().optional(),
        })
        .optional(),
    })
    .optional(),
});

const SendResponseSchema = z.object({
  code: z.number(),
  msg: z.string().optional(),
  data: z.object({ message_id: z.string().optional() }).optional(),
});

const ImageUploadResponseSchema = z.object({
  data: z.object({ image_key: z.string().min(1) }),
});

const FileUploadResponseSchema = z.object({
  data: z.object({ file_key: z.string().min(1) }),
});

const OpenIdSetSchema = z.object({
  open_id: z.string().optional(),
  union_id: z.string().optional(),
  user_id: z.string().optional(),
});

const EventEnvelopeSchema = z.object({
  schema: z.string().optional(),
  header: z
    .object({
      event_id: z.string().optional(),
      event_type: z.string(),
    })
    .optional(),
  event: z.record(z.string(), z.unknown()).optional(),
});

const MessageReceiveEventSchema = z.object({
  sender: z.object({
    sender_id: OpenIdSetSchema.optional(),
    sender_type: z.string().optional(),
    tenant_key: z.string().optional(),
  }),
  message: z.object({
    message_id: z.string(),
    root_id: z.string().optional(),
    parent_id: z.string().optional(),
    thread_id: z.string().optional(),
    chat_id: z.string(),
    chat_type: z.string(),
    message_type: z.string(),
    content: z.string(),
    mentions: z
      .array(
        z.object({
          key: z.string(),
          id: OpenIdSetSchema.optional(),
          name: z.string(),
        }),
      )
      .optional(),
  }),
});

const CardActionEventSchema = z.object({
  operator: z
    .object({
      open_id: z.string().optional(),
      union_id: z.string().optional(),
      user_id: z.string().optional(),
    })
    .optional(),
  action: z
    .object({
      value: z.record(z.string(), z.unknown()).optional(),
      tag: z.string().optional(),
      option: z.string().optional(),
      input_value: z.string().optional(),
      form_value: z.record(z.string(), z.unknown()).optional(),
    })
    .optional(),
  context: z
    .object({
      open_message_id: z.string().optional(),
      open_chat_id: z.string().optional(),
    })
    .optional(),
});

const BotMenuEventSchema = z.object({
  operator: z
    .object({
      operator_name: z.string().optional(),
      operator_id: OpenIdSetSchema.optional(),
    })
    .optional(),
  event_key: z.string().optional(),
});

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const CREDENTIAL_ERROR_CODES = new Set([
  10003, 10014, 99991663, 99991664, 99991668, 1000040343, 1000040345, 1000040350,
]);
const PERMISSION_ERROR_CODES = new Set([
  99991671, 99991672, 99991679, 230001, 230027, 234007, 1000040351,
]);
const ATTACHMENT_PERMISSION_CODES = new Set([...PERMISSION_ERROR_CODES, 99991668]);
const UNPUBLISHED_ERROR_CODES = new Set([10004, 10015, 99991401, 1000040344, 1000040346]);
const RATE_LIMIT_CODES = new Set([99991400, 99991429]);
const TOKEN_EXPIRED_CODES = new Set([99991663, 99991664]);

interface FeishuAttachmentDescriptor {
  hintKind: "image" | "file";
  resourceType: "image" | "file";
  fileKey: string;
  name?: string;
}

const FeishuErrorCodeSchema = z
  .object({
    code: z.number(),
    msg: z.string().optional(),
  })
  .passthrough();

function mapFeishuFailure(httpStatus: number, code?: number, retryAfter?: number): ChannelError {
  if (code !== undefined) {
    if (CREDENTIAL_ERROR_CODES.has(code)) return new ChannelError("credentials_invalid");
    if (PERMISSION_ERROR_CODES.has(code)) return new ChannelError("permission_missing");
    if (UNPUBLISHED_ERROR_CODES.has(code)) return new ChannelError("app_not_published");
    if (RATE_LIMIT_CODES.has(code)) return new ChannelError("rate_limited", retryAfter);
  }
  if (httpStatus === 401) return new ChannelError("credentials_invalid");
  if (httpStatus === 403) return new ChannelError("permission_missing");
  if (httpStatus === 429) return new ChannelError("rate_limited", retryAfter);
  if (httpStatus >= 500) return new ChannelError("platform_unavailable");
  return new ChannelError("internal");
}

function parseRetryAfter(response: Response): number | undefined {
  const raw = response.headers.get("retry-after");
  if (!raw) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function trackBoundedSet(set: Set<string>, id: string): void {
  set.add(id);
  if (set.size > MAX_TRACKED_IDS) {
    const oldest = set.values().next().value;
    if (oldest !== undefined) set.delete(oldest);
  }
}

function trackBoundedMap<V>(map: Map<string, V>, key: string, value: V): void {
  map.set(key, value);
  if (map.size > MAX_TRACKED_IDS) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

function unwrapPostBody(obj: Record<string, unknown>): { title?: unknown; content?: unknown } {
  const candidate = obj.zh_cn ?? obj.en_us;
  if (candidate && typeof candidate === "object") {
    return candidate as { title?: unknown; content?: unknown };
  }
  if (Array.isArray(obj.content) || typeof obj.title === "string") {
    return obj as { title?: unknown; content?: unknown };
  }
  for (const value of Object.values(obj)) {
    if (
      value &&
      typeof value === "object" &&
      Array.isArray((value as { content?: unknown }).content)
    ) {
      return value as { title?: unknown; content?: unknown };
    }
  }
  return obj as { title?: unknown; content?: unknown };
}

/** Extracts plain text from Feishu `text` and `post` message JSON payloads. */
function extractMessageText(messageType: string, rawContent: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawContent);
  } catch {
    return "";
  }
  if (!parsed || typeof parsed !== "object") return "";
  if (messageType === "text") {
    const text = (parsed as { text?: unknown }).text;
    return typeof text === "string" ? text : "";
  }
  if (messageType === "post") {
    const body = unwrapPostBody(parsed as Record<string, unknown>);
    const lines: string[] = [];
    if (typeof body.title === "string" && body.title.trim()) lines.push(body.title.trim());
    if (Array.isArray(body.content)) {
      for (const paragraph of body.content) {
        if (!Array.isArray(paragraph)) continue;
        const segments: string[] = [];
        for (const node of paragraph) {
          if (!node || typeof node !== "object") continue;
          const tag = (node as { tag?: unknown }).tag;
          if (tag === "text" && typeof (node as { text?: unknown }).text === "string") {
            segments.push((node as { text: string }).text);
          } else if (tag === "at") {
            const name = (node as { user_name?: unknown }).user_name;
            if (typeof name === "string" && name) segments.push(`@${name}`);
          } else if (tag === "a" && typeof (node as { text?: unknown }).text === "string") {
            segments.push((node as { text: string }).text);
          }
        }
        const line = segments.join("").trim();
        if (line) lines.push(line);
      }
    }
    return lines.join("\n");
  }
  return "";
}

/** Extracts lazy inbound image and file descriptors from Feishu message JSON payloads. */
function extractMessageAttachments(
  messageType: string,
  rawContent: string,
): FeishuAttachmentDescriptor[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawContent);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== "object") return [];
  const obj = parsed as Record<string, unknown>;

  if (messageType === "image") {
    const imageKey = obj.image_key;
    if (typeof imageKey === "string" && imageKey) {
      return [{ hintKind: "image", resourceType: "image", fileKey: imageKey }];
    }
    return [];
  }

  if (messageType === "file" || messageType === "audio" || messageType === "media") {
    const fileKey = obj.file_key;
    if (typeof fileKey === "string" && fileKey) {
      const rawName = typeof obj.file_name === "string" ? obj.file_name.trim() : "";
      return [
        {
          hintKind: "file",
          resourceType: "file",
          fileKey,
          ...(rawName ? { name: rawName } : {}),
        },
      ];
    }
    return [];
  }

  if (messageType === "post") {
    const body = unwrapPostBody(obj);
    const out: FeishuAttachmentDescriptor[] = [];
    if (Array.isArray(body.content)) {
      for (const paragraph of body.content) {
        if (!Array.isArray(paragraph)) continue;
        for (const node of paragraph) {
          if (!node || typeof node !== "object") continue;
          const record = node as { tag?: unknown; image_key?: unknown };
          if (record.tag === "img" && typeof record.image_key === "string" && record.image_key) {
            out.push({ hintKind: "image", resourceType: "image", fileKey: record.image_key });
          }
        }
      }
    }
    return out;
  }

  return [];
}

function receiveIdTypeFor(chatId: string): "open_id" | "chat_id" {
  return chatId.startsWith("ou_") ? "open_id" : "chat_id";
}

function buildAckFrame(
  request: FeishuFrame,
  startedAt: number,
  body: Record<string, unknown>,
): Uint8Array {
  const headers = [
    ...request.headers.filter((h) => h.key !== "biz_rt"),
    { key: "biz_rt", value: String(Math.max(0, Date.now() - startedAt)) },
  ];
  return encodeFeishuFrame({
    seqId: request.seqId,
    logId: request.logId,
    service: request.service,
    method: FEISHU_FRAME_DATA,
    headers,
    ...(request.payloadEncoding ? { payloadEncoding: request.payloadEncoding } : {}),
    ...(request.payloadType ? { payloadType: request.payloadType } : {}),
    ...(request.logIdNew ? { logIdNew: request.logIdNew } : {}),
    payload: encoder.encode(JSON.stringify(body)),
  });
}

export function feishuAdapter(config: FeishuAdapterConfig = {}): ChannelAdapter {
  const minPingMs = config.minPingIntervalMs ?? 5_000;
  return {
    platform: "feishu",
    capabilities: FEISHU_CAPABILITIES,
    async connect(credentials, handlers, options) {
      if (credentials.platform !== "feishu") throw new ChannelError("internal");
      const { appId, appSecret, lark } = credentials;
      const apiBase = (
        options.apiBaseUrl ??
        config.apiBaseUrl ??
        (lark ? LARK_API : FEISHU_API)
      ).replace(/\/+$/, "");

      let cachedToken: { value: string; expiresAt: number } | undefined;
      let tokenInFlight: Promise<string> | undefined;

      const fetchJson = async (
        path: string,
        init: {
          method: "GET" | "POST" | "PATCH";
          headers?: Record<string, string>;
          body?: unknown;
        },
        signal: AbortSignal,
        timeoutMs = REQUEST_TIMEOUT_MS,
      ): Promise<{ status: number; retryAfter?: number; json: unknown }> => {
        // Uploads are multipart; fetch sets that content type with its boundary.
        const multipart = init.body instanceof FormData;
        let response: Response;
        try {
          response = await options.fetch(`${apiBase}${path}`, {
            method: init.method,
            headers: {
              ...(init.body !== undefined && !multipart
                ? { "content-type": "application/json; charset=utf-8" }
                : {}),
              ...(init.headers ?? {}),
            },
            ...(init.body instanceof FormData
              ? { body: init.body }
              : init.body !== undefined
                ? { body: JSON.stringify(init.body) }
                : {}),
            signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
          });
        } catch (error) {
          if (signal.aborted) throw error;
          throw new ChannelError("network_unreachable");
        }
        const json = await response.json().catch(() => null);
        const retryAfter = parseRetryAfter(response);
        return {
          status: response.status,
          ...(retryAfter !== undefined ? { retryAfter } : {}),
          json,
        };
      };

      const getTenantToken = async (signal: AbortSignal, forceRefresh = false): Promise<string> => {
        if (!forceRefresh && cachedToken && Date.now() < cachedToken.expiresAt) {
          return cachedToken.value;
        }
        if (!forceRefresh && tokenInFlight) return tokenInFlight;
        const request = (async () => {
          const res = await fetchJson(
            "/open-apis/auth/v3/tenant_access_token/internal",
            { method: "POST", body: { app_id: appId, app_secret: appSecret } },
            signal,
          );
          const parsed = TokenResponseSchema.safeParse(res.json);
          if (!parsed.success) throw mapFeishuFailure(res.status, undefined, res.retryAfter);
          if (parsed.data.code !== 0 || !parsed.data.tenant_access_token) {
            throw mapFeishuFailure(res.status, parsed.data.code, res.retryAfter);
          }
          const expireSeconds = Math.max(60, (parsed.data.expire ?? 7200) - 300);
          cachedToken = {
            value: parsed.data.tenant_access_token,
            expiresAt: Date.now() + expireSeconds * 1000,
          };
          return cachedToken.value;
        })();
        tokenInFlight = request;
        try {
          return await request;
        } finally {
          if (tokenInFlight === request) tokenInFlight = undefined;
        }
      };

      const callApi = async (
        method: "GET" | "POST" | "PATCH",
        path: string,
        body: Record<string, unknown> | FormData | undefined,
        signal: AbortSignal,
        retried = false,
        timeoutMs = REQUEST_TIMEOUT_MS,
        tokenSignal = signal,
      ): Promise<unknown> => {
        const token = await getTenantToken(tokenSignal, retried);
        signal.throwIfAborted();
        const res = await fetchJson(
          path,
          {
            method,
            headers: { authorization: `Bearer ${token}` },
            ...(body !== undefined ? { body } : {}),
          },
          signal,
          timeoutMs,
        );
        const envelope = z
          .object({ code: z.number(), msg: z.string().optional() })
          .passthrough()
          .safeParse(res.json);
        if (!envelope.success) throw mapFeishuFailure(res.status, undefined, res.retryAfter);
        if (envelope.data.code !== 0) {
          if (!retried && TOKEN_EXPIRED_CODES.has(envelope.data.code)) {
            cachedToken = undefined;
            return callApi(method, path, body, signal, true, timeoutMs, tokenSignal);
          }
          throw mapFeishuFailure(res.status, envelope.data.code, res.retryAfter);
        }
        return res.json;
      };

      const fetchWsEndpoint = async (signal: AbortSignal) => {
        const res = await fetchJson(
          "/callback/ws/endpoint",
          {
            method: "POST",
            headers: { locale: "zh" },
            body: { AppID: appId, AppSecret: appSecret },
          },
          signal,
        );
        const parsed = WsEndpointResponseSchema.safeParse(res.json);
        if (!parsed.success) throw mapFeishuFailure(res.status, undefined, res.retryAfter);
        if (parsed.data.code !== 0 || !parsed.data.data?.URL) {
          throw mapFeishuFailure(res.status, parsed.data.code, res.retryAfter);
        }
        return parsed.data.data;
      };

      // Validate credentials immediately and discover bot identity + WS endpoint.
      await getTenantToken(options.signal);
      let botLabel: string = appId;
      let botOpenId: string | undefined;
      try {
        const info = BotInfoResponseSchema.safeParse(
          await callApi("GET", "/open-apis/bot/v3/info", undefined, options.signal),
        );
        if (info.success && info.data.bot) {
          if (info.data.bot.app_name) botLabel = info.data.bot.app_name;
          if (info.data.bot.open_id) botOpenId = info.data.bot.open_id;
        }
      } catch (error) {
        // Propagate real credential/permission errors; tolerate missing bot/v3/info on minimal servers.
        if (
          error instanceof ChannelError &&
          (error.failure === "credentials_invalid" ||
            error.failure === "permission_missing" ||
            error.failure === "app_not_published")
        ) {
          throw error;
        }
      }

      const initialEndpoint = await fetchWsEndpoint(options.signal);
      const connection = new AbortController();
      const signal = AbortSignal.any([options.signal, connection.signal]);
      const resolvePersonName = personNameResolver(signal, async (id, lookupSignal) => {
        // A legacy sender can have only a union/user id. Do not query it as an open_id.
        if (!id.startsWith("ou_")) return undefined;
        const parsed = UserInfoResponseSchema.safeParse(
          await callApi(
            "GET",
            `/open-apis/contact/v3/users/${encodeURIComponent(id)}?user_id_type=open_id`,
            undefined,
            lookupSignal,
            false,
            REQUEST_TIMEOUT_MS,
            // A short optional name read must not cancel a tenant token refresh shared by sends.
            signal,
          ),
        );
        const user = parsed.success ? parsed.data.data?.user : undefined;
        return user && (!user.open_id || user.open_id === id) ? user.name : undefined;
      });

      const sentMessageIds = new Set<string>();
      const seenEventIds = new Set<string>();
      const incoming = new Map<string, Promise<void>>();
      const createdTopics = new Set<string>();
      const threadRoots = new Map<string, string>();
      const chatKinds = new Map<string, "dm" | "group">();
      const streamMessages = new Map<string, string>();
      const chunks = new FrameChunkAssembler();
      let patchSupported = true;
      let currentSocket: ChannelSocket | undefined;
      let pingTimer: ReturnType<typeof setInterval> | undefined;
      let pingSeq = 1n;

      /** Topics, quoted replies and plain sends share one route so files land beside the text. */
      const sendRaw = async (
        chatId: string,
        msgType: "interactive" | "image" | "file",
        payload: Record<string, unknown>,
        route: { replyTo?: string; topic?: string },
        sendSignal: AbortSignal,
      ): Promise<string> => {
        const content = JSON.stringify(payload);
        let raw: unknown;
        if (route.topic) {
          const targetMessageId = threadRoots.get(route.topic) ?? route.topic;
          raw = await callApi(
            "POST",
            `/open-apis/im/v1/messages/${encodeURIComponent(targetMessageId)}/reply`,
            { msg_type: msgType, content, reply_in_thread: true },
            sendSignal,
          );
        } else if (route.replyTo) {
          raw = await callApi(
            "POST",
            `/open-apis/im/v1/messages/${encodeURIComponent(route.replyTo)}/reply`,
            { msg_type: msgType, content, reply_in_thread: false },
            sendSignal,
          );
        } else {
          const idType = receiveIdTypeFor(chatId);
          raw = await callApi(
            "POST",
            `/open-apis/im/v1/messages?receive_id_type=${idType}`,
            { receive_id: chatId, msg_type: msgType, content },
            sendSignal,
          );
        }
        const parsed = SendResponseSchema.safeParse(raw);
        const messageId = parsed.success ? parsed.data.data?.message_id : undefined;
        if (!messageId) throw new ChannelError("internal");
        trackBoundedSet(sentMessageIds, messageId);
        return messageId;
      };

      const whoLabel = () =>
        (handlers.language?.() === "en" ? channelsEn : channelsZh)["channels.im.switch.menu"];

      const sendCardRaw = (
        chatId: string,
        card: Record<string, unknown>,
        route: { replyTo?: string; topic?: string },
        sendSignal: AbortSignal,
      ): Promise<string> => sendRaw(chatId, "interactive", card, route, sendSignal);

      const uploadImage = async (file: OutboundFile, uploadSignal: AbortSignal) => {
        const form = new FormData();
        form.set("image_type", "message");
        form.set("image", new Blob([file.data], { type: file.mimeType }), file.name);
        const raw = await callApi(
          "POST",
          "/open-apis/im/v1/images",
          form,
          uploadSignal,
          false,
          UPLOAD_TIMEOUT_MS,
        );
        const parsed = ImageUploadResponseSchema.safeParse(raw);
        if (!parsed.success) throw new ChannelError("internal");
        return parsed.data.data.image_key;
      };

      const uploadFile = async (file: OutboundFile, uploadSignal: AbortSignal) => {
        const form = new FormData();
        // `stream` is Feishu's catch-all type; the typed values (pdf, doc, opus, mp4…) only add
        // format checks the reply's arbitrary attachments could fail.
        form.set("file_type", "stream");
        form.set("file_name", file.name);
        form.set("file", new Blob([file.data], { type: file.mimeType }), file.name);
        const raw = await callApi(
          "POST",
          "/open-apis/im/v1/files",
          form,
          uploadSignal,
          false,
          UPLOAD_TIMEOUT_MS,
        );
        const parsed = FileUploadResponseSchema.safeParse(raw);
        if (!parsed.success) throw new ChannelError("internal");
        return parsed.data.data.file_key;
      };

      const patchCardRaw = async (
        messageId: string,
        card: Record<string, unknown>,
        patchSignal: AbortSignal,
      ): Promise<void> => {
        await callApi(
          "PATCH",
          `/open-apis/im/v1/messages/${encodeURIComponent(messageId)}`,
          { content: JSON.stringify(card) },
          patchSignal,
        );
      };

      const downloadResource = async (
        messageId: string,
        descriptor: FeishuAttachmentDescriptor,
        downloadSignal: AbortSignal,
        maxBytes: number,
        retried = false,
      ): Promise<{ bytes: Uint8Array; filename?: string }> => {
        const reqSignal = AbortSignal.any([
          signal,
          downloadSignal,
          AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
        ]);
        let token: string;
        try {
          token = await getTenantToken(reqSignal, retried);
        } catch (error) {
          if (downloadSignal.aborted) throw error;
          if (error instanceof ChannelError && error.failure === "permission_missing") {
            throw new InboundAttachmentError("permission_missing");
          }
          throw new InboundAttachmentError("download_failed");
        }

        const url = `${apiBase}/open-apis/im/v1/messages/${encodeURIComponent(messageId)}/resources/${encodeURIComponent(descriptor.fileKey)}?type=${descriptor.resourceType}`;
        let response: Response;
        try {
          response = await options.fetch(url, {
            method: "GET",
            headers: { authorization: `Bearer ${token}` },
            signal: reqSignal,
          });
        } catch (error) {
          if (downloadSignal.aborted) throw error;
          throw new InboundAttachmentError("download_failed");
        }

        if (!response.ok) {
          const json = await response.json().catch(() => null);
          const parsedErr = FeishuErrorCodeSchema.safeParse(json);
          const code = parsedErr.success ? parsedErr.data.code : undefined;
          if (
            !retried &&
            (response.status === 401 || (code !== undefined && TOKEN_EXPIRED_CODES.has(code)))
          ) {
            cachedToken = undefined;
            return downloadResource(messageId, descriptor, downloadSignal, maxBytes, true);
          }
          if (
            response.status === 403 ||
            (code !== undefined && ATTACHMENT_PERMISSION_CODES.has(code))
          ) {
            throw new InboundAttachmentError("permission_missing");
          }
          throw new InboundAttachmentError("download_failed");
        }

        let bytes: Uint8Array;
        try {
          bytes = await readBoundedBytes(response, maxBytes, reqSignal);
        } catch (error) {
          if (error instanceof InboundAttachmentError) throw error;
          if (downloadSignal.aborted) throw error;
          throw new InboundAttachmentError("download_failed");
        }

        const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
        const contentDisposition = response.headers.get("content-disposition");
        // Feishu can surface API errors as HTTP 200 JSON without Content-Disposition.
        if (contentType.includes("application/json") && !contentDisposition) {
          let maybeJson: unknown;
          try {
            maybeJson = JSON.parse(decoder.decode(bytes));
          } catch {
            maybeJson = null;
          }
          const parsedErr = FeishuErrorCodeSchema.safeParse(maybeJson);
          if (parsedErr.success && parsedErr.data.code !== 0) {
            const { code } = parsedErr.data;
            const looksLikeFeishuEnvelope =
              typeof parsedErr.data.msg === "string" ||
              TOKEN_EXPIRED_CODES.has(code) ||
              ATTACHMENT_PERMISSION_CODES.has(code);
            if (looksLikeFeishuEnvelope) {
              if (!retried && TOKEN_EXPIRED_CODES.has(code)) {
                cachedToken = undefined;
                return downloadResource(messageId, descriptor, downloadSignal, maxBytes, true);
              }
              if (ATTACHMENT_PERMISSION_CODES.has(code)) {
                throw new InboundAttachmentError("permission_missing");
              }
              throw new InboundAttachmentError("download_failed");
            }
          }
        }

        const filename = descriptor.name ?? filenameFromContentDisposition(contentDisposition);
        return { bytes, ...(filename ? { filename } : {}) };
      };

      const handleMessageReceive = async (event: Record<string, unknown>) => {
        const parsed = MessageReceiveEventSchema.safeParse(event);
        if (!parsed.success) return;
        const { sender, message } = parsed.data;
        const senderId =
          sender.sender_id?.open_id ?? sender.sender_id?.user_id ?? sender.sender_id?.union_id;
        if (!senderId) return;
        const isBot =
          sender.sender_type === "app" || (botOpenId !== undefined && senderId === botOpenId);
        if (isBot) return;

        const rawText = extractMessageText(message.message_type, message.content);
        const descriptors = extractMessageAttachments(message.message_type, message.content);
        if (!rawText.trim() && descriptors.length === 0) return;

        const dm = message.chat_type === "p2p";
        const chatKind = dm ? "dm" : "group";
        trackBoundedMap(chatKinds, message.chat_id, chatKind);

        let text = rawText;
        let addressed = dm;
        const mentionNames: string[] = [];

        for (const mention of message.mentions ?? []) {
          const isMe =
            (botOpenId !== undefined && mention.id?.open_id === botOpenId) ||
            (botOpenId === undefined &&
              mention.name.trim().toLowerCase() === botLabel.trim().toLowerCase());
          if (isMe) {
            addressed = true;
            text = text.replaceAll(mention.key, "");
          } else {
            text = text.replaceAll(mention.key, `@${mention.name}`);
            mentionNames.push(mention.name);
          }
        }
        text = text.replace(/\s{2,}/g, " ").trim();

        if (message.parent_id && sentMessageIds.has(message.parent_id)) {
          addressed = true;
        }

        let topic = "";
        if (message.thread_id) {
          topic = message.thread_id;
          trackBoundedMap(threadRoots, message.thread_id, message.root_id ?? message.message_id);
        } else if (message.root_id && createdTopics.has(message.root_id)) {
          topic = message.root_id;
        }

        const attachments: InboundAttachment[] = descriptors.map((descriptor) => ({
          hintKind: descriptor.hintKind,
          ...(descriptor.name ? { name: descriptor.name } : {}),
          download: (downloadSignal, maxBytes) =>
            downloadResource(message.message_id, descriptor, downloadSignal, maxBytes),
        }));

        // Directory requests can finish out of order. Hand messages to the service in arrival
        // order within each chat, even when a later sender already has a cached name.
        const lookup = resolvePersonName(senderId, signal);
        const next = (incoming.get(message.chat_id) ?? Promise.resolve())
          .catch(() => {
            // A failed older message must not block later messages in this chat.
          })
          .then(async () => {
            const senderName = (await lookup) ?? senderId;
            if (signal.aborted) return;
            const inbound: InboundMessage = {
              chatId: message.chat_id,
              chatKind,
              chatTitle: dm ? senderName : message.chat_id,
              messageId: message.message_id,
              topic,
              sender: { id: senderId, name: senderName, isBot: false },
              text,
              addressed,
              ...(message.parent_id ? { replyTo: message.parent_id } : {}),
              ...(mentionNames.length ? { mentionNames } : {}),
              ...(attachments.length ? { attachments } : {}),
            };
            await handlers.message(inbound);
          });
        incoming.set(message.chat_id, next);
        try {
          await next;
        } finally {
          if (incoming.get(message.chat_id) === next) incoming.delete(message.chat_id);
        }
      };

      const handleBotMenu = async (event: Record<string, unknown>, eventId?: string) => {
        const parsed = BotMenuEventSchema.safeParse(event);
        if (!parsed.success) return;
        const operatorId =
          parsed.data.operator?.operator_id?.open_id ??
          parsed.data.operator?.operator_id?.user_id ??
          parsed.data.operator?.operator_id?.union_id;
        if (!operatorId) return;
        const operatorName =
          (await resolvePersonName(operatorId, signal)) ??
          (parsed.data.operator?.operator_name?.trim() || operatorId);
        if (signal.aborted) return;
        // The menu event doesn't include its chat ID. Reuse the paired DM, including after restart,
        // rather than recording the switch under an open_id separate from the incoming chat_id.
        const chatId = handlers.privateChatId?.(operatorId) ?? operatorId;
        const name =
          parsed.data.event_key === "pibot_pi"
            ? "pi"
            : parsed.data.event_key === "pibot_help"
              ? "help"
              : "switch";
        await handlers.message({
          chatId,
          chatKind: "dm",
          chatTitle: operatorName,
          messageId: `menu:${eventId ?? randomUUID()}`,
          topic: "",
          sender: { id: operatorId, name: operatorName, isBot: false },
          text: `/${name}`,
          command: { name, args: "" },
          addressed: true,
        });
      };

      const handleCardAction = async (
        event: Record<string, unknown>,
        eventId?: string,
      ): Promise<Record<string, unknown> | undefined> => {
        const parsed = CardActionEventSchema.safeParse(event);
        if (!parsed.success) return undefined;
        const operatorId =
          parsed.data.operator?.open_id ??
          parsed.data.operator?.user_id ??
          parsed.data.operator?.union_id;
        const chatId = parsed.data.context?.open_chat_id;
        const messageId = parsed.data.context?.open_message_id ?? "";
        const value = parsed.data.action?.value ?? {};
        if (!operatorId || !chatId) return undefined;

        const chatKind =
          chatKinds.get(chatId) ??
          (handlers.privateChatId && handlers.privateChatId(operatorId) !== chatId
            ? "group"
            : "dm");

        const whoAction = typeof value.pibot_who === "string" ? value.pibot_who : undefined;
        if (whoAction && ["open", "search", "pick"].includes(whoAction)) {
          // Old cards remain clickable. All switching goes through normal message admission,
          // not an adapter-local selection that only changes the card text.
          let args = "";
          if (whoAction === "search") {
            args =
              typeof parsed.data.action?.input_value === "string"
                ? parsed.data.action.input_value
                : typeof parsed.data.action?.form_value?.who_query === "string"
                  ? parsed.data.action.form_value.who_query
                  : "";
          } else if (whoAction === "pick") {
            args = typeof value.target_name === "string" ? value.target_name : "";
          }
          const name = (await resolvePersonName(operatorId, signal)) ?? operatorId;
          if (signal.aborted) return undefined;
          void Promise.resolve(
            handlers.message({
              chatId,
              chatKind,
              chatTitle: chatKind === "dm" ? name : chatId,
              messageId: `action:${eventId ?? randomUUID()}`,
              ...(messageId ? { rawMeta: { actionMessageId: messageId } } : {}),
              topic: "",
              sender: { id: operatorId, name, isBot: false },
              text: `/switch ${args}`.trim(),
              command: { name: "switch", args },
              addressed: true,
            }),
          ).catch(() => {
            // Legacy picker actions are ACKed before the new card is delivered.
          });
          return undefined;
        }

        const actionData = typeof value.pibot_action === "string" ? value.pibot_action : undefined;
        if (!actionData) return undefined;
        const name = (await resolvePersonName(operatorId, signal)) ?? operatorId;
        if (signal.aborted) return undefined;

        let ackResolve: ((text?: string) => void) | undefined;
        const acked = new Promise<string | undefined>((resolve) => {
          ackResolve = resolve;
        });
        handlers.action({
          chatId,
          chatKind,
          messageId,
          ...(eventId ? { eventId } : {}),
          sender: { id: operatorId, name },
          data: actionData,
          ack: async (text) => {
            ackResolve?.(text);
          },
        });
        const toastText = await Promise.race([
          acked,
          delay(CARD_ACK_WAIT_MS, undefined, { signal }).catch(() => undefined),
        ]);
        if (toastText) return { toast: { type: "info", content: toastText } };
        return undefined;
      };

      const handleDataFrame = async (socket: ChannelSocket, frame: FeishuFrame) => {
        const startedAt = Date.now();
        const type = frameHeader(frame, "type");
        const messageId = frameHeader(frame, "message_id") ?? String(frame.seqId);
        const sum = Number(frameHeader(frame, "sum") ?? "1");
        const seq = Number(frameHeader(frame, "seq") ?? "0");
        const rawPayload = frame.payload ?? new Uint8Array(0);
        const combined = chunks.combine(messageId, sum, seq, rawPayload);
        if (!combined) return;

        let envelopeJson: unknown;
        try {
          envelopeJson = JSON.parse(decoder.decode(combined));
        } catch {
          socket.sendBinary(buildAckFrame(frame, startedAt, { code: 200 }));
          return;
        }
        const parsed = EventEnvelopeSchema.safeParse(envelopeJson);
        if (!parsed.success || !parsed.data.header) {
          socket.sendBinary(buildAckFrame(frame, startedAt, { code: 200 }));
          return;
        }

        const eventId = parsed.data.header.event_id;
        if (eventId) {
          if (seenEventIds.has(eventId)) {
            socket.sendBinary(buildAckFrame(frame, startedAt, { code: 200 }));
            return;
          }
          trackBoundedSet(seenEventIds, eventId);
        }

        const eventType = parsed.data.header.event_type;
        const eventBody = parsed.data.event ?? {};

        if (type === "card" || eventType === "card.action.trigger") {
          let cardResponse: Record<string, unknown> | undefined;
          try {
            cardResponse = await handleCardAction(eventBody, eventId);
          } catch {
            // Card callback errors still ACK cleanly so Feishu does not show a transport error.
          }
          const ackBody: Record<string, unknown> = cardResponse
            ? { code: 200, data: Buffer.from(JSON.stringify(cardResponse)).toString("base64") }
            : { code: 200 };
          socket.sendBinary(buildAckFrame(frame, startedAt, ackBody));
          return;
        }

        // ACK event frames immediately so Feishu never times out or redelivers.
        socket.sendBinary(buildAckFrame(frame, startedAt, { code: 200 }));
        if (eventType === "im.message.receive_v1") {
          try {
            await handleMessageReceive(eventBody);
          } catch {
            // A malformed inbound event must not disrupt the WebSocket loop.
          }
        } else if (eventType === "application.bot.menu_v6") {
          void handleBotMenu(eventBody, eventId).catch(() => {
            // Best-effort menu response.
          });
        }
      };

      const startHeartbeat = (socket: ChannelSocket, serviceId: number, pingSeconds?: number) => {
        clearInterval(pingTimer);
        const intervalMs = Math.max(
          minPingMs,
          (pingSeconds ?? DEFAULT_PING_INTERVAL_MS / 1000) * 1000,
        );
        pingTimer = setInterval(() => {
          if (!socket.isOpen || signal.aborted) return;
          const pingFrame = encodeFeishuFrame({
            seqId: pingSeq++,
            logId: 0n,
            service: serviceId,
            method: FEISHU_FRAME_CONTROL,
            headers: [{ key: "type", value: "ping" }],
          });
          socket.sendBinary(pingFrame);
        }, intervalMs);
      };

      const attachSocket = (
        socket: ChannelSocket,
        wsUrl: string,
        initialPingSeconds?: number,
      ): Promise<void> => {
        currentSocket = socket;
        const parsedUrl = new URL(wsUrl);
        const serviceId = Number(parsedUrl.searchParams.get("service_id") ?? "0") || 0;
        startHeartbeat(socket, serviceId, initialPingSeconds);

        return new Promise<void>((resolveClosed) => {
          let resolved = false;
          const done = () => {
            if (resolved) return;
            resolved = true;
            clearInterval(pingTimer);
            pingTimer = undefined;
            chunks.clear();
            if (currentSocket === socket) currentSocket = undefined;
            resolveClosed();
          };
          socket.onMessage((data) => {
            if (typeof data === "string") return;
            let frame: FeishuFrame;
            try {
              frame = decodeFeishuFrame(data);
            } catch {
              return;
            }
            if (frame.method === FEISHU_FRAME_CONTROL) {
              const type = frameHeader(frame, "type");
              if (type === "pong" && frame.payload?.length) {
                try {
                  const cfg = JSON.parse(decoder.decode(frame.payload)) as {
                    PingInterval?: number;
                  };
                  if (typeof cfg.PingInterval === "number" && cfg.PingInterval > 0) {
                    startHeartbeat(socket, serviceId, cfg.PingInterval);
                  }
                } catch {
                  // Ignore non-JSON pong payloads.
                }
              }
              return;
            }
            if (frame.method === FEISHU_FRAME_DATA) {
              void handleDataFrame(socket, frame);
            }
          });
          socket.onError(() => {
            // Close event follows and triggers reconnect.
          });
          socket.onClose(() => done());
        });
      };

      // Open the initial WebSocket before resolving `connect()` so failures surface immediately.
      const firstSocket = await openWebSocket(initialEndpoint.URL, {
        signal,
        ...(options.proxyUrl ? { proxyUrl: options.proxyUrl } : {}),
      });
      const firstClosed = attachSocket(
        firstSocket,
        initialEndpoint.URL,
        initialEndpoint.ClientConfig?.PingInterval,
      );

      const loop = (async () => {
        await firstClosed;
        let backoff = 1000;
        let reported: string | undefined;
        while (!signal.aborted) {
          if (reported !== "network_unreachable") {
            handlers.status({ connected: false, failure: "network_unreachable" });
            reported = "network_unreachable";
          }
          await delay(backoff, undefined, { signal }).catch(() => {});
          if (signal.aborted) return;
          try {
            const ep = await fetchWsEndpoint(signal);
            const ws = await openWebSocket(ep.URL, {
              signal,
              ...(options.proxyUrl ? { proxyUrl: options.proxyUrl } : {}),
            });
            backoff = 1000;
            reported = "ok";
            handlers.status({ connected: true });
            await attachSocket(ws, ep.URL, ep.ClientConfig?.PingInterval);
          } catch (error) {
            if (signal.aborted) return;
            const code = error instanceof ChannelError ? error.failure : "network_unreachable";
            if (reported !== code) {
              handlers.status({ connected: false, failure: code });
              reported = code;
            }
            if (code === "credentials_invalid" || code === "app_not_published") return;
            backoff = Math.min(backoff * 2, 60_000);
          }
        }
      })();

      const result: ChannelConnection = {
        platform: "feishu",
        label: botLabel === appId ? null : botLabel,
        maxText: MAX_TEXT,
        capabilities: FEISHU_CAPABILITIES,
        resolvePersonName,
        async send(chatId, message, sendSignal) {
          const card = buildFeishuCard(message, { includeWhoButton: true, whoLabel: whoLabel() });
          return sendCardRaw(
            chatId,
            card,
            {
              ...(message.replyTo ? { replyTo: message.replyTo } : {}),
              ...(message.topic ? { topic: message.topic } : {}),
            },
            AbortSignal.any([signal, sendSignal]),
          );
        },
        maxFileBytes: MAX_UPLOAD_BYTES,
        async sendFile(chatId, file, fileSignal) {
          // Feishu refuses empty uploads outright; say so instead of a vague platform error.
          if (file.data.byteLength === 0) throw new ChannelError("unsupported");
          const combinedSignal = AbortSignal.any([signal, fileSignal]);
          const route = {
            ...(file.replyTo ? { replyTo: file.replyTo } : {}),
            ...(file.topic ? { topic: file.topic } : {}),
          };
          // A file message has no caption, so the Bot label is not shown on attachments.
          const asImage =
            file.kind === "image" &&
            file.data.byteLength <= MAX_IMAGE_BYTES &&
            IMAGE_MIME_TYPES.has(file.mimeType.toLowerCase());
          if (asImage) {
            let imageKey: string | undefined;
            try {
              imageKey = await uploadImage(file, combinedSignal);
            } catch (error) {
              // Unreadable formats and oversized resolutions come back as plain request errors;
              // the same bytes still arrive as a downloadable file.
              if (!(error instanceof ChannelError && error.failure === "internal")) throw error;
            }
            if (imageKey)
              return sendRaw(chatId, "image", { image_key: imageKey }, route, combinedSignal);
          }
          const fileKey = await uploadFile(file, combinedSignal);
          return sendRaw(chatId, "file", { file_key: fileKey }, route, combinedSignal);
        },
        async edit(_chatId, messageId, message, editSignal) {
          const card = buildFeishuCard(message, { includeWhoButton: false });
          await patchCardRaw(messageId, card, AbortSignal.any([signal, editSignal]));
        },
        async stream(chatId, streamId, message, streamSignal) {
          if (!patchSupported) return { supported: false };
          const combinedSignal = AbortSignal.any([signal, streamSignal]);
          const existing = streamMessages.get(streamId);
          const card = buildFeishuCard(message, { streaming: true, includeWhoButton: false });
          if (!existing) {
            const id = await sendCardRaw(
              chatId,
              card,
              {
                ...(message.replyTo ? { replyTo: message.replyTo } : {}),
                ...(message.topic ? { topic: message.topic } : {}),
              },
              combinedSignal,
            );
            trackBoundedMap(streamMessages, streamId, id);
            // Omit `messageId` so ReplyDelivery continues streaming and commits via `finishStream`.
            return { supported: true };
          }
          try {
            await patchCardRaw(existing, card, combinedSignal);
            return { supported: true };
          } catch (error) {
            if (error instanceof ChannelError && error.failure === "rate_limited") {
              // Skip this intermediate tick; finishStream commits the final full card.
              return { supported: true };
            }
            if (error instanceof ChannelError && error.failure === "internal") {
              patchSupported = false;
              return { supported: false };
            }
            throw error;
          }
        },
        async finishStream(chatId, streamId, message, finishSignal) {
          const combinedSignal = AbortSignal.any([signal, finishSignal]);
          const existing = streamMessages.get(streamId);
          streamMessages.delete(streamId);
          const card = buildFeishuCard(message, {
            streaming: false,
            includeWhoButton: true,
            whoLabel: whoLabel(),
          });
          if (existing) {
            await patchCardRaw(existing, card, combinedSignal);
            return existing;
          }
          return sendCardRaw(
            chatId,
            card,
            {
              ...(message.replyTo ? { replyTo: message.replyTo } : {}),
              ...(message.topic ? { topic: message.topic } : {}),
            },
            combinedSignal,
          );
        },
        async createTopic(chatId, title, topicSignal) {
          try {
            const card = buildFeishuCard(
              { markdown: `**${title.slice(0, 100)}**`, card: { kind: "notice", title } },
              { includeWhoButton: false },
            );
            const id = await sendCardRaw(chatId, card, {}, AbortSignal.any([signal, topicSignal]));
            trackBoundedSet(createdTopics, id);
            return id;
          } catch {
            return null;
          }
        },
        async close() {
          connection.abort();
          clearInterval(pingTimer);
          pingTimer = undefined;
          currentSocket?.close(1000, "closed");
          await loop;
        },
      };

      return result;
    },
  };
}
