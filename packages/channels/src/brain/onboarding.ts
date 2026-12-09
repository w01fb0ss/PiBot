import { randomBytes } from "node:crypto";
import type { ChannelPlatform, ChannelTarget } from "@pibot/channels-contract";
import { channelsEn, channelsZh } from "@pibot/channels-contract/i18n";
import { z } from "zod";
import type {
  ChannelAccountRecord,
  ChannelConversationRecord,
  ChannelPairingRecord,
} from "../store/index.ts";
import type {
  ActionPress,
  ChannelConnection,
  OutboundButton,
  OutboundMessage,
} from "./adapters/types.ts";
import type { ChannelKernelPort, ChannelLog, ChannelRepos } from "./context.ts";
import type { ChannelDirectory } from "./directory.ts";
import type { OutboundQueue } from "./outbound.ts";
import type { ChannelAuditFacts } from "./service.ts";

/** At most one owner DM reminder per pending group or stranger within an hour. */
const REMINDER_COOLDOWN_MS = 60 * 60 * 1000;
const CARD_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_PENDING_CARDS = 200;

interface PendingGroupCard {
  token: string;
  conversationId: string;
  accountId: string;
  title: string;
  existingGroups: { id: string; name: string }[];
  boundTarget?: { target: ChannelTarget; name: string };
  cards: { accountId: string; chatId: string; messageId: string }[];
  createdAt: number;
}

interface PendingPairingCard {
  token: string;
  pairingId: string;
  accountId: string;
  displayName: string;
  code: string;
  cards: { accountId: string; chatId: string; messageId: string }[];
  createdAt: number;
}

const CreatedGroupSchema = z.object({ id: z.string(), name: z.string() });

/**
 * Owner DM interactive cards for:
 * 1. Pending IM group onboarding (bind to a new or existing Pi Bot group + confirm directors).
 * 2. Unauthorized stranger DM pairing requests (throttled to 1/hour per stranger).
 */
export class OnboardingCards {
  private readonly groupCards = new Map<string, PendingGroupCard>();
  private readonly groupNotifiedAt = new Map<string, number>();
  private readonly pairingCards = new Map<string, PendingPairingCard>();
  private readonly strangerNotifiedAt = new Map<string, number>();

  constructor(
    private readonly repos: ChannelRepos,
    private readonly kernel: ChannelKernelPort,
    private readonly directory: ChannelDirectory,
    private readonly outbound: OutboundQueue,
    private readonly connection: (accountId: string) => ChannelConnection | undefined,
    private readonly ownerTargets: (accountId: string) => ChannelConversationRecord[],
    private readonly platformName: (accountId: string) => string,
    private readonly language: () => "zh" | "en",
    private readonly resolvePairing: (id: string, approve: boolean) => Promise<unknown>,
    private readonly changed: (platform?: ChannelPlatform) => void,
    private readonly audit: (event: {
      kind: string;
      platform: ChannelPlatform;
      detail?: ChannelAuditFacts;
    }) => void,
    private readonly log: ChannelLog,
    private readonly signal: AbortSignal,
    private readonly now: () => number = () => Date.now(),
  ) {}

  private t() {
    return this.language() === "zh" ? channelsZh : channelsEn;
  }

  private prune() {
    const cutoff = this.now() - CARD_TTL_MS;
    for (const [k, v] of this.groupCards) if (v.createdAt < cutoff) this.groupCards.delete(k);
    for (const [k, v] of this.pairingCards) if (v.createdAt < cutoff) this.pairingCards.delete(k);
    while (this.groupCards.size > MAX_PENDING_CARDS) {
      const oldest = this.groupCards.keys().next().value;
      if (oldest !== undefined) this.groupCards.delete(oldest);
    }
    while (this.pairingCards.size > MAX_PENDING_CARDS) {
      const oldest = this.pairingCards.keys().next().value;
      if (oldest !== undefined) this.pairingCards.delete(oldest);
    }
    const cooldownCutoff = this.now() - REMINDER_COOLDOWN_MS;
    for (const [k, at] of this.groupNotifiedAt)
      if (at < cooldownCutoff) this.groupNotifiedAt.delete(k);
    for (const [k, at] of this.strangerNotifiedAt)
      if (at < cooldownCutoff) this.strangerNotifiedAt.delete(k);
  }

