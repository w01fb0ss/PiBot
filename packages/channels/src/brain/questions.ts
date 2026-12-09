import { randomBytes } from "node:crypto";
import { channelsEn, channelsZh } from "@pibot/channels-contract/i18n";
import { GroupDecisionCategorySchema, UserQuestionPauseSchema } from "@pibot/protocol-base";
import { z } from "zod";
import {
  type ChannelAccountRecord,
  type ChannelConversationRecord,
  type ChannelPersonRecord,
  knownChannelName,
} from "../store/index.ts";
import type {
  ActionPress,
  ChannelConnection,
  InboundMessage,
  OutboundButton,
  OutboundMessage,
} from "./adapters/types.ts";
import type { ChannelKernelEvent, ChannelKernelPort, ChannelLog, ChannelRepos } from "./context.ts";
import type { ReplyDelivery } from "./delivery.ts";
import type { ChannelDirectory } from "./directory.ts";
import type { OutboundQueue } from "./outbound.ts";

type UserQuestionPause = z.infer<typeof UserQuestionPauseSchema>;

const QUESTION_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_OPEN_QUESTIONS = 200;
const MAX_BATCHED_DECISIONS = 50;

const ChatMessageEventSchema = z.object({
  botId: z.string(),
  conversationId: z.string(),
  runId: z.string(),
  messageId: z.string(),
  message: z.object({
    id: z.string(),
    usage: z.unknown().optional(),
  }),
});

const QuestionAnsweredEventSchema = z.object({
  botId: z.string(),
  conversationIds: z.array(z.string()),
});

interface PendingQuestion {
  token: string;
  messageId: string;
  conversationId: string;
  botId: string;
  prompt: string;
  options: { id: string; label: string; description: string }[];
  fixedOptions: boolean;
  /** True when the question originated in an IM chat. */
  fromChannel: boolean;
  /** The IM person whose request started the run; only they or the owner may answer. */
  requesterPersonId?: string;
  cards: {
    accountId: string;
    chatId: string;
    chatKind: "dm" | "group";
    topic: string;
    messageId: string;
  }[];
  markdown: string;
  buttons: OutboundButton[][];
  title: string;
  /** A group plan's scope/safety/permission/irreversible question, notified once per batch. */
  groupDecision: boolean;
  createdAt: number;
}

interface QueuedDecision {
  botId: string;
  conversationId: string;
  runId: string;
  messageId: string;
  pause: UserQuestionPause;
  createdAt: number;
}

/**
 * Delivers Bot `ask_user` / option cards to IM and lets the owner (or IM-chat speaker) answer
 * directly by tapping an option button or replying with text.
 */
export class QuestionCards {
  private readonly open = new Map<string, PendingQuestion>();
  private readonly seenMessageIds = new Set<string>();
  private readonly answeredLocally = new Set<string>();
  /**
   * Owner 2026-12-04 (A109 §5): group decisions that came while an earlier one of the same batch
   * was still unanswered. They are already in the app's single 「需要你」 card; IM is told once
   * per batch, and the next card follows only after the person answers one in IM.
   */
  private batch: QueuedDecision[] = [];

  constructor(
    private readonly repos: ChannelRepos,
    private readonly kernel: ChannelKernelPort,
    private readonly directory: ChannelDirectory,
    private readonly delivery: ReplyDelivery,
    private readonly outbound: OutboundQueue,
    private readonly connection: (accountId: string) => ChannelConnection | undefined,
    private readonly ownerTargets: () => ChannelConversationRecord[],
    private readonly openedConversationId: () => string | undefined,
    private readonly deferToQuiet: (text: string) => boolean,
    private readonly language: () => "zh" | "en",
    private readonly log: ChannelLog,
    private readonly signal: AbortSignal,
    private readonly now: () => number = () => Date.now(),
  ) {}

  private t() {
    return this.language() === "zh" ? channelsZh : channelsEn;
  }

  private prune() {
    const cutoff = this.now() - QUESTION_TTL_MS;
    for (const [token, q] of this.open) if (q.createdAt < cutoff) this.open.delete(token);
    while (this.open.size > MAX_OPEN_QUESTIONS) {
      const oldest = this.open.keys().next().value;
      if (oldest !== undefined) this.open.delete(oldest);
    }
    this.batch = this.batch.filter((item) => item.createdAt >= cutoff);
    while (this.seenMessageIds.size > 500) {
      const oldest = this.seenMessageIds.values().next().value;
      if (oldest !== undefined) this.seenMessageIds.delete(oldest);
    }
  }

