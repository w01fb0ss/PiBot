import { channelsEn, channelsZh } from "@pibot/channels-contract/i18n";
import type { ChannelReplyRoutesRepo, ReplySource } from "../store/index.ts";
import { splitText } from "./adapters/markdown.ts";
import { type ChannelConnection, ChannelError, type OutboundFile } from "./adapters/types.ts";
import type { ChannelKernelEvent, ChannelLog, ChannelRepos } from "./context.ts";
import type { OutboundQueue } from "./outbound.ts";
import { sameTarget } from "./router.ts";

/** One edit or draft update per second keeps well inside every platform's rate limits. */
const EDIT_INTERVAL_MS = 1000;
/** Events of a run whose `chat.send` has not returned yet are held this long. */
const EARLY_MS = 10_000;

/** A reply attachment, loaded only when it is about to be sent. */
export interface ReplyFile {
  kind: "image" | "file";
  name: string;
  mimeType: string;
  size: number;
  read(): Promise<Uint8Array>;
}

type ReplyRoute = NonNullable<ReturnType<ChannelReplyRoutesRepo["resolve"]>>;
interface Bubble {
  messageId: string;
  text: string;
  sent: string[];
  shown: string[];
  drafting: boolean;
  lastDraft?: string;
  timer?: ReturnType<typeof setTimeout>;
  chain: Promise<void>;
}
interface Delivery {
  route: ReplyRoute;
  bubbles: Map<string, Bubble>;
  first: boolean;
}

export class ReplyDelivery {
  private readonly runs = new Map<string, Delivery>();
  private readonly early = new Map<string, { at: number; events: ChannelKernelEvent[] }>();
  constructor(
    private readonly repos: ChannelRepos,
    private readonly connection: (accountId: string) => ChannelConnection | undefined,
    private readonly outbound: OutboundQueue,
    private readonly language: () => "zh" | "en",
    private readonly log: ChannelLog,
    private readonly signal: AbortSignal,
    private readonly onSent?: (info: {
      accountId: string;
      channelConversationId: string;
      botId: string;
      length: number;
    }) => void,
    private readonly onChannelRun?: (runId: string) => void,
    /** The images and files a reply message carries (this round's deliverables). */
    private readonly replyFiles?: (messageId: string) => Promise<ReplyFile[]>,
  ) {}

  trackRequest(userMessageId: string, runId: string, source: ReplySource) {
    this.repos.replyRoutes.bind(userMessageId, runId, source);
    this.onChannelRun?.(runId);
    this.replay();
  }

  /** The committed IM source of a run (including hand-offs and recoveries), if any. */
  routeForRun(runId: string): ReplyRoute | undefined {
    return this.repos.replyRoutes.resolve(runId) ?? undefined;
  }

  /** Admission or a hand-off can finish recording its source after initial chat events. */
  replay() {
    const now = Date.now();
    for (const [runId, held] of this.early) {
      if (now - held.at > EARLY_MS) {
        this.early.delete(runId);
        continue;
      }
      if (!this.deliveryFor(runId)) continue;
      this.early.delete(runId);
      for (const event of held.events) this.handle(event);
    }
  }

  handle(event: ChannelKernelEvent) {
    if (
      event.method !== "chat.delta" &&
      event.method !== "chat.done" &&
      event.method !== "chat.error"
    )
      return;
    const payload = event.payload as {
      runId?: string;
      botId?: string;
      messageId?: string;
      text?: string;
      code?: string;
    };
    if (!payload.runId || !payload.messageId) return;
    const delivery = this.deliveryFor(payload.runId);
    if (!delivery) {
      this.holdEarly(payload.runId, event);
      return;
    }
    this.onChannelRun?.(payload.runId);
    const bubble = this.bubble(delivery, payload.messageId);
    if (event.method === "chat.delta") {
      bubble.text += payload.text ?? "";
      bubble.timer ??= setTimeout(() => {
        bubble.timer = undefined;
        this.flush(delivery, payload.botId ?? "", bubble, false);
      }, EDIT_INTERVAL_MS);
      return;
    }
    if (event.method === "chat.error" && payload.code !== "aborted") {
      const t = this.language() === "zh" ? channelsZh : channelsEn;
      const name = delivery.route.botName ?? "Pi";
      bubble.text += `${bubble.text ? "\n\n" : ""}${t["channels.im.notice.run_failed"].replace("{bot}", name)}`;
    }
    clearTimeout(bubble.timer);
    bubble.timer = undefined;
    this.flush(delivery, payload.botId ?? "", bubble, true);
    if (event.method === "chat.done") this.sendFiles(delivery, payload.botId ?? "", bubble);
    this.runs.delete(payload.runId);
  }