  /**
   * Sends an interactive onboarding card to the owner's DM the first time Pi is addressed in a
   * pending IM group (throttled to at most once per hour per group).
   */
  async notifyPendingGroup(
    account: ChannelAccountRecord,
    conversation: ChannelConversationRecord,
  ): Promise<boolean> {
    this.prune();
    const last = this.groupNotifiedAt.get(conversation.id);
    if (last !== undefined && this.now() - last < REMINDER_COOLDOWN_MS) return false;

    const targets = this.ownerTargets(account.id).filter((c) => c.kind === "dm");
    if (!targets.length) return false;
    this.groupNotifiedAt.set(conversation.id, this.now());

    const t = this.t();
    const groups = (await this.directory.groupsList(this.signal).catch(() => [])).slice(0, 4);
    const bots = await this.directory.botsList(this.signal).catch(() => []);
    const token = randomBytes(5).toString("hex");
    const buttons: OutboundButton[][] = [];
    if (bots.length >= 2) {
      buttons.push([
        {
          label: t["channels.im.groupSetup.createNew"].replace(
            "{title}",
            conversation.title.slice(0, 24),
          ),
          data: `g:${token}:new`,
        },
      ]);
    }
    for (const [index, g] of groups.entries()) {
      buttons.push([
        {
          label: t["channels.im.groupSetup.bindExisting"].replace("{name}", g.name.slice(0, 24)),
          data: `g:${token}:e:${index}`,
        },
      ]);
    }
    buttons.push([{ label: t["channels.im.groupSetup.block"], data: `g:${token}:blk` }]);

    const message: OutboundMessage = {
      markdown: t["channels.im.groupSetup"].replace("{title}", conversation.title),
      card: { kind: "picker", title: conversation.title, status: "pending" },
      buttons,
    };

    const sentCards: PendingGroupCard["cards"] = [];
    for (const chat of targets) {
      const conn = this.connection(chat.accountId);
      if (!conn) continue;
      try {
        const messageId = await this.outbound.enqueue(
          `${chat.accountId}:${chat.platformChatId}`,
          this.signal,
          () => conn.send(chat.platformChatId, message, this.signal),
        );
        sentCards.push({ accountId: chat.accountId, chatId: chat.platformChatId, messageId });
      } catch (error) {
        this.log.warn({
          module: "channels.onboarding",
          code: (error as { failure?: string }).failure ?? "internal",
        });
      }
    }
    if (!sentCards.length) return false;

    this.groupCards.set(token, {
      token,
      conversationId: conversation.id,
      accountId: account.id,
      title: conversation.title,
      existingGroups: groups.map((g) => ({ id: g.id, name: g.name })),
      cards: sentCards,
      createdAt: this.now(),
    });
    return true;
  }

  /**
   * Sends a pending pairing confirmation card to the owner's DM when a stranger DMs Pi.
   * Throttled: at most 1 owner notification per stranger per hour.
   */
  async notifyStrangerPairing(
    account: ChannelAccountRecord,
    request: ChannelPairingRecord,
  ): Promise<boolean> {
    this.prune();
    const throttleKey = `${account.id}:${request.platformUserId}`;
    const last = this.strangerNotifiedAt.get(throttleKey);
    if (last !== undefined && this.now() - last < REMINDER_COOLDOWN_MS) return false;

    const targets = this.ownerTargets(account.id).filter((c) => c.kind === "dm");
    if (!targets.length) return false;
    this.strangerNotifiedAt.set(throttleKey, this.now());

    const t = this.t();
    const token = randomBytes(5).toString("hex");
    const markdown = [
      `**${t["channels.im.stranger.cardTitle"]}**`,
      t["channels.im.stranger.cardBody"]
        .replace("{name}", request.displayName)
        .replace("{platform}", this.platformName(account.id))
        .replace("{code}", request.code),
    ].join("\n");
    const message: OutboundMessage = {
      markdown,
      card: { kind: "picker", title: t["channels.im.stranger.cardTitle"], status: "pending" },
      buttons: [
        [
          { label: t["channels.pairing.approve"], data: `p:${token}:y` },
          { label: t["channels.pairing.reject"], data: `p:${token}:n` },
        ],
      ],
    };

    const sentCards: PendingPairingCard["cards"] = [];
    for (const chat of targets) {
      const conn = this.connection(chat.accountId);
      if (!conn) continue;
      try {
        const messageId = await this.outbound.enqueue(
          `${chat.accountId}:${chat.platformChatId}`,
          this.signal,
          () => conn.send(chat.platformChatId, message, this.signal),
        );
        sentCards.push({ accountId: chat.accountId, chatId: chat.platformChatId, messageId });
      } catch (error) {
        this.log.warn({
          module: "channels.onboarding",
          code: (error as { failure?: string }).failure ?? "internal",
        });
      }
    }
    if (!sentCards.length) return false;

    this.pairingCards.set(token, {
      token,
      pairingId: request.id,
      accountId: account.id,
      displayName: request.displayName,
      code: request.code,
      cards: sentCards,
      createdAt: this.now(),
    });
    return true;
  }