  handle(event: ChannelKernelEvent) {
    if (event.method === "chat.message") {
      void this.onMessage(event.payload);
    } else if (event.method === "execution.question.answered") {
      void this.onAnswered(event.payload);
    }
  }

  private async onMessage(payload: unknown) {
    const parsed = ChatMessageEventSchema.safeParse(payload);
    if (!parsed.success) return;
    const { botId, conversationId, runId, messageId, message } = parsed.data;
    const usage = message.usage;
    if (!usage || typeof usage !== "object" || Array.isArray(usage)) return;
    const rawPause = (usage as Record<string, unknown>).executionPause;
    const pause = UserQuestionPauseSchema.safeParse(rawPause);
    if (!pause.success || pause.data.answer) return;

    this.prune();
    if (this.seenMessageIds.has(messageId)) return;
    this.seenMessageIds.add(messageId);

    const item = { botId, conversationId, runId, messageId, pause: pause.data };
    // Only desktop-started group decisions batch; a run started from IM answers where it began.
    const groupDecision =
      !this.delivery.routeForRun(runId) &&
      GroupDecisionCategorySchema.safeParse((usage as Record<string, unknown>).groupDecision)
        .success;
    if (groupDecision && this.batchOpen()) {
      this.queueDecision({ ...item, createdAt: this.now() });
      return;
    }
    await this.send(item, groupDecision);
  }

  private batchOpen() {
    return this.batch.length > 0 || [...this.open.values()].some((q) => q.groupDecision);
  }

  /** Editing the open card is not a new notification; it says how many more wait in the app. */
  private queueDecision(item: QueuedDecision) {
    if (this.batch.length >= MAX_BATCHED_DECISIONS) return;
    this.batch.push(item);
    const line = this.t()["channels.im.question.batchMore"].replace(
      "{count}",
      String(this.batch.length),
    );
    for (const pending of this.open.values())
      if (pending.groupDecision) void this.editCards(pending, `${pending.markdown}\n\n${line}`);
  }

  /** After an answer given in IM the person is already there, so the next card is a reply. */
  private async sendNextDecision() {
    const next = this.batch.shift();
    if (next) await this.send(next, true);
  }

  private async send(
    item: {
      botId: string;
      conversationId: string;
      runId: string;
      messageId: string;
      pause: UserQuestionPause;
    },
    groupDecision: boolean,
  ) {
    const { botId, conversationId, runId, messageId } = item;
    // The persisted reply route decides where an IM-started run answers; never the topic alone.
    const route = this.delivery.routeForRun(runId);
    const fromChannel = !!route;
    const t = this.t();
    const bot =
      (await this.directory.name({ kind: "bot", botId }, this.signal).catch(() => undefined)) ??
      "Pi";
    const question = item.pause.question;
    const fixedOptions = item.pause.fixedOptions === true;

    if (!fromChannel) {
      const settings = this.repos.settings.notify();
      if (!settings.events.question) return;
      if (conversationId === this.openedConversationId()) return;
      const shortNotice = `${t["channels.im.question.title"].replace("{bot}", bot)}\n${question.prompt}`;
      if (this.deferToQuiet(shortNotice)) return;
    }

    const token = randomBytes(5).toString("hex");
    const lines = [
      `**${t["channels.im.question.title"].replace("{bot}", bot)}**`,
      question.prompt,
      ...question.options.map((o, i) => `${i + 1}. **${o.label}** — ${o.description}`),
      ...(fixedOptions ? [] : ["", t["channels.im.question.replyHint"]]),
    ];
    const markdown = lines.join("\n");
    const buttons: OutboundButton[][] = question.options.map((o, i) => [
      { label: o.label.slice(0, 32), data: `q:${token}:${i}` },
    ]);

    const destinations: {
      accountId: string;
      chatId: string;
      chatKind: "dm" | "group";
      topic: string;
      replyTo?: string;
    }[] = route
      ? [
          {
            accountId: route.accountId,
            chatId: route.chatId,
            chatKind:
              this.repos.conversations.get(route.channelConversationId)?.kind === "group"
                ? "group"
                : "dm",
            topic: route.topic,
            ...(route.replyTo ? { replyTo: route.replyTo } : {}),
          },
        ]
      : this.ownerTargets()
          .filter((c) => c.kind === "dm")
          .map((c) => ({
            accountId: c.accountId,
            chatId: c.platformChatId,
            chatKind: "dm" as const,
            topic: "",
          }));

    const sentCards: PendingQuestion["cards"] = [];
    for (const dest of destinations) {
      const conn = this.connection(dest.accountId);
      if (!conn) continue;
      const outboundMsg: OutboundMessage = {
        markdown,
        ...(dest.topic ? { topic: dest.topic } : {}),
        ...(dest.replyTo ? { replyTo: dest.replyTo } : {}),
        card: {
          kind: "picker",
          title: t["channels.im.question.title"].replace("{bot}", bot),
          status: "pending",
        },
        ...(conn.capabilities.buttons ? { buttons } : {}),
      };
      try {
        const platformMsgId = await this.outbound.enqueue(
          `${dest.accountId}:${dest.chatId}`,
          this.signal,
          () => conn.send(dest.chatId, outboundMsg, this.signal),
        );
        sentCards.push({
          accountId: dest.accountId,
          chatId: dest.chatId,
          chatKind: dest.chatKind,
          topic: dest.topic,
          messageId: platformMsgId,
        });
      } catch (error) {
        this.log.warn({
          module: "channels.questions",
          code: (error as { failure?: string }).failure ?? "internal",
        });
      }
    }
    if (!sentCards.length) return;

    this.open.set(token, {
      token,
      messageId,
      conversationId,
      botId,
      prompt: question.prompt,
      options: question.options,
      fixedOptions,
      fromChannel,
      ...(route ? { requesterPersonId: route.personId } : {}),
      cards: sentCards,
      markdown,
      buttons,
      title: t["channels.im.question.title"].replace("{bot}", bot),
      groupDecision,
      createdAt: this.now(),
    });
  }

