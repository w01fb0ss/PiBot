import type { ChannelCredentials, ChannelFailure, ChannelPlatform } from "@pibot/channels-contract";

/**
 * Declares what a platform adapter natively supports so the shared brain core can adapt streaming,
 * identity labels, topics, buttons, and `@` suggestions without platform-specific branches.
 */
export interface ChannelAdapterCapabilities {
  /** Native streaming mode; falls back to send + edit when unavailable at runtime. */
  streaming: "draft" | "card" | "stream" | "edit" | "none";
  /** Supports topics or threads inside a chat (Telegram topics, Feishu topics, Slack/Discord threads). */
  topics: boolean;
  /** Supports interactive card buttons. */
  buttons: boolean;
  /** How per-message Bot identity is presented on the platform. */
  identityPerMessage: "card_header" | "customize" | "webhook" | "prefix";
  /** Native `@` / slash candidate mechanism. */
  suggestions: "inline" | "autocomplete" | "modal" | "card_menu" | "none";
  /** Supports group chats or channels. */
  groups: boolean;
}

export type InboundAttachmentErrorCode =
  | "too_large"
  | "permission_missing"
  | "download_failed"
  | "decrypt_failed";

/** Fixed error thrown by an adapter's inbound downloader (never contains URLs or tokens). */
export class InboundAttachmentError extends Error {
  constructor(readonly code: InboundAttachmentErrorCode) {
    super(`inbound_attachment_${code}`);
    this.name = "InboundAttachmentError";
  }
}

/**
 * Lazy descriptor for one inbound image or file attached to a messaging-app message.
 * `download()` is invoked only after access control, dedup and routing succeed, so strangers and
 * unaddressed group chatter never trigger network downloads.
 */
export interface InboundAttachment {
  /** Platform hint ("image" for photos, "file" for documents/audio/video); content sniffing decides final kind. */
  hintKind: "image" | "file";
  /** Raw filename reported by the platform, if any (sanitized before storage). */
  name?: string;
  /** Approximate size in bytes reported by the platform, if any (checked before downloading). */
  size?: number;
  /** Downloads raw bytes through `options.fetch` with timeout and `AbortSignal`. */
  download(
    signal: AbortSignal,
    maxBytes: number,
  ): Promise<{ bytes: Uint8Array; filename?: string }>;
}

/** A message someone sent where Pi can see it (text and/or inbound images and files). */
export interface InboundMessage {
  chatId: string;
  chatKind: "dm" | "group";
  chatTitle: string;
  messageId: string;
  /** Platform topic / thread inside the chat, '' for none. */
  topic: string;
  sender: { id: string; name: string; isBot: boolean };
  /** Without the leading @Pi mention, trimmed. */
  text: string;
  /** Addressed to Pi: a private chat, @Pi, a reply to Pi, or a command. */
  addressed: boolean;
  /** Platform message id this one quotes, if any. */
  replyTo?: string;
  /** `/name args` (platform commands; the name lower-cased without @bot suffix). */
  command?: { name: string; args: string };
  /** Structured mention names extracted by the platform, if available. */
  mentionNames?: string[];
  /** Lazy inbound images and files attached to this message, if any. */
  attachments?: InboundAttachment[];
  /** Opaque per-message platform routing fields (e.g. reply tokens); never logged or stored. */
  rawMeta?: Record<string, string>;
}

/** Someone pressed a button on a card Pi sent. */
export interface ActionPress {
  chatId: string;
  chatKind: "dm" | "group";
  messageId: string;
  /** Platform interaction ID; distinct for each press, stable across event retries. */
  eventId?: string;
  topic?: string;
  sender: { id: string; name: string };
  data: string;
  /** Closes the platform's spinner; `text` is shown briefly to the presser only. */
  ack(text?: string): Promise<void>;
}

/** A person is typing an `@` or slash query on a platform that supports live candidate lists. */
export interface SuggestionQuery {
  sender: { id: string; name: string };
  query: string;
  chatKind?: "dm" | "group";
  chatId?: string;
}

export interface SuggestionItem {
  id: string;
  kind: "bot" | "group";
  name: string;
  alias?: string;
  description?: string;
  /** Text inserted or submitted when the person picks this item (e.g. `BotName `). */
  insertText: string;
}

export interface OutboundButton {
  label: string;
  /** At most 60 bytes (Telegram's callback limit is 64). */
  data: string;
}

export interface OutboundSender {
  botId?: string;
  name: string;
  isPi?: boolean;
}

export interface OutboundCardMeta {
  kind: "reply" | "approval" | "notice" | "picker";
  title?: string;
  status?: "pending" | "resolved" | "info";
}

export interface OutboundMessage {
  /** Markdown as Bots write it; adapters convert to what the platform shows. */
  markdown: string;
  /** Shown before the text or in a card header (which Bot is speaking). */
  label?: string;
  /** Structured Bot identity for platforms that customize sender name or card headers. */
  sender?: OutboundSender;
  /** Optional card hint for platforms with native interactive cards (Feishu, DingTalk, WeCom). */
  card?: OutboundCardMeta;
  buttons?: OutboundButton[][];
  replyTo?: string;
  topic?: string;
}