  /** Handles owner button presses on group onboarding (`g:…`) and stranger pairing (`p:…`) cards. */
  async press(accountId: string, press: ActionPress): Promise<boolean> {
    if (press.data.startsWith("g:")) return this.handleGroupPress(accountId, press);
    if (press.data.startsWith("p:")) return this.handlePairingPress(accountId, press);
    return false;
  }

  private async handleGroupPress(accountId: string, press: ActionPress): Promise<boolean> {
    const match = /^g:([0-9a-f]{10}):(new|blk|e:\d+|d:[oa])$/.exec(press.data);
    if (!match) return false;
    const [, token = "", action = ""] = match;
    const t = this.t();
    const person = this.repos.people.find(accountId, press.sender.id);
    if (press.chatKind !== "dm" || person?.role !== "owner") {
      await press.ack(t["channels.im.approval.ownerOnly"]);
      return true;
    }
    const pending = this.groupCards.get(token);
    if (pending && !this.onCard(pending.cards, accountId, press)) {
      await press.ack(t["channels.im.approval.ownerOnly"]);
      return true;
    }
    if (!pending) {
      await press.ack(t["channels.im.groupSetup.expired"]);
      return true;
    }

    const account = this.repos.accounts.get(pending.accountId);
    if (action === "blk") {
      this.groupCards.delete(token);
      this.repos.conversations.update(pending.conversationId, { status: "blocked" });
      if (account) {
        this.audit({
          kind: "channels.conversation.updated",
          platform: account.platform,
          detail: { conversationId: pending.conversationId, status: "blocked" },
        });
        this.changed(account.platform);
      }
      await this.editCards(
        pending.cards,
        t["channels.im.groupSetup.blocked"].replace("{title}", pending.title),
        "resolved",
      );
      await press.ack();
      return true;
    }

    if (action === "d:o" || action === "d:a") {
      if (!pending.boundTarget) {
        await press.ack(t["channels.im.groupSetup.expired"]);
        return true;
      }
      this.groupCards.delete(token);
      const directors = action === "d:a" ? this.listAuthorizedIds(pending.accountId) : [];
      this.repos.conversations.update(pending.conversationId, {
        status: "active",
        target: pending.boundTarget.target,
        directors,
      });
      if (account) {
        this.audit({
          kind: "channels.conversation.updated",
          platform: account.platform,
          detail: {
            conversationId: pending.conversationId,
            status: "active",
            directorsCount: directors.length,
          },
        });
        this.changed(account.platform);
      }
      const who =
        action === "d:a"
          ? t["channels.im.groupSetup.directorsAuthorized"]
          : t["channels.im.groupSetup.directorsOwner"];
      await this.editCards(
        pending.cards,
        t["channels.im.groupSetup.confirmed"]
          .replace("{title}", pending.title)
          .replace("{target}", pending.boundTarget.name)
          .replace("{who}", who),
        "resolved",
      );
      await press.ack();
      return true;
    }

    let bound: { target: ChannelTarget; name: string } | undefined;
    if (action === "new") {
      try {
        const bots = await this.directory.botsList(this.signal);
        const main = bots.find((b) => b.isMain);
        const others = bots.filter((b) => !b.isMain);
        if (!main || !others.length) {
          await press.ack(t["channels.groups.emptyGroups"]);
          return true;
        }
        const botIds = [main.id, ...others.slice(0, 5).map((b) => b.id)];
        const created = CreatedGroupSchema.parse(
          await this.kernel.dispatch(
            "groups.create",
            {
              name: pending.title.trim().slice(0, 40) || "IM Group",
              botIds,
              coordinatorBotId: main.id,
            },
            { deviceId: "channels", signal: this.signal },
          ),
        );
        this.directory.invalidate();
        bound = { target: { kind: "group", groupId: created.id }, name: created.name };
      } catch {
        await press.ack(t["channels.im.failed"].replace("{name}", pending.title));
        return true;
      }
    } else if (action.startsWith("e:")) {
      const idx = Number(action.slice(2));
      const chosen = pending.existingGroups[idx];
      if (!chosen) {
        await press.ack(t["channels.im.groupSetup.expired"]);
        return true;
      }
      bound = { target: { kind: "group", groupId: chosen.id }, name: chosen.name };
    }
    if (!bound) return true;

    pending.boundTarget = bound;
    this.repos.conversations.update(pending.conversationId, {
      status: "active",
      target: bound.target,
      directors: [],
    });
    if (account) {
      this.audit({
        kind: "channels.conversation.updated",
        platform: account.platform,
        detail: { conversationId: pending.conversationId, status: "active" },
      });
      this.changed(account.platform);
    }

    await this.editCards(
      pending.cards,
      t["channels.im.groupSetup.bound"]
        .replace("{title}", pending.title)
        .replace("{target}", bound.name),
      "pending",
      [
        [
          { label: t["channels.im.groupSetup.directorsOwner"], data: `g:${token}:d:o` },
          { label: t["channels.im.groupSetup.directorsAuthorized"], data: `g:${token}:d:a` },
        ],
      ],
    );
    await press.ack();
    return true;
  }