  private deliveryFor(runId: string) {
    const run = this.runs.get(runId);
    if (run) return run;
    const route = this.repos.replyRoutes.resolve(runId);
    if (!route) return;
    const delivery: Delivery = { route, bubbles: new Map(), first: true };
    this.runs.set(runId, delivery);
    return delivery;
  }
  private holdEarly(runId: string, event: ChannelKernelEvent) {
    const now = Date.now();
    for (const [id, held] of this.early) if (now - held.at > EARLY_MS) this.early.delete(id);
    // Only a handful of sends are ever in flight; this bounds memory if one never returns.
    if (this.early.size > 32) return;
    const held = this.early.get(runId) ?? { at: now, events: [] };
    if (held.events.length < 500) held.events.push(event);
    this.early.set(runId, held);
  }
  private bubble(delivery: Delivery, messageId: string) {
    let bubble = delivery.bubbles.get(messageId);
    if (!bubble) {
      bubble = {
        messageId,
        text: "",
        sent: [],
        shown: [],
        drafting: false,
        chain: Promise.resolve(),
      };
      delivery.bubbles.set(messageId, bubble);
      // Keep per-run state bounded if a provider emits many message IDs.
      if (delivery.bubbles.size > 50) {
        const oldest = delivery.bubbles.keys().next().value;
        if (oldest !== undefined) delivery.bubbles.delete(oldest);
      }
    }
    return bubble;
  }
  /** Serialized per bubble and per chat: sends and edits never overtake each other. */
  private flush(delivery: Delivery, botId: string, bubble: Bubble, final: boolean) {
    const chatKey = `${delivery.route.accountId}:${delivery.route.chatId}`;
    bubble.chain = bubble.chain
      .then(async () => {
        if (!this.routeAllowed(delivery.route)) return;
        const connection = this.connection(delivery.route.accountId);
        const trimmed = bubble.text.trim();
        if (!connection || !trimmed) return;
        const label = delivery.route.unlabelledBotId === botId ? undefined : delivery.route.botName;
        const sender = label ? { botId, name: label } : undefined;
        const parts = splitText(trimmed, connection.maxText);

        // Native draft streaming (e.g. Telegram sendMessageDraft) for single-part in-flight updates.
        const streamFn = connection.stream;
        if (!final && parts.length === 1 && !bubble.sent.length && streamFn) {
          const draftText = parts[0] as string;
          if (bubble.lastDraft === draftText) return;
          const draft = await this.outbound.enqueue(chatKey, this.signal, () =>
            streamFn(
              delivery.route.chatId,
              bubble.messageId,
              {
                markdown: draftText,
                ...(label ? { label, sender } : {}),
                ...(delivery.route.topic ? { topic: delivery.route.topic } : {}),
                card: { kind: "reply" },
              },
              this.signal,
            ),
          );
          if (draft.supported) {
            bubble.drafting = true;
            bubble.lastDraft = draftText;
            if (draft.messageId && !bubble.sent[0]) bubble.sent[0] = draft.messageId;
            return;
          }
        }

        for (const [index, part] of parts.entries()) {
          if (bubble.shown[index] === part) continue;
          const message = {
            markdown: part,
            ...(label && index === 0 ? { label, sender } : {}),
            ...(delivery.route.topic ? { topic: delivery.route.topic } : {}),
            card: { kind: "reply" as const },
          };
          const existing = bubble.sent[index];
          if (existing) {
            await this.outbound.enqueue(chatKey, this.signal, () =>
              connection.edit(delivery.route.chatId, existing, message, this.signal),
            );
          } else {
            const quote = delivery.first ? delivery.route.replyTo : undefined;
            delivery.first = false;
            const sendPayload = { ...message, ...(quote ? { replyTo: quote } : {}) };
            const finishFn =
              final && bubble.drafting && index === 0 ? connection.finishStream : undefined;
            const id = await this.outbound.enqueue(chatKey, this.signal, () =>
              finishFn
                ? finishFn(delivery.route.chatId, bubble.messageId, sendPayload, this.signal)
                : connection.send(delivery.route.chatId, sendPayload, this.signal),
            );
            bubble.sent[index] = id;
            bubble.drafting = false;
            this.repos.conversations.recordMessage(delivery.route.channelConversationId, id, {
              direction: "out",
              pibotConversationId: delivery.route.pibotConversationId ?? null,
              runId: null,
              // Quoting any reply of a Bot or group goes back to that target.
              target: delivery.route.target,
            });
            this.onSent?.({
              accountId: delivery.route.accountId,
              channelConversationId: delivery.route.channelConversationId,
              botId,
              length: part.length,
            });
          }
          bubble.shown[index] = part;
        }
      })
      .catch((error: unknown) => {
        // The reply stays in Pi Bot; a failed IM copy is logged with its fixed code only.
        this.log.warn({
          module: "channels.delivery",
          code: error instanceof ChannelError ? error.failure : "internal",
        });
      });
  }