  /** Handles option button taps (`q:<token>:<idx>`) on Bot question cards. */
  async press(accountId: string, press: ActionPress): Promise<boolean> {
    const match = /^q:([0-9a-f]{10}):(\d+)$/.exec(press.data);
    if (!match) return false;
    this.prune();
    const [, token = "", idxText = "0"] = match;
    const t = this.t();
    const pending = this.open.get(token);
    if (!pending) {
      await press.ack(t["channels.im.question.expired"]);
      return true;
    }
    const person = this.repos.people.find(accountId, press.sender.id);
    const onCard = pending.cards.some(
      (c) =>
        c.accountId === accountId && c.chatId === press.chatId && c.messageId === press.messageId,
    );
    if (!person || !onCard || !this.mayAnswer(pending, person, press.chatKind)) {
      await press.ack(t["channels.im.approval.ownerOnly"]);
      return true;
    }
    const option = pending.options[Number(idxText)];
    if (!option) {
      await press.ack(t["channels.im.question.expired"]);
      return true;
    }

    this.open.delete(token);
    this.answeredLocally.add(pending.conversationId);
    try {
      await this.kernel.dispatch(
        "execution.question.answer",
        { messageId: pending.messageId, reply: { optionId: option.id } },
        {
          deviceId: `channel:${accountId}`,
          signal: this.signal,
          channelPlatform: this.repos.accounts.get(accountId)?.platform,
          channelLabel: knownChannelName(person.platformUserId, person.displayName),
        },
      );
      await this.resolveCards(
        pending,
        t["channels.im.question.answered"].replace("{answer}", option.label),
      );
      await press.ack();
      if (pending.groupDecision) await this.sendNextDecision();
    } catch {
      this.answeredLocally.delete(pending.conversationId);
      await this.resolveCards(pending, t["channels.im.question.expired"]);
      await press.ack(t["channels.im.question.expired"]);
    }
    return true;
  }

