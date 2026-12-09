import { channelsEn, channelsZh } from "@pibot/channels-contract/i18n";
import { approvalFactText } from "@pibot/client-core";
import { createTranslator } from "@pibot/i18n";
import { ApprovalFactSchema, ApprovalSchema } from "@pibot/protocol-base";
import { z } from "zod";
import {
  type ChannelConversationRecord,
  type ChannelPersonRecord,
  knownChannelName,
} from "../store/index.ts";
import type {
  ActionPress,
  ChannelConnection,
  InboundMessage,
  OutboundMessage,
} from "./adapters/types.ts";
import { pendingApprovalIds } from "./approval-pending.ts";
import {
  offersRemember,
  RememberFields,
  rememberHint,
  rememberLabel,
} from "./approval-remember.ts";
import type { ChannelKernelPort, ChannelLog, ChannelRepos } from "./context.ts";
import type { ChannelDirectory } from "./directory.ts";
import type { OutboundQueue } from "./outbound.ts";

// The protocol's own fact shape, so the desktop's wording rules see every field they read.
const Fact = ApprovalFactSchema;
const Text = z.object({ title: z.string(), lead: z.string().optional(), facts: z.array(Fact) });
/** Only what the card shows and how it may be answered; everything else stays in Pi Bot. */
const Approval = RememberFields.extend({
  id: z.string(),
  botId: z.string(),
  conversationId: z.string().nullable().optional(),
  title: z.string(),
  facts: z.array(Fact),
  explanation: ApprovalSchema.shape.explanation,
  localized: z.object({ zh: Text, en: Text }).optional(),
  expiresAt: z.string(),
  computer: z.unknown().optional(),
  login: z.unknown().optional(),
  draft: z.unknown().optional(),
  connectorConsent: z.unknown().optional(),
  modelOptions: z.array(z.unknown()).optional(),
  secretUses: z.array(z.unknown()).optional(),
  rememberOnly: z.string().optional(),
  pibotConfirmation: z.literal(true).optional(),
  status: z.string(),
});
type Approval = z.infer<typeof Approval>;
const Resolved = z.object({ id: z.string(), status: z.string() });
const CHOICES = { o: "once", r: "round", a: "always", d: "deny" } as const;
type ApprovalChoice = (typeof CHOICES)[keyof typeof CHOICES];
/** Platforms without buttons answer by number (spec §6a): fixed, so a number never changes meaning. */
const NUMBERS: Record<string, keyof typeof CHOICES> = { "1": "o", "2": "r", "3": "a", "0": "d" };
type CardRecord = ReturnType<ChannelRepos["conversations"]["approvalCards"]>[number];
/** Remind this long before the approval pauses (approvals pause after 10 minutes). */
const DEFAULT_REMIND_BEFORE_MS = 2 * 60 * 1000;

/**
 * Approval cards in the owner's private chats (spec §6a). Only the owner, in a private chat, can
 * answer; steps that need this computer (keys, unlocking, taking over the browser, reviewing a
 * draft, choosing a model) are announced with "open in Pi Bot" instead of buttons.
 */
export class ApprovalCards {
  private readonly reminders = new Map<string, ReturnType<typeof setTimeout>>();
  /** Each approval gets at most one approaching-pause reminder, even on duplicate events. */
  private readonly remindedIds = new Set<string>();
  /** Where an approval was answered from, for the other cards' "handled on …" line. */
  private readonly answeredHere = new Map<string, string>();
  /** Card text for editing in this process. The button's scope is stored with the delivery. */
  private readonly open = new Map<string, string>();
  private readonly posting = new Map<string, Promise<void>>();
  constructor(
    private readonly repos: ChannelRepos,
    private readonly kernel: ChannelKernelPort,
    private readonly directory: ChannelDirectory,
    private readonly connection: (accountId: string) => ChannelConnection | undefined,
    private readonly outbound: OutboundQueue,
    private readonly platformName: (accountId: string) => string,
    private readonly language: () => "zh" | "en",
    private readonly log: ChannelLog,
    private readonly signal: AbortSignal,
    /** The decision itself is audited by the kernel; this records that it came from IM. */
    private readonly answered: (
      accountId: string,
      approvalId: string,
      decision: ApprovalChoice,
    ) => void,
    private readonly remindBeforeMs = DEFAULT_REMIND_BEFORE_MS,
  ) {}
  private t() {
    return this.language() === "zh" ? channelsZh : channelsEn;
  }
  /** Explicit targets, else the owner's most recently used private chat. */
  targets(): ChannelConversationRecord[] {
    const settings = this.repos.settings.notify();
    const owners = this.repos.conversations.ownerDms();
    if (settings.targets.length) return owners.filter((c) => settings.targets.includes(c.id));
    return owners.slice(0, 1);
  }