  private async handlePairingPress(accountId: string, press: ActionPress): Promise<boolean> {
    const match = /^p:([0-9a-f]{10}):([yn])$/.exec(press.data);
    if (!match) return false;
    const [, token = "", decision = "n"] = match;
    const t = this.t();
    const person = this.repos.people.find(accountId, press.sender.id);
    if (press.chatKind !== "dm" || person?.role !== "owner") {
      await press.ack(t["channels.im.approval.ownerOnly"]);
      return true;
    }
    const pending = this.pairingCards.get(token);
    if (pending && !this.onCard(pending.cards, accountId, press)) {
      await press.ack(t["channels.im.approval.ownerOnly"]);
      return true;
    }
    if (!pending) {
      await press.ack(t["channels.im.stranger.expired"]);
      return true;
    }
    this.pairingCards.delete(token);
    const approve = decision === "y";
    try {
      await this.resolvePairing(pending.pairingId, approve);
      const statusText = (
        approve ? t["channels.im.stranger.approved"] : t["channels.im.stranger.declined"]
      ).replace("{name}", pending.displayName);
      await this.editCards(pending.cards, statusText, "resolved");
      await press.ack();
    } catch {
      await this.editCards(pending.cards, t["channels.im.stranger.expired"], "resolved");
      await press.ack(t["channels.im.stranger.expired"]);
    }
    return true;
  }

  /** A press counts only on the exact card this process sent to that owner chat. */
  private onCard(
    cards: { accountId: string; chatId: string; messageId: string }[],
    accountId: string,
    press: ActionPress,
  ) {
    return cards.some(
      (c) =>
        c.accountId === accountId && c.chatId === press.chatId && c.messageId === press.messageId,
    );
  }

  private listAuthorizedIds(accountId: string): string[] {
    const ids: string[] = [];
    let after: string | undefined;
    for (;;) {
      const page = this.repos.people.page(accountId, after, 100);
      for (const p of page.items) if (p.role === "authorized") ids.push(p.id);
      if (!page.nextAfter) break;
      after = page.nextAfter;
    }
    return ids.slice(0, 200);
  }

  private async editCards(
    cards: { accountId: string; chatId: string; messageId: string }[],
    markdown: string,
    status: "pending" | "resolved",
    buttons: OutboundButton[][] = [],
  ) {
    for (const card of cards) {
      const conn = this.connection(card.accountId);
      if (!conn) continue;
      await this.outbound
        .enqueue(`${card.accountId}:${card.chatId}`, this.signal, () =>
          conn.edit(
            card.chatId,
            card.messageId,
            { markdown, buttons, card: { kind: "picker", status } },
            this.signal,
          ),
        )
        .catch(() => {
          // Editing an expired card is best effort; state is already persisted.
        });
    }
  }

  dispose() {
    this.groupCards.clear();
    this.groupNotifiedAt.clear();
    this.pairingCards.clear();
    this.strangerNotifiedAt.clear();
  }
}