  /** Lets the owner (or IM speaker) answer a pending Bot question by replying directly in IM. */
  async tryTextReply(
    account: ChannelAccountRecord,
    person: ChannelPersonRecord,
    m: InboundMessage,
  ): Promise<boolean> {
    this.prune();
    if (!this.open.size) return false;
    const trimmed = m.text.trim();
    if (!trimmed || m.command) return false;

    // 1. Direct quote-reply to a question card takes highest priority.
    let pending: PendingQuestion | undefined;
    if (m.replyTo) {
      for (const q of this.open.values()) {
        if (
          q.cards.some(
            (c) => c.accountId === account.id && c.chatId === m.chatId && c.messageId === m.replyTo,
          )
        ) {
          pending = q;
          break;
        }
      }
    }
    // 2. Otherwise in a DM with one active open question and no explicit @mention, treat reply as the answer.
    if (!pending && m.chatKind === "dm" && !trimmed.startsWith("@")) {
      const dmQuestions = [...this.open.values()].filter((q) =>
        q.cards.some(
          (c) => c.accountId === account.id && c.chatId === m.chatId && c.topic === m.topic,
        ),
      );
      if (dmQuestions.length === 1) pending = dmQuestions[0];
    }
    if (!pending) return false;
    if (!this.mayAnswer(pending, person, m.chatKind)) return false;

    const numMatch = /^([1-4])$/.exec(trimmed);
    const byIndex = numMatch ? pending.options[Number(numMatch[1]) - 1] : undefined;
    const byLabel = pending.options.find((o) => o.label.toLowerCase() === trimmed.toLowerCase());
    const chosenOption = byIndex ?? byLabel;

    if (pending.fixedOptions && !chosenOption) return false;

    const reply = chosenOption ? { optionId: chosenOption.id } : { custom: trimmed.slice(0, 2000) };
    const answerLabel = chosenOption ? chosenOption.label : trimmed.slice(0, 120);
    const t = this.t();

    this.open.delete(pending.token);
    this.answeredLocally.add(pending.conversationId);
    try {
      await this.kernel.dispatch(
        "execution.question.answer",
        { messageId: pending.messageId, reply },
        {
          deviceId: `channel:${account.id}`,
          signal: this.signal,
          channelPlatform: account.platform,
          channelLabel: knownChannelName(person.platformUserId, person.displayName),
        },
      );
      await this.resolveCards(
        pending,
        t["channels.im.question.answered"].replace("{answer}", answerLabel),
      );
      if (pending.groupDecision) await this.sendNextDecision();
      return true;
    } catch {
      this.answeredLocally.delete(pending.conversationId);
      await this.resolveCards(pending, t["channels.im.question.expired"]);
      return true;
    }
  }

  /**
   * The owner answers from a DM; in an IM-started run the person who asked may answer too.
   * Other members of an IM group never answer for them.
   */
  private mayAnswer(
    pending: PendingQuestion,
    person: ChannelPersonRecord,
    chatKind: "dm" | "group",
  ) {
    if (person.role === "owner") return pending.fromChannel || chatKind === "dm";
    return pending.fromChannel && person.id === pending.requesterPersonId;
  }

  private async onAnswered(payload: unknown) {
    const parsed = QuestionAnsweredEventSchema.safeParse(payload);
    if (!parsed.success) return;
    const convs = new Set(parsed.data.conversationIds);
    // An answered decision leaves the batch wherever it was answered.
    this.batch = this.batch.filter((item) => !convs.has(item.conversationId));
    for (const id of convs) {
      if (this.answeredLocally.delete(id)) continue;
      for (const [token, q] of [...this.open.entries()]) {
        if (!convs.has(q.conversationId)) continue;
        this.open.delete(token);
        await this.resolveCards(q, this.t()["channels.im.question.answeredElsewhere"]);
      }
    }
  }

  /** Same card, same buttons: only the text under the question changes. */
  private async editCards(pending: PendingQuestion, markdown: string) {
    for (const card of pending.cards) {
      const conn = this.connection(card.accountId);
      if (!conn) continue;
      await this.outbound
        .enqueue(`${card.accountId}:${card.chatId}`, this.signal, () =>
          conn.edit(
            card.chatId,
            card.messageId,
            {
              markdown,
              card: { kind: "picker", title: pending.title, status: "pending" },
              ...(conn.capabilities.buttons ? { buttons: pending.buttons } : {}),
            },
            this.signal,
          ),
        )
        .catch(() => {
          // Best effort: the count line is a courtesy; every decision stays in the app's card.
        });
    }
  }

  private async resolveCards(pending: PendingQuestion, statusLine: string) {
    for (const card of pending.cards) {
      const conn = this.connection(card.accountId);
      if (!conn) continue;
      await this.outbound
        .enqueue(`${card.accountId}:${card.chatId}`, this.signal, () =>
          conn.edit(
            card.chatId,
            card.messageId,
            {
              markdown: `${pending.markdown}\n\n${statusLine}`,
              buttons: [],
              card: { kind: "picker", status: "resolved" },
            },
            this.signal,
          ),
        )
        .catch(() => {
          // Best effort card update; the answer is already committed.
        });
    }
  }

  dispose() {
    this.open.clear();
    this.seenMessageIds.clear();
    this.answeredLocally.clear();
    this.batch = [];
  }
}