  async requested(payload: unknown) {
    const settings = this.repos.settings.notify();
    if (!settings.approvals || !settings.events.approval) return;
    const parsed = Approval.safeParse(payload);
    if (!parsed.success || parsed.data.status !== "pending") return;
    const approval = parsed.data;
    if (this.posting.has(approval.id) || this.open.has(approval.id)) return;
    const posting = this.post(approval);
    this.posting.set(approval.id, posting);
    try {
      await posting;
    } catch {
      this.log.warn({ module: "channels.approvals", code: "internal" });
    } finally {
      this.posting.delete(approval.id);
    }
  }

  private async post(approval: Approval) {
    const local = this.localOnly(approval);
    const allowRun = !!(
      approval.conversationId &&
      !local &&
      approval.explanation?.some((step) => step.code === "run_allowable")
    );
    const remember = !local && this.mayRemember(approval);
    const lines = await this.lines(approval, remember);
    const markdown = lines.join("\n");
    this.open.set(approval.id, markdown);
    // Approvals pause after minutes; a long outage could otherwise grow this without bound.
    if (this.open.size > 200) this.open.delete(this.open.keys().next().value as string);
    for (const chat of this.targets()) {
      // Approval cards only ever go to the owner's private chats, never into an IM group.
      if (chat.kind !== "dm") continue;
      const connection = this.connection(chat.accountId);
      if (!connection) continue;
      const message = this.card(approval, lines, local, allowRun, remember, connection);
      try {
        await this.outbound.enqueue(this.lane(chat), this.signal, async () => {
          if (
            this.connection(chat.accountId) !== connection ||
            this.repos.people.owner(chat.accountId)?.id !== chat.personId ||
            Date.parse(approval.expiresAt) <= Date.now()
          )
            return;
          const id = await connection.send(chat.platformChatId, message, this.signal);
          if (this.connection(chat.accountId) !== connection) return;
          this.repos.conversations.addApprovalCard({
            approvalId: approval.id,
            channelConversationId: chat.id,
            platformMessageId: id,
            pibotConversationId: approval.conversationId ?? null,
            allowRun,
            canAnswer: !local,
            canRemember: remember,
          });
        });
      } catch (error) {
        this.log.warn({
          module: "channels.approvals",
          code: (error as { failure?: string }).failure ?? "internal",
        });
      }
    }
    const remindIn = Date.parse(approval.expiresAt) - Date.now() - this.remindBeforeMs;
    if (remindIn > 0 && !this.reminders.has(approval.id) && !this.remindedIds.has(approval.id)) {
      const timer = setTimeout(() => void this.remind(approval), remindIn);
      timer.unref?.();
      this.reminders.set(approval.id, timer);
    }
  }

