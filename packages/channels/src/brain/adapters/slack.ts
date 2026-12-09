import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { plainCardMarkdown } from "../switch-card.ts";
import { filenameFromContentDisposition, readBoundedBytes } from "./download-bytes.ts";
import { personNameResolver } from "./person-names.ts";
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

const DEFAULT_API = "https://slack.com";
const REQUEST_TIMEOUT_MS = 20_000;
const UPLOAD_TIMEOUT_MS = 120_000;
// Slack accepts files up to 1 GB; past this a reply's file would hold a delivery for minutes, so the
// person gets the "stays in Pi Bot" notice instead.
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
const CONNECT_WS_TIMEOUT_MS = 15_000;
const DEFAULT_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 60_000;
const MAX_TEXT = 3800;
const MAX_DOWNLOAD_REDIRECTS = 3;
const MODAL_CALLBACK_ID = "pibot_ask_modal";
const WHO_BLOCK_ID = "pibot_who_block";
const WHO_ACTION_ID = "pibot_who_select";
const MSG_BLOCK_ID = "pibot_msg_block";
const MSG_ACTION_ID = "pibot_msg_input";

export const SLACK_CAPABILITIES: ChannelAdapterCapabilities = {
  streaming: "edit",
  topics: true,
  buttons: true,
  identityPerMessage: "customize",
  suggestions: "modal",
  groups: true,
};

export interface SlackAdapterConfig {
  /** Overrides the Slack Web API origin for local fake-server tests; defaults to slack.com. */
  apiBaseUrl?: string;
  /** Initial reconnect backoff in milliseconds; defaults to 1000. */
  initialBackoffMs?: number;
}

const SlackBaseResponseSchema = z
  .object({
    ok: z.boolean(),
    error: z.string().optional(),
  })
  .passthrough();

const AuthTestSchema = SlackBaseResponseSchema.extend({
  user_id: z.string().optional(),
  bot_id: z.string().optional(),
  user: z.string().optional(),
  team: z.string().optional(),
});

const ConnectionsOpenSchema = SlackBaseResponseSchema.extend({
  url: z.string().min(1).optional(),
});

const PostMessageSchema = SlackBaseResponseSchema.extend({
  ts: z.string().optional(),
  channel: z.string().optional(),
});

const UploadUrlSchema = SlackBaseResponseSchema.extend({
  upload_url: z.url({ protocol: /^https?$/ }),
  file_id: z.string().min(1),
});

const FileShareSchema = z.array(z.object({ ts: z.string().optional() }).passthrough());

const CompleteUploadSchema = SlackBaseResponseSchema.extend({
  files: z
    .array(
      z
        .object({
          id: z.string(),
          shares: z
            .object({
              public: z.record(z.string(), FileShareSchema).optional(),
              private: z.record(z.string(), FileShareSchema).optional(),
            })
            .passthrough()
            .optional(),
        })
        .passthrough(),
    )
    .optional(),
});

const UserInfoSchema = SlackBaseResponseSchema.extend({
  user: z
    .object({
      id: z.string(),
      name: z.string().optional(),
      real_name: z.string().optional(),
      profile: z
        .object({
          display_name: z.string().optional(),
          real_name: z.string().optional(),
        })
        .passthrough()
        .optional(),
    })
    .passthrough()
    .optional(),
});

const SocketEnvelopeSchema = z
  .object({
    envelope_id: z.string().optional(),
    type: z.string(),
    payload: z.unknown().optional(),
    reason: z.string().optional(),
    accepts_response_payload: z.boolean().optional(),
  })
  .passthrough();

const SlackInboundFileSchema = z
  .object({
    id: z.string().optional(),
    name: z.string().optional(),
    title: z.string().optional(),
    size: z.number().optional(),
    mimetype: z.string().optional(),
    url_private_download: z.string().optional(),
    url_private: z.string().optional(),
  })
  .passthrough();