/** One image or file a Bot's reply carried (its own attachments, never an arbitrary local path). */
export interface OutboundFile {
  kind: "image" | "file";
  name: string;
  mimeType: string;
  /** Backed by a plain ArrayBuffer so it can go straight into a Blob for upload. */
  data: Uint8Array<ArrayBuffer>;
  label?: string;
  sender?: OutboundSender;
  replyTo?: string;
  topic?: string;
}

export interface ChannelHandlers {
  /** Resolves once the service has accepted the update, so a polled adapter can checkpoint it. */
  message(message: InboundMessage): void | Promise<void>;
  action(press: ActionPress): void | Promise<void>;
  /** Returns Bots and groups this sender may reach, filtered by `query`. */
  suggest?(query: SuggestionQuery): Promise<SuggestionItem[]>;
  /** Resolve the platform DM for menu events that carry a user ID but not a chat ID. */
  privateChatId?(senderId: string): string | undefined;
  language?(): "zh" | "en";
  /** Connected, or a failure the person needs to see; adapters keep retrying transient ones. */
  status(state: { connected: true } | { connected: false; failure: ChannelFailure }): void;
  /** Persist so a restart resumes after the last handled update instead of replaying. */
  cursor(cursor: string): void;
}

export interface ChannelAdapterOptions {
  fetch: typeof fetch;
  signal: AbortSignal;
  cursor: string | null;
  /** Platform identity that owns the saved cursor, if it was previously verified. */
  platformAccountId?: string | null;
  /** Manual proxy URL from network settings, for adapters using WebSocket or platform SDKs. */
  proxyUrl?: string;
  /** API base URL override for local fake-server tests; never set in production. */
  apiBaseUrl?: string;
}

export interface ChannelConnection {
  readonly platform: ChannelPlatform;
  /** The platform's own name for Pi's bot, e.g. "@pibot_lin_bot". */
  readonly label: string | null;
  readonly platformAccountId?: string;
  /** For a polled adapter that waits for the service to bind its identity and cursor. */
  start?(): void;
  /** Longest text one message holds; longer replies are split. */
  readonly maxText: number;
  readonly capabilities: ChannelAdapterCapabilities;
  /** Optional platform directory lookup. Failure leaves the last known display name unchanged. */
  resolvePersonName?(id: string, signal: AbortSignal): Promise<string | undefined>;
  /** Platform message id of what was sent. */
  send(chatId: string, message: OutboundMessage, signal: AbortSignal): Promise<string>;
  /** Replaces an earlier message (streaming edits, resolved approval cards). */
  edit(
    chatId: string,
    messageId: string,
    message: OutboundMessage,
    signal: AbortSignal,
  ): Promise<void>;
  /**
   * Native incremental stream update (Telegram `sendMessageDraft`, WeCom `replyStream`, DingTalk
   * AI card stream, Feishu card update). Return `{ supported: false }` to fall back to send+edit.
   */
  stream?(
    chatId: string,
    streamId: string,
    message: OutboundMessage,
    signal: AbortSignal,
  ): Promise<{ supported: boolean; messageId?: string }>;
  /** Finalizes a native stream and returns the committed platform message id. */
  finishStream?(
    chatId: string,
    streamId: string,
    message: OutboundMessage,
    signal: AbortSignal,
  ): Promise<string>;
  /**
   * Uploads one image or file and returns the platform message id. Absent when the adapter cannot
   * upload; the reply then says the file stays in Pi Bot.
   */
  sendFile?(chatId: string, file: OutboundFile, signal: AbortSignal): Promise<string>;
  /** Largest upload a bot may send on this platform, in bytes. */
  readonly maxFileBytes?: number;
  /** Creates a platform topic/thread when the chat supports it; returns null when unsupported. */
  createTopic?(chatId: string, title: string, signal: AbortSignal): Promise<string | null>;
  /** Shows "typing…" where the platform has it; best effort. */
  typing?(chatId: string, topic: string): void;
  /** The `/` menu: reserved and current Bot commands, scoped where the platform supports it. */
  setCommands?(
    commands: { name: string; description: string }[],
    signal: AbortSignal,
    scope?: { chatId: string; chatKind: "dm" | "group"; senderId: string },
  ): Promise<void>;
  close(): Promise<void>;
}

export interface ChannelAdapter {
  readonly platform: ChannelPlatform;
  readonly capabilities: ChannelAdapterCapabilities;
  /** Verifies replacement credentials without consuming inbound events. */
  probe?(
    credentials: ChannelCredentials,
    options: ChannelAdapterOptions,
  ): Promise<Pick<ChannelConnection, "label" | "platformAccountId">>;
  /** Validates credentials; starts receiving immediately unless the connection exposes start(). */
  connect(
    credentials: ChannelCredentials,
    handlers: ChannelHandlers,
    options: ChannelAdapterOptions,
  ): Promise<ChannelConnection>;
}

/** Fixed failure codes only: a platform's own error text can echo tokens or addresses. */
export class ChannelError extends Error {
  constructor(
    readonly failure: ChannelFailure,
    /** Seconds the platform asked us to wait (rate limits). */
    readonly retryAfter?: number,
  ) {
    super(`channel_${failure}`);
  }
}