  private localOnly(approval: Approval) {
    return !!(
      approval.computer ||
      approval.login ||
      approval.draft ||
      approval.connectorConsent ||
      approval.modelOptions?.length ||
      approval.secretUses?.length ||
      approval.rememberOnly ||
      approval.pibotConfirmation
    );
  }
  /**
   * "Always allow" only where the kernel says the card can be remembered, exactly as on the
   * desktop. An authorized contact's run is never rememberable (the policy and the kernel's
   * answer both refuse); the reply route is checked as well so a card can never suggest it.
   */
  private mayRemember(approval: Approval) {
    if (!offersRemember(approval)) return false;
    const route = approval.runId ? this.repos.replyRoutes.resolve(approval.runId) : undefined;
    return !route || this.repos.people.get(route.personId)?.role === "owner";
  }
  private lane(chat: ChannelConversationRecord) {
    return `${chat.accountId}:${chat.platformChatId}`;
  }
  /** The card's text, the same for every platform; resolving keeps it above the status line. */
  private async lines(approval: Approval, remember: boolean) {
    const t = this.t();
    const factText = createTranslator(this.language());
    const bot =
      (await this.directory.name({ kind: "bot", botId: approval.botId }, this.signal)) ?? "Pi";
    const text = approval.localized?.[this.language()] ?? {
      title: approval.title,
      facts: approval.facts,
    };
    return [
      `**${t["channels.im.approval.title"].replace("{bot}", bot)}**`,
      text.title,
      ...(text.lead ? [text.lead] : []),
      // The desktop card's words for each fact: warning codes become plain text, unknown ones a
      // generic phrase, never the raw code.
      ...text.facts.slice(0, 6).map((f) => `• ${approvalFactText(f, factText).slice(0, 300)}`),
      ...(remember ? ["", rememberHint(approval, this.language())] : []),
    ];
  }
  private card(
    approval: Approval,
    lines: string[],
    local: boolean,
    allowRun: boolean,
    remember: boolean,
    connection: ChannelConnection,
  ): OutboundMessage {
    const t = this.t();
    const title = approval.localized?.[this.language()]?.title ?? approval.title;
    if (local)
      return {
        markdown: [...lines, "", t["channels.im.approval.localOnly"]].join("\n"),
        card: { kind: "approval", title, status: "info" },
      };
    const options: [keyof typeof CHOICES, string][] = [
      ["o", t["channels.im.approval.once"]],
      ...(allowRun
        ? [["r", t["channels.im.approval.round"]] as [keyof typeof CHOICES, string]]
        : []),
      ...(remember
        ? [["a", rememberLabel(approval, this.language())] as [keyof typeof CHOICES, string]]
        : []),
      ["d", t["channels.im.approval.deny"]],
    ];
    if (!connection.capabilities.buttons) {
      const numberOf = (key: string) => Object.keys(NUMBERS).find((n) => NUMBERS[n] === key);
      return {
        markdown: [
          ...lines,
          "",
          t["channels.im.approval.numbered"],
          ...options.map(([key, label]) => `${numberOf(key)}. ${label}`),
        ].join("\n"),
        card: { kind: "approval", title, status: "pending" },
      };
    }
    const allow = options.filter(([key]) => key !== "d");
    return {
      markdown: lines.join("\n"),
      card: { kind: "approval", title, status: "pending" },
      buttons: [
        // Two per row keep long labels (the remembered scope's button) readable on phones.
        ...[0, 2].map((i) =>
          allow.slice(i, i + 2).map(([key, label]) => ({ label, data: `a:${approval.id}:${key}` })),
        ),
        [{ label: t["channels.im.approval.deny"], data: `a:${approval.id}:d` }],
      ].filter((row) => row.length),
    };
  }

  /** The card behind a press or reply, only for the owner in that private chat on that card. */
  private ownerCard(
    accountId: string,
    approvalId: string,
    sender: ChannelPersonRecord | undefined,
    chat: { kind: "dm" | "group"; id: string; messageId: string },
  ): CardRecord | undefined {
    if (chat.kind !== "dm" || sender?.role !== "owner") return undefined;
    return this.repos.conversations
      .approvalCards(approvalId)
      .find(
        (c) =>
          c.conversation.accountId === accountId &&
          c.conversation.kind === "dm" &&
          c.conversation.status === "active" &&
          c.conversation.personId === sender.id &&
          c.conversation.platformChatId === chat.id &&
          c.messageId === chat.messageId,
      );
  }

  /**
   * Answers with what the desktop card sends for the same choice. The text to show when it could
   * not: gone, or paused (a paused card resumes only on a one-time answer, as on the desktop).
   */
  private async answer(
    accountId: string,
    id: string,
    card: CardRecord,
    choice: ApprovalChoice,
  ): Promise<"channels.im.approval.expired" | "channels.im.approval.oneTimeOnly" | undefined> {
    const conversationId = card.pibotConversationId;
    if (
      !card.canAnswer ||
      (choice === "round" && (!card.allowRun || !conversationId)) ||
      (choice === "always" && !card.canRemember)
    )
      return "channels.im.approval.expired";
    this.answeredHere.set(id, this.platformName(accountId));
    const owner = this.repos.people.owner(accountId);
    try {
      await this.kernel.dispatch(
        "approvals.resolve",
        {
          id,
          decision: choice === "deny" ? "deny" : "allow",
          // The desktop's "Always allow": remember this card's own scope, nothing wider.
          remember: choice === "always",
          ...(conversationId ? { conversationId } : {}),
          ...(choice === "round" ? { allowRun: true } : {}),
        },
        {
          deviceId: `channel:${accountId}`,
          signal: this.signal,
          channelPlatform: this.repos.accounts.get(accountId)?.platform,
          channelLabel: owner
            ? knownChannelName(owner.platformUserId, owner.displayName)
            : undefined,
        },
      );
      this.answered(accountId, id, choice);
      return undefined;
    } catch (error) {
      // Already answered elsewhere, paused or gone: the card is refreshed by `approval.resolved`.
      this.answeredHere.delete(id);
      return choice !== "once" &&
        choice !== "deny" &&
        error instanceof Error &&
        error.message.includes("one-time user decision")
        ? "channels.im.approval.oneTimeOnly"
        : "channels.im.approval.expired";
    }
  }