  /**
   * After the reply text: the reply's own images and files, one upload each. A file the platform
   * cannot take (no upload support, over its size limit, refused) becomes one short line saying it
   * stays in Pi Bot, so the person is never left guessing.
   */
  private sendFiles(delivery: Delivery, botId: string, bubble: Bubble) {
    const load = this.replyFiles;
    if (!load) return;
    const chatKey = `${delivery.route.accountId}:${delivery.route.chatId}`;
    bubble.chain = bubble.chain
      .then(async () => {
        const files = await load(bubble.messageId);
        if (!files.length || !this.routeAllowed(delivery.route)) return;
        const connection = this.connection(delivery.route.accountId);
        if (!connection) return;
        const t = this.language() === "zh" ? channelsZh : channelsEn;
        const label = delivery.route.unlabelledBotId === botId ? undefined : delivery.route.botName;
        const sender = label ? { botId, name: label } : undefined;
        const topic = delivery.route.topic ? { topic: delivery.route.topic } : {};
        const missed: { name: string; reason: string }[] = [];
        for (const file of files) {
          const send = connection.sendFile;
          if (!send) {
            missed.push({ name: file.name, reason: t["channels.im.file.unsupported"] });
            continue;
          }
          if (connection.maxFileBytes !== undefined && file.size > connection.maxFileBytes) {
            missed.push({ name: file.name, reason: t["channels.im.file.tooLarge"] });
            continue;
          }
          try {
            const read = await file.read();
            // A view into a shared buffer cannot go into a Blob as is; copy only in that case.
            const data =
              read.buffer instanceof ArrayBuffer
                ? (read as Uint8Array<ArrayBuffer>)
                : new Uint8Array(read);
            const quote = delivery.first ? delivery.route.replyTo : undefined;
            delivery.first = false;
            const outbound: OutboundFile = {
              kind: file.kind,
              name: file.name,
              mimeType: file.mimeType,
              data,
              ...(label ? { label, sender } : {}),
              ...(quote ? { replyTo: quote } : {}),
              ...topic,
            };
            const id = await this.outbound.enqueue(chatKey, this.signal, () =>
              send(delivery.route.chatId, outbound, this.signal),
            );
            this.repos.conversations.recordMessage(delivery.route.channelConversationId, id, {
              direction: "out",
              pibotConversationId: delivery.route.pibotConversationId ?? null,
              runId: null,
              target: delivery.route.target,
            });
            this.onSent?.({
              accountId: delivery.route.accountId,
              channelConversationId: delivery.route.channelConversationId,
              botId,
              length: data.byteLength,
            });
          } catch (error) {
            if (this.signal.aborted) return;
            this.log.warn({
              module: "channels.delivery",
              code: error instanceof ChannelError ? error.failure : "internal",
            });
            missed.push({
              name: file.name,
              reason:
                error instanceof ChannelError && error.failure === "unsupported"
                  ? t["channels.im.file.format"]
                  : t["channels.im.file.failed"],
            });
          }
        }
        if (!missed.length) return;
        const markdown = missed
          .map(({ name, reason }) =>
            t["channels.im.file.notSent"].replace("{name}", name).replace("{reason}", reason),
          )
          .join("\n");
        await this.outbound.enqueue(chatKey, this.signal, () =>
          connection.send(
            delivery.route.chatId,
            { markdown, ...(label ? { label, sender } : {}), ...topic },
            this.signal,
          ),
        );
      })
      .catch((error: unknown) => {
        // The files stay in Pi Bot; a failed IM copy is logged with its fixed code only.
        this.log.warn({
          module: "channels.delivery",
          code: error instanceof ChannelError ? error.failure : "internal",
        });
      });
  }

  private routeAllowed(route: ReplyRoute) {
    const person = this.repos.people.get(route.personId);
    const chat = this.repos.conversations.get(route.channelConversationId);
    const account = this.repos.accounts.get(route.accountId);
    if (
      !person ||
      person.accountId !== route.accountId ||
      chat?.status !== "active" ||
      !account?.enabled ||
      account.platformAccountId !== route.platformAccountId
    )
      return false;
    if (chat.kind === "dm" && chat.personId !== person.id) return false;
    if (person.allowed === null || this.repos.replyRoutes.isMain(route.rootTarget)) return true;
    return person.allowed.some((target) => sameTarget(target, route.rootTarget));
  }
  dispose() {
    for (const delivery of this.runs.values())
      for (const bubble of delivery.bubbles.values()) clearTimeout(bubble.timer);
    this.runs.clear();
    this.early.clear();
  }
}
