import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { channelsEn, channelsZh } from "@pibot/channels-contract/i18n";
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
  type OutboundButton,
  type OutboundFile,
  type OutboundMessage,
} from "./types.ts";

const DEFAULT_API = "https://api.dingtalk.com";
/** Media upload still lives on the legacy oapi host; it accepts the same app access token. */
const DEFAULT_OAPI = "https://oapi.dingtalk.com";
const REQUEST_TIMEOUT_MS = 20_000;
const UPLOAD_TIMEOUT_MS = 120_000;
/**
 * media/upload limits: 20 MB for both `image` and `file`, and only these formats; the robot's
 * `sampleFile` card lists an even shorter set, so anything else is refused before uploading.
 * https://open.dingtalk.com/document/orgapp/upload-media-files
 * https://open.dingtalk.com/document/orgapp/the-robot-sends-a-message-type
 */
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const IMAGE_EXTENSIONS = new Set(["jpg", "jpeg", "png", "gif", "bmp"]);
const FILE_EXTENSIONS = new Set(["doc", "docx", "xls", "xlsx", "ppt", "pptx", "pdf", "zip", "rar"]);
const IMAGE_MIME_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/bmp": "bmp",
};
const CONNECT_WS_TIMEOUT_MS = 15_000;
const DEFAULT_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 60_000;
const MAX_TEXT = 4000;
const MAX_CHAT_META = 500;
const MAX_CARD_META = 500;
const TOPIC_BOT_MESSAGE = "/v1.0/im/bot/messages/get";
const TOPIC_CARD_CALLBACK = "/v1.0/card/instances/callback";
const DEFAULT_CARD_TEMPLATE_ID = "StandardCard";

export const DINGTALK_CAPABILITIES: ChannelAdapterCapabilities = {
  streaming: "card",
  topics: false,
  buttons: true,
  identityPerMessage: "card_header",
  suggestions: "card_menu",
  groups: true,
};

export interface DingTalkAdapterConfig {
  /** Overrides the DingTalk OpenAPI origin for local fake-server tests; defaults to api.dingtalk.com. */
  apiBaseUrl?: string;
  /**
   * Overrides the legacy oapi origin used for media uploads; defaults to the API override when one
   * is set (so fake-server tests stay local), else oapi.dingtalk.com.
   */
  oapiBaseUrl?: string;
  /** AI / interactive card template ID configured in DingTalk Open Platform. */
  cardTemplateId?: string;
  /** Initial reconnect backoff in milliseconds; defaults to 1000. */
  initialBackoffMs?: number;
}

const TokenResponseSchema = z.object({
  accessToken: z.string().min(1),
  expireIn: z.number().positive(),
});

const GatewayOpenSchema = z.object({
  endpoint: z.string().min(1),
  ticket: z.string().min(1),
});

const StreamFrameSchema = z.object({
  specVersion: z.string().optional(),
  type: z.string(),
  headers: z
    .object({
      appId: z.string().optional(),
      connectionId: z.string().optional(),
      contentType: z.string().optional(),
      messageId: z.string().optional(),
      time: z.string().optional(),
      topic: z.string().optional(),
    })
    .passthrough(),
  data: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
});

const RichTextItemSchema = z
  .object({
    text: z.string().optional(),
    type: z.string().optional(),
    downloadCode: z.string().optional(),
    pictureDownloadCode: z.string().optional(),
    fileName: z.string().optional(),
  })
  .passthrough();

const BotMessageDataSchema = z
  .object({
    msgId: z.string().optional(),
    conversationId: z.string().optional(),
    conversationType: z.string().optional(),
    conversationTitle: z.string().optional(),
    senderStaffId: z.string().optional(),
    senderId: z.string().optional(),
    senderNick: z.string().optional(),
    chatbotUserId: z.string().optional(),
    robotCode: z.string().optional(),
    sessionWebhook: z.string().optional(),
    sessionWebhookExpiredTime: z.number().optional(),
    msgtype: z.string().optional(),
    text: z.object({ content: z.string() }).optional(),
    content: z
      .object({
        downloadCode: z.string().optional(),
        pictureDownloadCode: z.string().optional(),
        fileName: z.string().optional(),
        richText: z.array(RichTextItemSchema).optional(),
      })
      .passthrough()
      .optional(),
    isInAtList: z.boolean().optional(),
    originalMsgId: z.string().optional(),
    repliedMsg: z.object({ msgId: z.string().optional() }).passthrough().optional(),
  })
  .passthrough();

const DownloadUrlResponseSchema = z
  .object({
    downloadUrl: z.string().min(1),
  })
  .passthrough();

const CardCallbackDataSchema = z
  .object({
    outTrackId: z.string().optional(),
    userId: z.string().optional(),
    userNick: z.string().optional(),
    conversationId: z.string().optional(),
    spaceId: z.string().optional(),
    spaceType: z.string().optional(),
    content: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
  })
  .passthrough();