  /** Returns true when the press was an approval button (answered or refused). */
  async press(accountId: string, press: ActionPress): Promise<boolean> {
    const match = /^a:([0-9a-f-]{36}):([orad])$/.exec(press.data);
    if (!match) return false;
    const [, id = "", key = "o"] = match;
    const t = this.t();
    const card = this.ownerCard(accountId, id, this.repos.people.find(accountId, press.sender.id), {
      kind: press.chatKind,
      id: press.chatId,
      messageId: press.messageId,
    });
    if (!card) {
      await press.ack(t["channels.im.approval.ownerOnly"]);
      return true;
    }
    const refused = await this.answer(accountId, id, card, CHOICES[key as keyof typeof CHOICES]);
    await press.ack(refused ? t[refused] : undefined);
    return true;
  }

  /**
   * On a platform without buttons, the owner's number in the private chat answers the card it
   * quotes, or the newest open card when it directly follows it. A number that reaches a card is
   * always consumed here, so it never becomes a message to a Bot.
   */
  async tryNumberedReply(
    accountId: string,
    person: ChannelPersonRecord,
    m: InboundMessage,
  ): Promise<boolean> {
    const number = /^\s*([0-3])\s*$/.exec(m.text)?.[1];
    const connection = this.connection(accountId);
    if (
      !number ||
      m.command ||
      m.chatKind !== "dm" ||
      !connection ||
      connection.capabilities.buttons
    )
      return false;
    const id = this.repos.conversations.approvalCardForReply(accountId, m.chatId, {
      messageId: m.messageId,
      ...(m.replyTo ? { replyTo: m.replyTo } : {}),
    });
    if (!id) return false;
    const t = this.t();
    const records = this.repos.conversations.approvalCards(id);
    const record = records.find(
      (c) => c.conversation.accountId === accountId && c.conversation.platformChatId === m.chatId,
    );
    const card =
      record &&
      this.ownerCard(accountId, id, person, {
        kind: m.chatKind,
        id: m.chatId,
        messageId: record.messageId,
      });
    const say = (markdown: string) =>
      this.outbound
        .enqueue(`${accountId}:${m.chatId}`, this.signal, () =>
          connection.send(m.chatId, { markdown, replyTo: m.messageId }, this.signal),
        )
        .catch(() => {
          // The owner still sees the card; this line only explains why nothing happened.
        });
    if (!card) {
      await say(t["channels.im.approval.ownerOnly"]);
      return true;
    }
    if (!card.canAnswer) {
      await say(t["channels.im.approval.localOnly"]);
      return true;
    }
    const choice = CHOICES[NUMBERS[number] ?? "o"];
    const offered =
      choice === "once" ||
      choice === "deny" ||
      (choice === "round" && card.allowRun) ||
      (choice === "always" && card.canRemember);
    if (!offered) {
      await say(t["channels.im.approval.numberInvalid"]);
      return true;
    }
    const refused = await this.answer(accountId, id, card, choice);
    if (refused) await say(t[refused]);
    return true;
  }
  async resolved(payload: unknown) {
    const parsed = Resolved.safeParse(payload);
    if (!parsed.success) return;
    const { id, status } = parsed.data;
    // A decision can arrive while the platform is still issuing the card's message ID.
    await this.posting.get(id)?.catch(() => undefined);
    clearTimeout(this.reminders.get(id));
    this.reminders.delete(id);
    const t = this.t();
    const decision =
      status === "allowed"
        ? t["channels.im.decision.allow"]
        : status === "denied"
          ? t["channels.im.decision.deny"]
          : t["channels.im.decision.expired"];
    const place = this.answeredHere.get(id);
    this.answeredHere.delete(id);
    const original = this.open.get(id);
    this.open.delete(id);
    const line = place
      ? t["channels.im.approval.resolved"].replace("{place}", place).replace("{decision}", decision)
      : t["channels.im.approval.done"].replace("{decision}", decision);
    for (const card of this.repos.conversations.approvalCards(id)) {
      const connection = this.connection(card.conversation.accountId);
      // Removing the buttons is what matters; the original text stays above the status line.
      if (!connection) continue;
      await this.outbound
        .enqueue(this.lane(card.conversation), this.signal, async () => {
          if (
            this.connection(card.conversation.accountId) !== connection ||
            this.repos.people.owner(card.conversation.accountId)?.id !== card.conversation.personId
          )
            return;
          await connection.edit(
            card.conversation.platformChatId,
            card.messageId,
            {
              markdown: original ? `${original}\n\n${line}` : line,
              buttons: [],
              card: { kind: "approval", status: "resolved" },
            },
            this.signal,
          );
        })
        .catch(() => {
          // The card may be too old to edit; the decision itself is already recorded.
        });
    }
    this.repos.conversations.removeApprovalCards(id);
  }