const SlackEventPayloadSchema = z
  .object({
    event: z
      .object({
        type: z.string(),
        subtype: z.string().optional(),
        channel: z.string().optional(),
        channel_type: z.string().optional(),
        user: z.string().optional(),
        bot_id: z.string().optional(),
        text: z.string().optional(),
        ts: z.string().optional(),
        thread_ts: z.string().optional(),
        files: z.array(SlackInboundFileSchema).optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

const SlashCommandPayloadSchema = z
  .object({
    command: z.string().optional(),
    text: z.string().optional(),
    trigger_id: z.string().optional(),
    channel_id: z.string().optional(),
    channel_name: z.string().optional(),
    user_id: z.string().optional(),
    user_name: z.string().optional(),
  })
  .passthrough();

const InteractiveBaseSchema = z
  .object({
    type: z.string(),
    user: z
      .object({
        id: z.string(),
        name: z.string().optional(),
        username: z.string().optional(),
      })
      .passthrough()
      .optional(),
    channel: z
      .object({
        id: z.string(),
        name: z.string().optional(),
        is_im: z.boolean().optional(),
      })
      .passthrough()
      .optional(),
    container: z
      .object({
        channel_id: z.string().optional(),
        message_ts: z.string().optional(),
        thread_ts: z.string().optional(),
      })
      .passthrough()
      .optional(),
    message: z
      .object({
        ts: z.string().optional(),
        thread_ts: z.string().optional(),
      })
      .passthrough()
      .optional(),
    action_id: z.string().optional(),
    value: z.string().optional(),
    actions: z
      .array(
        z
          .object({
            action_id: z.string().optional(),
            value: z.string().optional(),
            action_ts: z.string().optional(),
          })
          .passthrough(),
      )
      .optional(),
    view: z
      .object({
        id: z.string().optional(),
        callback_id: z.string().optional(),
        private_metadata: z.string().optional(),
        state: z
          .object({
            values: z.record(
              z.string(),
              z.record(
                z.string(),
                z
                  .object({
                    value: z.string().nullable().optional(),
                    selected_option: z
                      .object({ value: z.string().optional() })
                      .passthrough()
                      .nullable()
                      .optional(),
                  })
                  .passthrough(),
              ),
            ),
          })
          .passthrough()
          .optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

const ModalMetaSchema = z.object({
  channelId: z.string().min(1),
  chatKind: z.enum(["dm", "group"]),
  channelName: z.string().optional(),
});

function senderLabel(message: Pick<OutboundMessage, "label" | "sender">): string | undefined {
  const name = message.sender?.name ?? message.label;
  return name?.trim() ? name.trim() : undefined;
}

function escapeMrkdwn(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function formatInlineMrkdwn(text: string): string {
  const codes: string[] = [];
  let out = text.replace(/`([^`\n]+)`/g, (_, code: string) => {
    codes.push(`\`${code}\``);
    return `\uE000${codes.length - 1}\uE000`;
  });
  const links: string[] = [];
  out = out.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label: string, url: string) => {
    links.push(`<${url}|${escapeMrkdwn(label)}>`);
    return `\uE001${links.length - 1}\uE001`;
  });
  out = escapeMrkdwn(out)
    .replace(/\*\*([^*\n]+)\*\*/g, "*$1*")
    .replace(/__([^_\n]+)__/g, "*$1*")
    .replace(/~~([^~\n]+)~~/g, "~$1~");
  return out
    .replace(/\uE001(\d+)\uE001/g, (_, i: string) => links[Number(i)] ?? "")
    .replace(/\uE000(\d+)\uE000/g, (_, i: string) => codes[Number(i)] ?? "");
}

/** Converts standard Markdown into Slack mrkdwn while preserving fenced code blocks. */
function markdownToSlackMrkdwn(markdown: string): string {
  const out: string[] = [];
  const lines = markdown.replaceAll("\r\n", "\n").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    if (/^\s*```/.test(line)) {
      out.push("```");
      while (++i < lines.length && !/^\s*```\s*$/.test(lines[i] as string)) {
        out.push(lines[i] as string);
      }
      out.push("```");
      continue;
    }
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    if (heading) {
      out.push(`*${formatInlineMrkdwn(heading[1] as string)}*`);
      continue;
    }
    const bullet = /^(\s*)[-*+]\s+(.*)$/.exec(line);
    if (bullet) {
      out.push(`${bullet[1]}• ${formatInlineMrkdwn(bullet[2] as string)}`);
      continue;
    }
    out.push(formatInlineMrkdwn(line));
  }
  return out.join("\n");
}

function mapSlackError(
  status: number,
  slackError: string | undefined,
  retryAfterHeader?: string | null,
): ChannelError {
  const retryAfter = retryAfterHeader ? Number(retryAfterHeader) : undefined;
  if (status === 429 || slackError === "ratelimited") {
    return new ChannelError(
      "rate_limited",
      Number.isFinite(retryAfter) && (retryAfter ?? 0) > 0 ? retryAfter : undefined,
    );
  }
  if (
    status === 401 ||
    slackError === "invalid_auth" ||
    slackError === "not_authed" ||
    slackError === "token_revoked" ||
    slackError === "token_expired" ||
    slackError === "account_inactive" ||
    slackError === "invalid_app_token"
  ) {
    return new ChannelError("credentials_invalid");
  }
  if (
    status === 403 ||
    slackError === "missing_scope" ||
    slackError === "not_allowed_token_type" ||
    slackError === "not_in_channel"
  ) {
    return new ChannelError("permission_missing");
  }
  if (
    status >= 500 ||
    slackError === "service_unavailable" ||
    slackError === "fatal_error" ||
    slackError === "internal_error"
  ) {
    return new ChannelError("platform_unavailable");
  }
  return new ChannelError("internal");
}

function isCustomizeRejected(errorCode: string | undefined): boolean {
  return (
    errorCode === "missing_scope" ||
    errorCode === "not_allowed_token_type" ||
    errorCode === "cannot_customize" ||
    errorCode === "invalid_arguments"
  );
}

function buildSlackBlocks(
  mrkdwnText: string,
  buttons: OutboundButton[][] | undefined,
  forceBlocks: boolean,
): unknown[] | undefined {
  if (!forceBlocks && buttons === undefined) return undefined;
  const blocks: unknown[] = [];
  // Slack section text max is 3000 characters.
  let rest = mrkdwnText;
  while (rest.length > 0) {
    blocks.push({
      type: "section",
      text: { type: "mrkdwn", text: rest.slice(0, 2950) },
    });
    rest = rest.slice(2950);
  }
  if (buttons?.length) {
    for (const [rowIndex, row] of buttons.entries()) {
      if (!row.length) continue;
      blocks.push({
        type: "actions",
        elements: row.slice(0, 5).map((button, buttonIndex) => ({
          type: "button",
          action_id: `pibot_btn_${rowIndex}_${buttonIndex}`,
          text: { type: "plain_text", text: button.label.slice(0, 75), emoji: true },
          value: button.data,
          ...(button.data.endsWith(":d")
            ? { style: "danger" }
            : button.data.endsWith(":o")
              ? { style: "primary" }
              : {}),
        })),
      });
    }
  }
  return blocks;
}

function buildModalView(meta: z.infer<typeof ModalMetaSchema>, initialText?: string) {
  return {
    type: "modal",
    callback_id: MODAL_CALLBACK_ID,
    private_metadata: JSON.stringify(meta),
    title: { type: "plain_text", text: "Pi Bot" },
    submit: { type: "plain_text", text: "Send" },
    close: { type: "plain_text", text: "Cancel" },
    blocks: [
      {
        type: "input",
        block_id: WHO_BLOCK_ID,
        optional: true,
        label: { type: "plain_text", text: "找谁 / Who to reach" },
        element: {
          type: "external_select",
          action_id: WHO_ACTION_ID,
          min_query_length: 0,
          placeholder: { type: "plain_text", text: "Pi / Bot / Group" },
        },
      },
      {
        type: "input",
        block_id: MSG_BLOCK_ID,
        label: { type: "plain_text", text: "消息 / Message" },
        element: {
          type: "plain_text_input",
          action_id: MSG_ACTION_ID,
          multiline: true,
          ...(initialText ? { initial_value: initialText } : {}),
        },
      },
    ],
  };
}

function buildSuggestionOptions(items: SuggestionItem[]) {
  return items.slice(0, 100).map((item) => ({
    text: {
      type: "plain_text",
      text: (item.description ? `${item.name} — ${item.description}` : item.name).slice(0, 75),
    },
    value: item.insertText.trim().slice(0, 75),
  }));
}

function stripBotMention(text: string, botUserId: string): string {
  const escaped = botUserId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(`<@${escaped}>`, "g"), "").trim();
}

function isAllowedDownloadUrl(parsed: URL, allowedTestOrigin: string | null): boolean {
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

function parseAllowedDownloadUrl(rawUrl: string, allowedTestOrigin: string | null): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  return isAllowedDownloadUrl(parsed, allowedTestOrigin) ? parsed : null;
}

function inferAttachmentHintKind(filename?: string, mimeType?: string): "image" | "file" {
  const ct = mimeType?.toLowerCase() ?? "";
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

export function slackAdapter(config: SlackAdapterConfig = {}): ChannelAdapter {
  const initialBackoffMs = config.initialBackoffMs ?? DEFAULT_BACKOFF_MS;

  return {
    platform: "slack",
    capabilities: SLACK_CAPABILITIES,
    async connect(credentials, handlers, options) {
      if (credentials.platform !== "slack") throw new ChannelError("internal");
      const { botToken, appToken } = credentials;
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

      let customizeSupported = true;
      let activeWs: WebSocket | undefined;

      const callRaw = async (
        method: string,
        body: Record<string, unknown> | URLSearchParams,
        token: string,
        reqSignal: AbortSignal,
        timeoutMs = REQUEST_TIMEOUT_MS,
      ) => {
        let response: Response;
        try {
          response = await options.fetch(`${apiBase}/api/${method}`, {
            method: "POST",
            headers: {
              // Some methods (files.getUploadURLExternal) only read form-encoded arguments.
              "content-type":
                body instanceof URLSearchParams
                  ? "application/x-www-form-urlencoded"
                  : "application/json; charset=utf-8",
              authorization: `Bearer ${token}`,
            },
            body: body instanceof URLSearchParams ? body : JSON.stringify(body),
            signal: AbortSignal.any([reqSignal, AbortSignal.timeout(timeoutMs)]),
          });
        } catch (error) {
          if (reqSignal.aborted) throw error;
          throw new ChannelError("network_unreachable");
        }
        const json = await response.json().catch(() => null);
        const parsed = SlackBaseResponseSchema.safeParse(json);
        return {
          status: response.status,
          retryAfter: response.headers.get("retry-after"),
          ok: response.ok && parsed.success && parsed.data.ok,
          error: parsed.success ? parsed.data.error : undefined,
          data: json,
        };
      };

      const callBot = async (
        method: string,
        body: Record<string, unknown> | URLSearchParams,
        reqSignal: AbortSignal,
        timeoutMs = REQUEST_TIMEOUT_MS,
      ) => {
        const res = await callRaw(method, body, botToken, reqSignal, timeoutMs);
        if (!res.ok) throw mapSlackError(res.status, res.error, res.retryAfter);
        return res.data;
      };

      const openSocketUrl = async (reqSignal: AbortSignal): Promise<string> => {
        const res = await callRaw("apps.connections.open", {}, appToken, reqSignal);
        if (!res.ok) throw mapSlackError(res.status, res.error, res.retryAfter);
        const parsed = ConnectionsOpenSchema.safeParse(res.data);
        if (!parsed.success || !parsed.data.url) throw new ChannelError("platform_unavailable");
        return parsed.data.url;
      };

      const resolvePersonName = personNameResolver(signal, async (id, lookupSignal) => {
        const raw = await callBot("users.info", { user: id }, lookupSignal);
        const parsed = UserInfoSchema.safeParse(raw);
        const user = parsed.success ? parsed.data.user : undefined;
        if (user?.id !== id) return undefined;
        return [
          user.profile?.display_name,
          user.profile?.real_name,
          user.real_name,
          user.name,
        ].find((name) => name?.trim());
      });
      const resolveUserName = async (id: string) => (await resolvePersonName(id, signal)) ?? id;

      // Validate bot token first so invalid xoxb tokens report credentials_invalid clearly.
      const authRaw = await callBot("auth.test", {}, signal);
      const auth = AuthTestSchema.parse(authRaw);
      const botUserId = auth.user_id ?? "";
      const botId = auth.bot_id ?? "";
      const label = auth.user?.trim() || null;

      const sendEnvelopeAck = (
        ws: WebSocket,
        envelopeId: string | undefined,
        payload?: Record<string, unknown>,
      ) => {
        if (!envelopeId || ws.readyState !== WebSocket.OPEN) return;
        ws.send(JSON.stringify({ envelope_id: envelopeId, ...(payload ? { payload } : {}) }));
      };

      const buildInboundAttachments = (
        files: z.infer<typeof SlackInboundFileSchema>[] | undefined,
      ): InboundAttachment[] => {
        if (!files?.length) return [];
        const list: InboundAttachment[] = [];
        for (const file of files) {
          const downloadUrl = file.url_private_download || file.url_private;
          if (!downloadUrl) continue;
          const name = file.name || file.title || undefined;
          list.push({
            hintKind: inferAttachmentHintKind(name, file.mimetype),
            ...(name ? { name } : {}),
            ...(file.size !== undefined ? { size: file.size } : {}),
            async download(downloadSignal, maxBytes) {
              const reqSignal = AbortSignal.any([signal, downloadSignal]);
              reqSignal.throwIfAborted();
              const initialUrl = parseAllowedDownloadUrl(downloadUrl, allowedTestOrigin);
              if (!initialUrl) throw new InboundAttachmentError("download_failed");

              let currentUrl = initialUrl;
              let sendAuth = true;
              let res: Response;
              for (let redirects = 0; ; redirects++) {
                let nextRes: Response;
                try {
                  nextRes = await options.fetch(currentUrl.toString(), {
                    method: "GET",
                    headers: sendAuth ? { authorization: `Bearer ${botToken}` } : {},
                    redirect: "manual",
                    signal: reqSignal,
                  });
                } catch (error) {
                  if (reqSignal.aborted) throw error;
                  throw new InboundAttachmentError("download_failed");
                }
                if (nextRes.status >= 300 && nextRes.status < 400) {
                  const location = nextRes.headers.get("location");
                  await nextRes.body?.cancel().catch(() => undefined);
                  if (!location || redirects >= MAX_DOWNLOAD_REDIRECTS) {
                    throw new InboundAttachmentError("download_failed");
                  }
                  let resolved: URL;
                  try {
                    resolved = new URL(location, currentUrl);
                  } catch {
                    throw new InboundAttachmentError("download_failed");
                  }
                  if (!isAllowedDownloadUrl(resolved, allowedTestOrigin)) {
                    throw new InboundAttachmentError("download_failed");
                  }
                  // Strip Authorization on cross-host redirects so the bot token never leaks.
                  if (
                    resolved.hostname.toLowerCase() !== initialUrl.hostname.toLowerCase() ||
                    resolved.protocol !== initialUrl.protocol
                  ) {
                    sendAuth = false;
                  }
                  currentUrl = resolved;
                  continue;
                }
                res = nextRes;
                break;
              }

              if (res.status === 401 || res.status === 403) {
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
              // Slack serves an HTML login page when the app lacks the `files:read` scope.
              const contentType =
                res.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
              if (contentType === "text/html") {
                await res.body?.cancel().catch(() => undefined);
                throw new InboundAttachmentError("permission_missing");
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
                name ?? filenameFromContentDisposition(res.headers.get("content-disposition"));
              return { bytes, ...(filename ? { filename } : {}) };
            },
          });
        }
        return list;
      };

      const handleEvent = async (payload: unknown) => {
        const parsed = SlackEventPayloadSchema.safeParse(payload);
        if (!parsed.success || !parsed.data.event) return;
        const event = parsed.data.event;
        if (event.type !== "message" && event.type !== "app_mention") return;
        if (!event.channel || !event.user || !event.ts) return;
        if (event.bot_id || (botId && event.bot_id === botId) || event.user === botUserId) return;
        if (
          event.type === "message" &&
          event.subtype &&
          event.subtype !== "thread_broadcast" &&
          event.subtype !== "file_share"
        ) {
          return;
        }

        const rawText = event.text ?? "";
        const attachments = buildInboundAttachments(event.files);
        if (!rawText && attachments.length === 0) return;

        const dm = event.channel_type === "im" || event.channel.startsWith("D");
        const mentionsBot = Boolean(botUserId && rawText.includes(`<@${botUserId}>`));
        const addressed = dm || event.type === "app_mention" || mentionsBot;
        const text = botUserId ? stripBotMention(rawText, botUserId) : rawText.trim();
        if (!text && attachments.length === 0) return;

        const senderName = await resolveUserName(event.user);
        if (signal.aborted) return;
        const topic = event.thread_ts && event.thread_ts !== event.ts ? event.thread_ts : "";

        const inbound: InboundMessage = {
          chatId: event.channel,
          chatKind: dm ? "dm" : "group",
          chatTitle: dm ? senderName : event.channel,
          messageId: event.ts,
          topic,
          sender: { id: event.user, name: senderName, isBot: false },
          text,
          addressed,
          ...(attachments.length > 0 ? { attachments } : {}),
        };
        handlers.message(inbound);
      };

      const handleSlashCommand = async (payload: unknown) => {
        const parsed = SlashCommandPayloadSchema.safeParse(payload);
        if (!parsed.success) return;
        const cmd = parsed.data;
        if (!cmd.trigger_id || !cmd.channel_id) return;
        const chatKind: "dm" | "group" =
          cmd.channel_id.startsWith("D") || cmd.channel_name === "directmessage" ? "dm" : "group";
        const meta: z.infer<typeof ModalMetaSchema> = {
          channelId: cmd.channel_id,
          chatKind,
          ...(cmd.channel_name ? { channelName: cmd.channel_name } : {}),
        };
        await callBot(
          "views.open",
          {
            trigger_id: cmd.trigger_id,
            view: buildModalView(meta, cmd.text?.trim() || undefined),
          },
          signal,
        ).catch(() => {
          // Trigger IDs expire after 3 seconds; failures do not affect the Socket Mode link.
        });
      };

      const handleInteractive = async (
        ws: WebSocket,
        envelopeId: string | undefined,
        payload: unknown,
      ) => {
        const parsed = InteractiveBaseSchema.safeParse(payload);
        if (!parsed.success) {
          sendEnvelopeAck(ws, envelopeId);
          return;
        }
        const ix = parsed.data;
        const userId = ix.user?.id ?? "";

        if (ix.type === "block_suggestion") {
          let optionsList: ReturnType<typeof buildSuggestionOptions> = [];
          if (handlers.suggest && userId) {
            try {
              const userName = await resolveUserName(userId);
              const items = await handlers.suggest({
                sender: { id: userId, name: userName },
                query: ix.value ?? "",
              });
              optionsList = buildSuggestionOptions(items);
            } catch {
              optionsList = [];
            }
          }
          sendEnvelopeAck(ws, envelopeId, { options: optionsList });
          return;
        }

        // All other interactive payloads ACK immediately before running side effects.
        sendEnvelopeAck(ws, envelopeId);

        if (ix.type === "view_submission") {
          if (ix.view?.callback_id !== MODAL_CALLBACK_ID || !userId) return;
          let metaRaw: unknown;
          try {
            metaRaw = ix.view.private_metadata ? JSON.parse(ix.view.private_metadata) : null;
          } catch {
            metaRaw = null;
          }
          const metaParsed = ModalMetaSchema.safeParse(metaRaw);
          if (!metaParsed.success) return;
          const values = ix.view.state?.values ?? {};
          const selected =
            values[WHO_BLOCK_ID]?.[WHO_ACTION_ID]?.selected_option?.value?.trim() ?? "";
          const body = values[MSG_BLOCK_ID]?.[MSG_ACTION_ID]?.value?.trim() ?? "";
          const combined = `${selected} ${body}`.trim();
          if (!combined) return;
          const userName = await resolveUserName(userId);
          if (signal.aborted) return;
          handlers.message({
            chatId: metaParsed.data.channelId,
            chatKind: metaParsed.data.chatKind,
            chatTitle:
              metaParsed.data.chatKind === "dm"
                ? userName
                : metaParsed.data.channelName || metaParsed.data.channelId,
            messageId: `action:modal:${envelopeId ?? ix.view.id ?? randomUUID()}`,
            topic: "",
            sender: { id: userId, name: userName, isBot: false },
            text: combined,
            addressed: true,
          });
          return;
        }

        if (ix.type === "block_actions") {
          const action = ix.actions?.[0];
          const data = action?.value ?? action?.action_id;
          const chatId = ix.channel?.id ?? ix.container?.channel_id;
          const messageId = ix.message?.ts ?? ix.container?.message_ts;
          if (!data || !chatId || !messageId || !userId) return;
          const chatKind: "dm" | "group" =
            chatId.startsWith("D") || ix.channel?.is_im ? "dm" : "group";
          const topic = ix.message?.thread_ts ?? ix.container?.thread_ts;
          const eventId = action?.action_ts
            ? `${userId}:${messageId}:${action.action_ts}`
            : envelopeId;
          const userName = await resolveUserName(userId);
          if (signal.aborted) return;
          handlers.action({
            chatId,
            chatKind,
            messageId,
            ...(eventId ? { eventId } : {}),
            ...(topic && topic !== messageId ? { topic } : {}),
            sender: { id: userId, name: userName },
            data,
            ack: async (text) => {
              if (!text) return;
              await callBot(
                "chat.postEphemeral",
                { channel: chatId, user: userId, text },
                signal,
              ).catch(() => {
                // Ephemeral notices are best effort and may be unsupported in some DM contexts.
              });
            },
          });
        }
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
                // Closing an unestablished socket may throw.
              }
              reject(new ChannelError("network_unreachable"));
            }
          }, CONNECT_WS_TIMEOUT_MS);

          const onAbort = () => {
            cleanupInit();
            try {
              ws.close(1000, "closed");
            } catch {
              // Socket may already be closing.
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
            let json: unknown;
            try {
              json = JSON.parse(raw);
            } catch {
              return;
            }
            const parsed = SocketEnvelopeSchema.safeParse(json);
            if (!parsed.success) return;
            const envelope = parsed.data;

            if (envelope.type === "hello") return;
            if (envelope.type === "disconnect") {
              serverRequested = true;
              try {
                ws.close(1000, "reconnect");
              } catch {
                // Already closing.
              }
              return;
            }
            if (envelope.type === "interactive") {
              void handleInteractive(ws, envelope.envelope_id, envelope.payload).catch(() => {
                sendEnvelopeAck(ws, envelope.envelope_id);
              });
              return;
            }

            // Events and slash commands ACK immediately so Slack never retries them.
            sendEnvelopeAck(ws, envelope.envelope_id);
            if (envelope.type === "events_api") {
              void handleEvent(envelope.payload).catch(() => {
                // One malformed event must not disrupt the Socket Mode link.
              });
              return;
            }
            if (envelope.type === "slash_commands") {
              void handleSlashCommand(envelope.payload).catch(() => {
                // Slash command errors stay isolated from the Socket Mode connection.
              });
            }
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
            if (!opened) reject(new ChannelError("network_unreachable"));
            resolveClosed({ serverRequested });
          });
        });
      };

      const initialUrl = await openSocketUrl(signal);
      const initialSocket = await openSocketOnce(initialUrl, signal);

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
            const wsUrl = await openSocketUrl(signal);
            const next = await openSocketOnce(wsUrl, signal);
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

      const buildPostPayload = (
        chatId: string,
        message: OutboundMessage,
        useCustomize: boolean,
      ) => {
        const botName = senderLabel(message);
        const mrkdwn = markdownToSlackMrkdwn(plainCardMarkdown(message));
        const text =
          botName && !useCustomize ? `*【${escapeMrkdwn(botName)}】*\n${mrkdwn}` : mrkdwn;
        const blocks = buildSlackBlocks(
          text,
          message.buttons,
          message.card?.kind === "approval" || message.card?.kind === "picker",
        );
        const threadTs = message.topic || message.replyTo;
        return {
          channel: chatId,
          text,
          unfurl_links: false,
          unfurl_media: false,
          ...(blocks ? { blocks } : {}),
          ...(threadTs ? { thread_ts: threadTs } : {}),
          ...(botName && useCustomize ? { username: botName.slice(0, 80) } : {}),
        };
      };

      /** Slack's external upload flow; `files.upload` is retired. */
      const uploadFile = async (
        chatId: string,
        file: OutboundFile,
        reqSignal: AbortSignal,
      ): Promise<string> => {
        const target = UploadUrlSchema.safeParse(
          await callBot(
            "files.getUploadURLExternal",
            new URLSearchParams({ filename: file.name, length: String(file.data.byteLength) }),
            reqSignal,
          ),
        );
        if (!target.success) throw new ChannelError("platform_unavailable");

        let uploaded: Response;
        try {
          // The upload URL is pre-signed, so the bot token is not sent to it.
          uploaded = await options.fetch(target.data.upload_url, {
            method: "POST",
            headers: { "content-type": "application/octet-stream" },
            body: new Blob([file.data], { type: "application/octet-stream" }),
            signal: AbortSignal.any([reqSignal, AbortSignal.timeout(UPLOAD_TIMEOUT_MS)]),
          });
        } catch (error) {
          if (reqSignal.aborted) throw error;
          throw new ChannelError("network_unreachable");
        }
        // The body is plain text that can echo request details; only the status matters.
        await uploaded.body?.cancel().catch(() => {
          // Releasing an already-consumed body is harmless.
        });
        if (uploaded.status !== 200) {
          throw mapSlackError(uploaded.status, undefined, uploaded.headers.get("retry-after"));
        }

        const label = senderLabel(file);
        const threadTs = file.topic || file.replyTo;
        const done = CompleteUploadSchema.safeParse(
          await callBot(
            "files.completeUploadExternal",
            {
              files: [{ id: target.data.file_id, title: file.name }],
              channel_id: chatId,
              ...(threadTs ? { thread_ts: threadTs } : {}),
              ...(label ? { initial_comment: `*【${escapeMrkdwn(label)}】*` } : {}),
            },
            reqSignal,
            // Completion can wait on Slack finishing the file before it is shared.
            UPLOAD_TIMEOUT_MS,
          ),
        );
        // Slack documents only `files[{id,title}]` in this response and fills `shares` when the
        // share has already been posted; without a message ts the file id still names what was sent.
        const shared = done.success ? done.data.files?.[0]?.shares : undefined;
        const ts = (shared?.public?.[chatId] ?? shared?.private?.[chatId])?.[0]?.ts;
        return ts ?? target.data.file_id;
      };

      const result: ChannelConnection = {
        platform: "slack",
        label,
        maxText: MAX_TEXT,
        capabilities: SLACK_CAPABILITIES,
        resolvePersonName,

        async send(chatId, message, sendSignal) {
          const reqSignal = AbortSignal.any([signal, sendSignal]);
          const botName = senderLabel(message);
          const tryCustomize = Boolean(botName && customizeSupported);
          const first = await callRaw(
            "chat.postMessage",
            buildPostPayload(chatId, message, tryCustomize),
            botToken,
            reqSignal,
          );
          if (first.ok) {
            const parsed = PostMessageSchema.parse(first.data);
            return parsed.ts ?? `slack-${randomUUID()}`;
          }
          if (tryCustomize && isCustomizeRejected(first.error)) {
            customizeSupported = false;
            const fallback = await callBot(
              "chat.postMessage",
              buildPostPayload(chatId, message, false),
              reqSignal,
            );
            const parsed = PostMessageSchema.parse(fallback);
            return parsed.ts ?? `slack-${randomUUID()}`;
          }
          throw mapSlackError(first.status, first.error, first.retryAfter);
        },

        maxFileBytes: MAX_UPLOAD_BYTES,
        async sendFile(chatId, file, fileSignal) {
          return uploadFile(chatId, file, AbortSignal.any([signal, fileSignal]));
        },

        async edit(chatId, messageId, message, editSignal) {
          const reqSignal = AbortSignal.any([signal, editSignal]);
          const botName = senderLabel(message);
          const mrkdwn = markdownToSlackMrkdwn(plainCardMarkdown(message));
          const text =
            botName && !customizeSupported ? `*【${escapeMrkdwn(botName)}】*\n${mrkdwn}` : mrkdwn;
          const blocks = buildSlackBlocks(
            text,
            message.buttons,
            message.card?.kind === "approval" || message.buttons !== undefined,
          );
          const res = await callRaw(
            "chat.update",
            {
              channel: chatId,
              ts: messageId,
              text,
              ...(blocks ? { blocks } : {}),
            },
            botToken,
            reqSignal,
          );
          // Slack returns `cant_update_message` or `message_not_found` for old/immutable messages.
          if (!res.ok && res.error !== "not_in_channel" && res.error !== "cant_update_message") {
            throw mapSlackError(res.status, res.error, res.retryAfter);
          }
        },

        async createTopic(chatId, title, topicSignal) {
          try {
            const sent = await callBot(
              "chat.postMessage",
              { channel: chatId, text: `*${escapeMrkdwn(title.slice(0, 120))}*` },
              AbortSignal.any([signal, topicSignal]),
            );
            const parsed = PostMessageSchema.safeParse(sent);
            return parsed.success && parsed.data.ts ? parsed.data.ts : null;
          } catch {
            return null;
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