const CardPrivateContentSchema = z
  .object({
    cardPrivateData: z
      .object({
        actionIds: z.array(z.string()).optional(),
        params: z.record(z.string(), z.unknown()).optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

const MediaUploadSchema = z.object({
  errcode: z.number().optional(),
  media_id: z.string().min(1).optional(),
});

const ErrorPayloadSchema = z
  .object({
    code: z.union([z.string(), z.number()]).optional(),
    errcode: z.number().optional(),
  })
  .passthrough();

interface ChatMeta {
  chatKind: "dm" | "group";
  userId?: string;
  openConversationId?: string;
  sessionWebhook?: string;
  sessionWebhookExpiresAt?: number;
  robotCode?: string;
}

interface CardMeta {
  chatId: string;
  chatKind: "dm" | "group";
  header?: string;
  kind?: NonNullable<OutboundMessage["card"]>["kind"];
}

interface ActiveStream {
  outTrackId: string;
  chatId: string;
  chatKind: "dm" | "group";
  header?: string;
}

function senderHeader(message: OutboundMessage): string | undefined {
  const name = message.sender?.name ?? message.label;
  return name?.trim() ? name.trim() : undefined;
}

function mapDingTalkFailure(
  status: number,
  body: unknown,
  retryAfterHeader?: string | null,
): ChannelError {
  const retryAfter = retryAfterHeader ? Number(retryAfterHeader) : undefined;
  const parsed = ErrorPayloadSchema.safeParse(body);
  const code = parsed.success ? String(parsed.data.code ?? parsed.data.errcode ?? "") : "";
  const lower = code.toLowerCase();

  if (
    status === 401 ||
    lower.includes("invalidclient") ||
    lower.includes("invalidapp") ||
    lower.includes("invalidauthentication") ||
    lower.includes("invalid_token") ||
    code === "40001"
  ) {
    return new ChannelError("credentials_invalid");
  }
  if (status === 403 || lower.includes("forbidden") || lower.includes("accessdenied")) {
    return new ChannelError("permission_missing");
  }
  if (status === 429 || lower.includes("throttl") || lower.includes("ratelimit")) {
    return new ChannelError(
      "rate_limited",
      Number.isFinite(retryAfter) && (retryAfter ?? 0) > 0 ? retryAfter : undefined,
    );
  }
  if (status >= 500) return new ChannelError("platform_unavailable");
  if (status === 404 || lower.includes("notfound") || lower.includes("template")) {
    return new ChannelError("unsupported");
  }
  return new ChannelError("internal");
}

/** Legacy oapi answers HTTP 200 with an `errcode`; only fixed codes leave this adapter. */
function mapOapiFailure(errcode: number): ChannelError {
  if (errcode === 40001 || errcode === 40014 || errcode === 42001) {
    return new ChannelError("credentials_invalid");
  }
  // 40004–40006: media type, file type or file size the platform will not take.
  if (errcode >= 40004 && errcode <= 40006) return new ChannelError("unsupported");
  if (errcode === 90018) return new ChannelError("rate_limited");
  if (errcode === -1) return new ChannelError("platform_unavailable");
  return new ChannelError("internal");
}

function fileExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/**
 * Picks how DingTalk can carry the file: images it renders inline, office/archive files as a file
 * card. Other formats are rejected by media/upload, so they never leave Pi Bot.
 */
function dingTalkMedia(file: OutboundFile): { type: "image" | "file"; ext: string; name: string } {
  const ext = fileExtension(file.name);
  if (file.kind === "image") {
    if (IMAGE_EXTENSIONS.has(ext)) return { type: "image", ext, name: file.name };
    // The upload checks the name's extension, so a bare name gets one from its MIME type.
    const fromMime = IMAGE_MIME_EXTENSIONS[file.mimeType];
    if (fromMime) return { type: "image", ext: fromMime, name: `${file.name}.${fromMime}` };
  }
  if (FILE_EXTENSIONS.has(ext)) return { type: "file", ext, name: file.name };
  throw new ChannelError("unsupported");
}

function parseJsonObject(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

interface DingTalkAttachmentDescriptor {
  hintKind: "image" | "file";
  downloadCode: string;
  name?: string;
}

function extractMessageText(data: z.infer<typeof BotMessageDataSchema>): string {
  if (data.text?.content !== undefined) return data.text.content;
  const parts = data.content?.richText
    ?.map((part) => part.text ?? "")
    .filter(Boolean)
    .join("");
  return parts ?? "";
}

function extractMessageAttachments(
  data: z.infer<typeof BotMessageDataSchema>,
): DingTalkAttachmentDescriptor[] {
  const msgtype = data.msgtype;
  const content = data.content;
  if (!content) return [];

  if (msgtype === "picture") {
    const downloadCode = content.downloadCode ?? content.pictureDownloadCode;
    return downloadCode ? [{ hintKind: "image", downloadCode }] : [];
  }

  if (msgtype === "file" || msgtype === "audio" || msgtype === "video") {
    if (!content.downloadCode) return [];
    const name = content.fileName?.trim() || undefined;
    return [
      {
        hintKind: "file",
        downloadCode: content.downloadCode,
        ...(name ? { name } : {}),
      },
    ];
  }

  if (msgtype === "richText" || content.richText?.length) {
    const out: DingTalkAttachmentDescriptor[] = [];
    for (const item of content.richText ?? []) {
      const downloadCode = item.downloadCode ?? item.pictureDownloadCode;
      if (!downloadCode) continue;
      const itemType = item.type?.toLowerCase();
      if (itemType === undefined || itemType === "picture" || itemType === "image") {
        out.push({ hintKind: "image", downloadCode });
      }
    }
    return out;
  }

  return [];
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
      if (parsed.origin === base.origin) return true;
    } catch {
      // Ignore malformed override URL.
    }
  }
  return false;
}

function stripLeadingBotMention(text: string): string {
  // DingTalk group messages sometimes retain a leading `@Pi ` or `@PiBot ` prefix.
  return text.replace(/^\s*@pi(?:\s*bot)?(?:\s+|$)/i, "").trim();
}

function buildStreamUrl(endpoint: string, ticket: string): string {
  const sep = endpoint.includes("?") ? "&" : "?";
  return `${endpoint}${sep}ticket=${encodeURIComponent(ticket)}`;
}

function buildCardButtons(buttons: OutboundButton[][] | undefined) {
  if (!buttons) return undefined;
  return buttons.flat().map((button, index) => ({
    id: `btn_${index}`,
    label: button.label,
    action: "pibot_action",
    params: { data: button.data },
  }));
}

function buildCardParamMap(message: OutboundMessage, flowStatus?: string): Record<string, string> {
  const header = senderHeader(message);
  const title = message.card?.title ?? (header ? header : "Pi");
  const params: Record<string, string> = {
    title,
    content: message.markdown,
    ...(header ? { senderName: header } : {}),
    ...(message.card?.kind ? { cardKind: message.card.kind } : {}),
    ...(message.card?.status ? { status: message.card.status } : {}),
    ...(flowStatus ? { flowStatus } : {}),
  };
  const flatButtons = buildCardButtons(message.buttons);
  if (flatButtons !== undefined) {
    params.buttons = JSON.stringify(flatButtons);
  }
  return params;
}

function rememberBounded<K, V>(map: Map<K, V>, key: K, value: V, limit: number) {
  map.set(key, value);
  if (map.size > limit) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

export function dingtalkAdapter(config: DingTalkAdapterConfig = {}): ChannelAdapter {
  const initialBackoffMs = config.initialBackoffMs ?? DEFAULT_BACKOFF_MS;
  const cardTemplateId = config.cardTemplateId ?? DEFAULT_CARD_TEMPLATE_ID;

  return {
    platform: "dingtalk",
    capabilities: DINGTALK_CAPABILITIES,
    async connect(credentials, handlers, options) {
      if (credentials.platform !== "dingtalk") throw new ChannelError("internal");
      const { clientId, clientSecret } = credentials;
      const apiBase = (options.apiBaseUrl ?? config.apiBaseUrl ?? DEFAULT_API).replace(/\/+$/, "");
      const oapiBase = (
        config.oapiBaseUrl ??
        options.apiBaseUrl ??
        config.apiBaseUrl ??
        DEFAULT_OAPI
      ).replace(/\/+$/, "");

      const connection = new AbortController();
      const signal = AbortSignal.any([options.signal, connection.signal]);

      let cachedToken: { value: string; expiresAt: number } | undefined;
      let tokenInFlight: Promise<string> | undefined;
      let aiCardSupported = true;
      let activeWs: WebSocket | undefined;

      const chatMeta = new Map<string, ChatMeta>();
      const cardMeta = new Map<string, CardMeta>();
      const activeStreams = new Map<string, ActiveStream>();

      const requestJson = async (
        method: string,
        path: string,
        body: Record<string, unknown> | undefined,
        reqSignal: AbortSignal,
        authToken?: string,
      ): Promise<unknown> => {
        const headers: Record<string, string> = { "content-type": "application/json" };
        if (authToken) headers["x-acs-dingtalk-access-token"] = authToken;
        let response: Response;
        try {
          response = await options.fetch(`${apiBase}${path}`, {
            method,
            headers,
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
            signal: AbortSignal.any([reqSignal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
          });
        } catch (error) {
          if (reqSignal.aborted) throw error;
          throw new ChannelError("network_unreachable");
        }
        const payload = await response.json().catch(() => null);
        if (!response.ok) {
          throw mapDingTalkFailure(response.status, payload, response.headers.get("retry-after"));
        }
        return payload;
      };

      const getAccessToken = async (reqSignal: AbortSignal, forceRefresh = false) => {
        const now = Date.now();
        if (!forceRefresh && cachedToken && now < cachedToken.expiresAt) {
          return cachedToken.value;
        }
        if (!tokenInFlight) {
          tokenInFlight = (async () => {
            try {
              const raw = await requestJson(
                "POST",
                "/v1.0/oauth2/accessToken",
                { appKey: clientId, appSecret: clientSecret },
                reqSignal,
              );
              const parsed = TokenResponseSchema.safeParse(raw);
              if (!parsed.success) throw new ChannelError("credentials_invalid");
              const ttlMs = parsed.data.expireIn * 1000;
              // Refresh 5 minutes early (or at half TTL for short-lived tokens).
              const bufferMs = Math.min(300_000, Math.floor(ttlMs / 2));
              cachedToken = {
                value: parsed.data.accessToken,
                expiresAt: Date.now() + Math.max(1000, ttlMs - bufferMs),
              };
              return cachedToken.value;
            } finally {
              tokenInFlight = undefined;
            }
          })();
        }
        return tokenInFlight;
      };

      const authedCall = async (
        method: string,
        path: string,
        body: Record<string, unknown>,
        reqSignal: AbortSignal,
      ) => {
        const token = await getAccessToken(reqSignal);
        try {
          return await requestJson(method, path, body, reqSignal, token);
        } catch (error) {
          if (error instanceof ChannelError && error.failure === "credentials_invalid") {
            const refreshed = await getAccessToken(reqSignal, true);
            return requestJson(method, path, body, reqSignal, refreshed);
          }
          throw error;
        }
      };

      const robotSend = async (
        chatId: string,
        msgKey: string,
        msgParam: Record<string, string>,
        reqSignal: AbortSignal,
      ): Promise<string> => {
        const meta = inferChatMeta(chatId);
        const group = meta.chatKind === "group";
        const raw = await authedCall(
          "POST",
          group ? "/v1.0/robot/groupMessages/send" : "/v1.0/robot/oToMessages/batchSend",
          {
            robotCode: meta.robotCode ?? clientId,
            ...(group
              ? { openConversationId: meta.openConversationId ?? chatId }
              : { userIds: [meta.userId ?? chatId] }),
            msgKey,
            msgParam: JSON.stringify(msgParam),
          },
          reqSignal,
        );
        const parsed = z
          .object({ processQueryKey: z.string().optional() })
          .passthrough()
          .safeParse(raw);
        return parsed.success && parsed.data.processQueryKey
          ? parsed.data.processQueryKey
          : `dt-${group ? "grp" : "dm"}-${randomUUID()}`;
      };

      const uploadOnce = async (
        type: "image" | "file",
        file: OutboundFile,
        name: string,
        token: string,
        reqSignal: AbortSignal,
      ): Promise<string> => {
        const form = new FormData();
        form.set("type", type);
        form.set("media", new Blob([file.data], { type: file.mimeType }), name);
        // `type` also goes in the query: some gateways only read it there.
        const url = `${oapiBase}/media/upload?access_token=${encodeURIComponent(token)}&type=${type}`;
        let response: Response;
        try {
          response = await options.fetch(url, {
            method: "POST",
            body: form,
            signal: AbortSignal.any([reqSignal, AbortSignal.timeout(UPLOAD_TIMEOUT_MS)]),
          });
        } catch (error) {
          if (reqSignal.aborted) throw error;
          throw new ChannelError("network_unreachable");
        }
        const payload = await response.json().catch(() => null);
        if (!response.ok) {
          throw mapDingTalkFailure(response.status, payload, response.headers.get("retry-after"));
        }
        const parsed = MediaUploadSchema.safeParse(payload);
        if (!parsed.success) throw new ChannelError("platform_unavailable");
        if (parsed.data.errcode) throw mapOapiFailure(parsed.data.errcode);
        if (!parsed.data.media_id) throw new ChannelError("platform_unavailable");
        return parsed.data.media_id;
      };

      const uploadMedia = async (
        type: "image" | "file",
        file: OutboundFile,
        name: string,
        reqSignal: AbortSignal,
      ): Promise<string> => {
        try {
          return await uploadOnce(type, file, name, await getAccessToken(reqSignal), reqSignal);
        } catch (error) {
          if (!(error instanceof ChannelError && error.failure === "credentials_invalid"))
            throw error;
          return uploadOnce(type, file, name, await getAccessToken(reqSignal, true), reqSignal);
        }
      };

      const openGatewayTicket = async (reqSignal: AbortSignal) => {
        const raw = await requestJson(
          "POST",
          "/v1.0/gateway/connections/open",
          {
            clientId,
            clientSecret,
            subscriptions: [
              { type: "CALLBACK", topic: TOPIC_BOT_MESSAGE },
              { type: "CALLBACK", topic: TOPIC_CARD_CALLBACK },
            ],
            ua: "pibot-channels/0.1",
          },
          reqSignal,
        );
        const parsed = GatewayOpenSchema.safeParse(raw);
        if (!parsed.success) throw new ChannelError("platform_unavailable");
        return parsed.data;
      };

      const inferChatMeta = (chatId: string): ChatMeta => {
        const existing = chatMeta.get(chatId);
        if (existing) return existing;
        // DingTalk group openConversationIds typically start with `cid`.
        const isGroup = chatId.startsWith("cid");
        return isGroup
          ? { chatKind: "group", openConversationId: chatId }
          : { chatKind: "dm", userId: chatId };
      };

      const spaceModelFor = (chatId: string, meta: ChatMeta) => {
        const robotCode = meta.robotCode ?? clientId;
        if (meta.chatKind === "group") {
          const openConvId = meta.openConversationId ?? chatId;
          return {
            openSpaceId: `dtv1.card//IM_GROUP.${openConvId}`,
            imGroupOpenSpaceModel: { supportForward: true },
            imGroupOpenDeliverModel: { robotCode },
          };
        }
        const userId = meta.userId ?? chatId;
        return {
          openSpaceId: `dtv1.card//IM_SINGLE.${userId}`,
          imRobotOpenSpaceModel: { supportForward: true },
          imRobotOpenDeliverModel: { spaceType: "IM_ROBOT", robotCode },
        };
      };

      const sendViaWebhookOrRobot = async (
        chatId: string,
        message: OutboundMessage,
        reqSignal: AbortSignal,
      ): Promise<string> => {
        const meta = inferChatMeta(chatId);
        const header = senderHeader(message);
        const title = message.card?.title ?? header ?? "Pi";
        const t = handlers.language?.() === "en" ? channelsEn : channelsZh;
        const pickerFallback = message.card?.kind === "picker";
        const rows = message.buttons?.flat() ?? [];
        // The webhook actionCard supports links but not Stream callbacks. Without AI cards,
        // show text commands / numbered choices rather than deep links that can't select a Bot.
        const choices = pickerFallback
          ? rows.flatMap((b) => {
              const match = /^c:[0-9a-f]{10}:(\d+)$/.exec(b.data);
              if (match) return [`${Number(match[1]) + 1}. ${b.label}`];
              if (b.data.startsWith("im:/")) return [`${b.data.slice(3)} — ${b.label}`];
              return [];
            })
          : [];
        const bodyText = [
          ...(header ? [`#### 【${header}】`] : []),
          ...(pickerFallback && message.card?.title ? [`#### ${message.card.title}`] : []),
          message.markdown,
          ...(choices.length ? choices : []),
          ...(pickerFallback && rows.some((b) => /^c:[0-9a-f]{10}:(\d+)$/.test(b.data))
            ? [t["channels.im.whoNumbered"]]
            : []),
        ].join("\n");

        if (
          meta.sessionWebhook &&
          (!meta.sessionWebhookExpiresAt || Date.now() < meta.sessionWebhookExpiresAt - 5000)
        ) {
          const webhookPayload =
            message.buttons?.length && !pickerFallback
              ? {
                  msgtype: "actionCard",
                  actionCard: {
                    title,
                    text: bodyText,
                    btnOrientation: "0",
                    btns: message.buttons.flat().map((b) => ({
                      title: b.label,
                      actionURL: `pibot://action?data=${encodeURIComponent(b.data)}`,
                    })),
                  },
                }
              : {
                  msgtype: "markdown",
                  markdown: { title, text: bodyText },
                };
          try {
            const response = await options.fetch(meta.sessionWebhook, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(webhookPayload),
              signal: AbortSignal.any([reqSignal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
            });
            if (response.ok) {
              const data = (await response.json().catch(() => null)) as {
                processQueryKey?: string;
                messageId?: string;
              } | null;
              return data?.processQueryKey ?? data?.messageId ?? `dt-wh-${randomUUID()}`;
            }
          } catch {
            if (reqSignal.aborted) throw new ChannelError("internal");
            // Fall through to OpenAPI robot send when the ephemeral sessionWebhook fails.
          }
        }

        return robotSend(chatId, "sampleMarkdown", { title, text: bodyText }, reqSignal);
      };

      const createAndDeliverCard = async (
        chatId: string,
        outTrackId: string,
        cardParamMap: Record<string, string>,
        reqSignal: AbortSignal,
      ) => {
        const meta = inferChatMeta(chatId);
        await authedCall(
          "POST",
          "/v1.0/card/instances/createAndDeliver",
          {
            cardTemplateId,
            outTrackId,
            callbackType: "STREAM",
            cardData: { cardParamMap },
            userIdType: 1,
            ...spaceModelFor(chatId, meta),
          },
          reqSignal,
        );
      };

      const sendAckFrame = (ws: WebSocket, messageId: string | undefined, data: string) => {
        if (!messageId || ws.readyState !== WebSocket.OPEN) return;
        ws.send(
          JSON.stringify({
            code: 200,
            headers: {
              contentType: "application/json",
              messageId,
            },
            message: "OK",
            data,
          }),
        );
      };

      const downloadAttachment = async (
        descriptor: DingTalkAttachmentDescriptor,
        robotCode: string,
        downloadSignal: AbortSignal,
        maxBytes: number,
      ): Promise<{ bytes: Uint8Array; filename?: string }> => {
        const reqSignal = AbortSignal.any([
          signal,
          downloadSignal,
          AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
        ]);
        let raw: unknown;
        try {
          raw = await authedCall(
            "POST",
            "/v1.0/robot/messageFiles/download",
            { downloadCode: descriptor.downloadCode, robotCode },
            reqSignal,
          );
        } catch (error) {
          if (downloadSignal.aborted) throw error;
          if (error instanceof ChannelError && error.failure === "permission_missing") {
            throw new InboundAttachmentError("permission_missing");
          }
          throw new InboundAttachmentError("download_failed");
        }

        const parsed = DownloadUrlResponseSchema.safeParse(raw);
        const overrideBase = options.apiBaseUrl ?? config.apiBaseUrl;
        if (!parsed.success || !isAllowedDownloadUrl(parsed.data.downloadUrl, overrideBase)) {
          throw new InboundAttachmentError("download_failed");
        }

        let response: Response;
        try {
          response = await options.fetch(parsed.data.downloadUrl, { signal: reqSignal });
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

        try {
          const bytes = await readBoundedBytes(response, maxBytes, reqSignal);
          const filename =
            descriptor.name ??
            filenameFromContentDisposition(response.headers.get("content-disposition"));
          return { bytes, ...(filename ? { filename } : {}) };
        } catch (error) {
          if (error instanceof InboundAttachmentError) throw error;
          if (downloadSignal.aborted) throw error;
          throw new InboundAttachmentError("download_failed");
        }
      };

      const handleBotMessage = (rawData: unknown) => {
        const parsed = BotMessageDataSchema.safeParse(parseJsonObject(rawData));
        if (!parsed.success) return;
        const msg = parsed.data;
        const rawText = extractMessageText(msg);
        const descriptors = extractMessageAttachments(msg);
        if (!rawText.trim() && descriptors.length === 0) return;

        const dm = msg.conversationType !== "2";
        const senderId = msg.senderStaffId ?? msg.senderId;
        if (!senderId) return;
        const chatId = dm ? senderId : (msg.conversationId ?? senderId);
        const chatKind = dm ? "dm" : "group";

        rememberBounded(
          chatMeta,
          chatId,
          {
            chatKind,
            ...(dm ? { userId: senderId } : {}),
            ...(msg.conversationId ? { openConversationId: msg.conversationId } : {}),
            ...(msg.sessionWebhook ? { sessionWebhook: msg.sessionWebhook } : {}),
            ...(msg.sessionWebhookExpiredTime
              ? { sessionWebhookExpiresAt: msg.sessionWebhookExpiredTime }
              : {}),
            ...(msg.robotCode ? { robotCode: msg.robotCode } : {}),
          },
          MAX_CHAT_META,
        );

        const text = dm ? rawText.trim() : stripLeadingBotMention(rawText);
        const replyTo = msg.originalMsgId ?? msg.repliedMsg?.msgId;
        const rawMeta: Record<string, string> = {};
        if (msg.sessionWebhook) rawMeta.sessionWebhook = msg.sessionWebhook;
        if (msg.robotCode) rawMeta.robotCode = msg.robotCode;
        if (msg.conversationId) rawMeta.conversationId = msg.conversationId;

        const robotCode = msg.robotCode ?? clientId;
        const attachments: InboundAttachment[] = descriptors.map((descriptor) => ({
          hintKind: descriptor.hintKind,
          ...(descriptor.name ? { name: descriptor.name } : {}),
          download: (downloadSignal, maxBytes) =>
            downloadAttachment(descriptor, robotCode, downloadSignal, maxBytes),
        }));

        const inbound: InboundMessage = {
          chatId,
          chatKind,
          chatTitle: dm ? (msg.senderNick ?? senderId) : (msg.conversationTitle ?? chatId),
          messageId: msg.msgId ?? `dt-msg-${randomUUID()}`,
          topic: "",
          sender: {
            id: senderId,
            name: msg.senderNick ?? senderId,
            isBot: false,
          },
          text,
          addressed: dm || msg.isInAtList !== false,
          ...(replyTo ? { replyTo } : {}),
          ...(attachments.length ? { attachments } : {}),
          ...(Object.keys(rawMeta).length ? { rawMeta } : {}),
        };
        handlers.message(inbound);
      };

      const handleCardCallback = (rawData: unknown, eventId?: string) => {
        const parsed = CardCallbackDataSchema.safeParse(parseJsonObject(rawData));
        if (!parsed.success) return;
        const cb = parsed.data;
        const userId = cb.userId;
        if (!userId) return;
        const senderName = cb.userNick ?? userId;
        const outTrackId = cb.outTrackId ?? `dt-cb-${randomUUID()}`;
        const existingCard = cardMeta.get(outTrackId);
        const chatKind: "dm" | "group" =
          existingCard?.chatKind ?? (cb.spaceType === "IM_GROUP" ? "group" : "dm");
        const chatId =
          existingCard?.chatId ?? (chatKind === "group" ? (cb.conversationId ?? userId) : userId);

        const contentParsed = CardPrivateContentSchema.safeParse(parseJsonObject(cb.content));
        const actionIds = contentParsed.success
          ? (contentParsed.data.cardPrivateData?.actionIds ?? [])
          : [];
        const params = contentParsed.success
          ? (contentParsed.data.cardPrivateData?.params ?? {})
          : {};

        const actionTag = typeof params.action === "string" ? params.action : "";
        const dataValue =
          typeof params.data === "string"
            ? params.data
            : typeof params.value === "string"
              ? params.value
              : (actionIds[0] ?? "");

        // Both old picker entry points and old picker selections are switching requests.
        if (
          actionTag === "pibot_who" ||
          dataValue === "pibot:who" ||
          actionIds.includes("pibot_who") ||
          actionTag === "pibot_pick"
        ) {
          const args =
            actionTag === "pibot_pick"
              ? typeof params.name === "string"
                ? params.name
                : typeof params.target === "string"
                  ? params.target.trim().replace(/^@/, "")
                  : ""
              : typeof params.query === "string"
                ? params.query
                : "";
          handlers.message({
            chatId,
            chatKind,
            chatTitle: senderName,
            messageId: `action:${eventId ?? randomUUID()}`,
            topic: "",
            sender: { id: userId, name: senderName, isBot: false },
            text: `/switch ${args}`.trim(),
            command: { name: "switch", args },
            addressed: true,
          });
          return;
        }

        if (!dataValue) return;
        handlers.action({
          chatId,
          chatKind,
          messageId: outTrackId,
          ...(eventId ? { eventId } : {}),
          sender: { id: userId, name: senderName },
          data: dataValue,
          ack: async (text) => {
            if (!text) return;
            await sendViaWebhookOrRobot(chatId, { markdown: text }, signal).catch(() => {
              // Best-effort ephemeral notice when a button press is declined or expired.
            });
          },
        });
      };

      const openSocketOnce = async (
        wsUrl: string,
        reqSignal: AbortSignal,
      ): Promise<{ ws: WebSocket; closed: Promise<{ serverRequested: boolean }> }> => {
        return new Promise((resolve, reject) => {
          if (reqSignal.aborted) {
            reject(new ChannelError("internal"));
            return;
          }
          const ws = new WebSocket(wsUrl);
          activeWs = ws;
          let opened = false;
          let serverRequested = false;
          let resolveClosed!: (info: { serverRequested: boolean }) => void;
          const closed = new Promise<{ serverRequested: boolean }>((res) => {
            resolveClosed = res;
          });

          const timeout = setTimeout(() => {
            if (!opened) {
              cleanupInit();
              try {
                ws.close();
              } catch {
                // Closing an unestablished socket may throw; safe to ignore during timeout.
              }
              reject(new ChannelError("network_unreachable"));
            }
          }, CONNECT_WS_TIMEOUT_MS);

          const onAbort = () => {
            cleanupInit();
            try {
              ws.close(1000, "closed");
            } catch {
              // Socket may already be closing or closed.
            }
            if (!opened) reject(new ChannelError("internal"));
          };

          const cleanupInit = () => {
            clearTimeout(timeout);
            reqSignal.removeEventListener("abort", onAbort);
          };

          reqSignal.addEventListener("abort", onAbort, { once: true });

          ws.addEventListener("open", () => {
            opened = true;
            clearTimeout(timeout);
            resolve({ ws, closed });
          });

          ws.addEventListener("message", (event) => {
            const raw = typeof event.data === "string" ? event.data : String(event.data);
            const parsed = StreamFrameSchema.safeParse(parseJsonObject(raw));
            if (!parsed.success) return;
            const frame = parsed.data;
            const topic = frame.headers.topic ?? "";
            const messageId = frame.headers.messageId;

            if (frame.type === "SYSTEM") {
              if (topic === "ping") {
                const echo =
                  typeof frame.data === "string" ? frame.data : JSON.stringify(frame.data ?? {});
                sendAckFrame(ws, messageId, echo);
                return;
              }
              if (topic === "disconnect") {
                serverRequested = true;
                sendAckFrame(ws, messageId, "{}");
                try {
                  ws.close(1000, "reconnect");
                } catch {
                  // Already closing.
                }
                return;
              }
              return;
            }

            if (topic === TOPIC_BOT_MESSAGE) {
              sendAckFrame(ws, messageId, "{}");
              try {
                handleBotMessage(frame.data);
              } catch {
                // Malformed inbound payload must not tear down the Stream connection.
              }
              return;
            }

            if (topic === TOPIC_CARD_CALLBACK) {
              sendAckFrame(ws, messageId, "{}");
              try {
                handleCardCallback(frame.data, messageId);
              } catch {
                // Malformed callback payload must not tear down the Stream connection.
              }
              return;
            }

            sendAckFrame(ws, messageId, "{}");
          });

          ws.addEventListener("error", () => {
            if (!opened) {
              cleanupInit();
              reject(new ChannelError("network_unreachable"));
            }
          });

          ws.addEventListener("close", () => {
            cleanupInit();
            if (activeWs === ws) activeWs = undefined;
            if (!opened) {
              reject(new ChannelError("network_unreachable"));
            }
            resolveClosed({ serverRequested });
          });
        });
      };

      // Validate credentials (OAuth token + Stream gateway) and establish the initial WebSocket.
      await getAccessToken(signal);
      const initialGateway = await openGatewayTicket(signal);
      const initialSocket = await openSocketOnce(
        buildStreamUrl(initialGateway.endpoint, initialGateway.ticket),
        signal,
      );

      const supervise = async () => {
        let currentClosed = initialSocket.closed;
        let backoff = initialBackoffMs;
        let reported: string | undefined = "ok";

        while (!signal.aborted) {
          const { serverRequested } = await currentClosed;
          if (signal.aborted) return;

          if (!serverRequested && reported !== "network_unreachable") {
            handlers.status({ connected: false, failure: "network_unreachable" });
            reported = "network_unreachable";
          }

          if (!serverRequested) {
            await delay(backoff, undefined, { signal }).catch(() => {});
            if (signal.aborted) return;
          }

          try {
            const gateway = await openGatewayTicket(signal);
            const next = await openSocketOnce(
              buildStreamUrl(gateway.endpoint, gateway.ticket),
              signal,
            );
            currentClosed = next.closed;
            backoff = initialBackoffMs;
            if (reported !== "ok") {
              handlers.status({ connected: true });
              reported = "ok";
            }
          } catch (error) {
            if (signal.aborted) return;
            const code = error instanceof ChannelError ? error.failure : "internal";
            if (reported !== code) {
              handlers.status({ connected: false, failure: code });
              reported = code;
            }
            if (code === "credentials_invalid") return;
            const wait =
              error instanceof ChannelError && error.retryAfter ? error.retryAfter * 1000 : backoff;
            backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
            await delay(wait, undefined, { signal }).catch(() => {});
            currentClosed = Promise.resolve({ serverRequested: false });
          }
        }
      };

      const supervising = supervise();

      const result: ChannelConnection = {
        platform: "dingtalk",
        label: clientId,
        maxText: MAX_TEXT,
        capabilities: DINGTALK_CAPABILITIES,

        async send(chatId, message, sendSignal) {
          const reqSignal = AbortSignal.any([signal, sendSignal]);
          const wantsCard =
            aiCardSupported &&
            (Boolean(message.buttons?.length) ||
              message.card?.kind === "approval" ||
              message.card?.kind === "picker" ||
              Boolean(senderHeader(message)));

          if (wantsCard) {
            const outTrackId = `pibot-card-${randomUUID()}`;
            try {
              await createAndDeliverCard(
                chatId,
                outTrackId,
                buildCardParamMap(message, message.card?.kind === "reply" ? "3" : undefined),
                reqSignal,
              );
              const meta = inferChatMeta(chatId);
              rememberBounded(
                cardMeta,
                outTrackId,
                {
                  chatId,
                  chatKind: meta.chatKind,
                  header: senderHeader(message),
                  kind: message.card?.kind,
                },
                MAX_CARD_META,
              );
              return outTrackId;
            } catch (error) {
              if (
                error instanceof ChannelError &&
                (error.failure === "unsupported" ||
                  error.failure === "permission_missing" ||
                  error.failure === "internal")
              ) {
                aiCardSupported = false;
              } else {
                throw error;
              }
            }
          }
          return sendViaWebhookOrRobot(chatId, message, reqSignal);
        },

        maxFileBytes: MAX_UPLOAD_BYTES,
        // The session webhook only carries text, markdown and cards, so files always go through
        // the robot OpenAPI with an uploaded media_id.
        async sendFile(chatId, file, fileSignal) {
          const reqSignal = AbortSignal.any([signal, fileSignal]);
          const { type, ext, name } = dingTalkMedia(file);
          const mediaId = await uploadMedia(type, file, name, reqSignal);
          return type === "image"
            ? robotSend(chatId, "sampleImageMsg", { photoURL: mediaId }, reqSignal)
            : robotSend(
                chatId,
                "sampleFile",
                { mediaId, fileName: name, fileType: ext },
                reqSignal,
              );
        },

        async edit(chatId, messageId, message, editSignal) {
          const reqSignal = AbortSignal.any([signal, editSignal]);
          const knownCard = cardMeta.get(messageId);
          if (knownCard || aiCardSupported) {
            try {
              await authedCall(
                "PUT",
                "/v1.0/card/instances",
                {
                  outTrackId: messageId,
                  cardData: { cardParamMap: buildCardParamMap(message, "3") },
                },
                reqSignal,
              );
              return;
            } catch (error) {
              if (
                error instanceof ChannelError &&
                (error.failure === "unsupported" ||
                  error.failure === "permission_missing" ||
                  error.failure === "internal")
              ) {
                // Fallback messages sent via webhook/robot API cannot be edited in place.
                if (message.card?.kind === "approval" && message.card.status === "resolved") {
                  await sendViaWebhookOrRobot(chatId, message, reqSignal);
                }
                return;
              }
              throw error;
            }
          }
          if (message.card?.kind === "approval" && message.card.status === "resolved") {
            await sendViaWebhookOrRobot(chatId, message, reqSignal);
          }
        },

        async stream(chatId, streamId, message, streamSignal) {
          if (!aiCardSupported) return { supported: false };
          const reqSignal = AbortSignal.any([signal, streamSignal]);
          let state = activeStreams.get(streamId);

          if (!state) {
            const outTrackId = `pibot-stream-${streamId}-${randomUUID().slice(0, 8)}`;
            try {
              await createAndDeliverCard(
                chatId,
                outTrackId,
                buildCardParamMap(message, "2"),
                reqSignal,
              );
              const meta = inferChatMeta(chatId);
              state = {
                outTrackId,
                chatId,
                chatKind: meta.chatKind,
                header: senderHeader(message),
              };
              activeStreams.set(streamId, state);
            } catch (error) {
              if (
                error instanceof ChannelError &&
                (error.failure === "unsupported" ||
                  error.failure === "permission_missing" ||
                  error.failure === "internal")
              ) {
                aiCardSupported = false;
                return { supported: false };
              }
              throw error;
            }
          }

          try {
            await authedCall(
              "PUT",
              "/v1.0/card/streaming",
              {
                outTrackId: state.outTrackId,
                guid: randomUUID(),
                key: "content",
                content: message.markdown,
                isFull: true,
                isFinalize: false,
                isError: false,
              },
              reqSignal,
            );
            // Omit messageId while streaming so ReplyDelivery keeps calling stream() until finishStream().
            return { supported: true };
          } catch (error) {
            activeStreams.delete(streamId);
            if (
              error instanceof ChannelError &&
              (error.failure === "unsupported" ||
                error.failure === "permission_missing" ||
                error.failure === "internal")
            ) {
              aiCardSupported = false;
              return { supported: false };
            }
            throw error;
          }
        },

        async finishStream(chatId, streamId, message, finishSignal) {
          const reqSignal = AbortSignal.any([signal, finishSignal]);
          const state = activeStreams.get(streamId);
          activeStreams.delete(streamId);
          if (!state) return result.send(chatId, message, finishSignal);
          try {
            await authedCall(
              "PUT",
              "/v1.0/card/streaming",
              {
                outTrackId: state.outTrackId,
                guid: randomUUID(),
                key: "content",
                content: message.markdown,
                isFull: true,
                isFinalize: true,
                isError: false,
              },
              reqSignal,
            );
            rememberBounded(
              cardMeta,
              state.outTrackId,
              {
                chatId: state.chatId,
                chatKind: state.chatKind,
                header: state.header,
                kind: "reply",
              },
              MAX_CARD_META,
            );
            return state.outTrackId;
          } catch {
            // If finalizing the card fails, fall back to a regular reply so the user still gets the answer.
            return result.send(chatId, message, finishSignal);
          }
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