  /**
   * After a restart the kernel expires the approvals no run waits on any more without an
   * `approval.resolved` event. When an account connects, its cards for approvals the kernel no
   * longer has pending lose their buttons and say they expired, as resolved cards do; a platform
   * that cannot edit gets nothing extra. Cards sent after the sweep began are left alone.
   */
  async sweep(accountId: string) {
    const startedAt = new Date().toISOString();
    const cards = this.repos.conversations
      .approvalCardsForAccount(accountId)
      .filter(
        (card) =>
          card.createdAt < startedAt &&
          !this.open.has(card.approvalId) &&
          !this.posting.has(card.approvalId),
      );
    if (!cards.length) return;
    let pending: Set<string> | undefined;
    try {
      pending = await pendingApprovalIds(this.kernel, accountId, this.signal);
    } catch {
      // The kernel loopback may not answer yet; the next connect sweeps again.
      this.log.warn({ module: "channels.approvals", code: "sweep_unavailable" });
      return;
    }
    if (!pending) return;
    const line = this.t()["channels.im.approval.expired"];
    for (const card of cards) {
      if (pending.has(card.approvalId) || this.open.has(card.approvalId)) continue;
      const connection = this.connection(accountId);
      // Disconnected again: keep the record so the next connect edits it.
      if (!connection) return;
      await this.outbound
        .enqueue(this.lane(card.conversation), this.signal, async () => {
          if (this.connection(accountId) !== connection) return;
          await connection.edit(
            card.conversation.platformChatId,
            card.messageId,
            { markdown: line, buttons: [], card: { kind: "approval", status: "resolved" } },
            this.signal,
          );
        })
        .catch(() => {
          // Too old or not editable on this platform: nothing extra is sent.
        });
      this.repos.conversations.removeApprovalCard(card.approvalId, card.conversation.id);
    }
  }

  private async remind(approval: Approval) {
    this.reminders.delete(approval.id);
    if (this.remindedIds.has(approval.id)) return;
    this.remindedIds.add(approval.id);
    if (this.remindedIds.size > 500)
      this.remindedIds.delete(this.remindedIds.values().next().value as string);
    const cards = this.repos.conversations
      .approvalCards(approval.id)
      .filter((c) => c.conversation.kind === "dm");
    if (!cards.length) return;
    const bot =
      (await this.directory.name({ kind: "bot", botId: approval.botId }, this.signal)) ?? "Pi";
    const text = this.t()["channels.im.approval.reminder"].replace("{bot}", bot);
    for (const card of cards) {
      const connection = this.connection(card.conversation.accountId);
      if (!connection) continue;
      await this.outbound
        .enqueue(this.lane(card.conversation), this.signal, async () => {
          if (
            this.connection(card.conversation.accountId) !== connection ||
            this.repos.people.owner(card.conversation.accountId)?.id !== card.conversation.personId
          )
            return;
          await connection.send(
            card.conversation.platformChatId,
            { markdown: text, replyTo: card.messageId },
            this.signal,
          );
        })
        .catch(() => {
          // A reminder is a courtesy; the card above still works.
        });
    }
  }
  dispose() {
    for (const timer of this.reminders.values()) clearTimeout(timer);
    this.reminders.clear();
    this.remindedIds.clear();
  }
}
