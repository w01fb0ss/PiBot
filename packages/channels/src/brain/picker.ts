import { randomBytes } from "node:crypto";
import { channelsEn, channelsZh } from "@pibot/channels-contract/i18n";
import type { ChannelAccountRecord, ChannelPersonRecord } from "../store/index.ts";
import type {
  ActionPress,
  ChannelConnection,
  InboundMessage,
  OutboundButton,
} from "./adapters/types.ts";
import type { ChannelLog } from "./context.ts";
import type { OutboundQueue } from "./outbound.ts";
import type { DirectoryEntry } from "./router.ts";
import { channelPickerHeading } from "./switch-card.ts";

const PICKER_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_PICKERS = 200;

export interface PendingPicker {
  token: string;
  account: ChannelAccountRecord;
  person: ChannelPersonRecord;
  channelConversationId: string;
  conversationKind: "dm" | "group";
  originalMessage: InboundMessage;
  text: string;
  options: DirectoryEntry[];
  switching?: boolean;
  cardMessageId?: string;
  createdAt: number;
}

/**
 * Interactive picker cards (`card: { kind: "picker" }`) for ambiguous or close fuzzy `@` mentions.
 * When the original sender picks an option, updates the card and immediately delivers their pending
 * message to the chosen Bot or group.
 */
export class PickerCards {
  private readonly pending = new Map<string, PendingPicker>();

  constructor(
    private readonly outbound: OutboundQueue,
    private readonly connection: (accountId: string) => ChannelConnection | undefined,
    private readonly language: () => "zh" | "en",
    private readonly onPick: (pending: PendingPicker, chosen: DirectoryEntry) => Promise<void>,
    private readonly log: ChannelLog,
    private readonly signal: AbortSignal,
    private readonly now: () => number = () => Date.now(),
  ) {}

  private t() {
    return this.language() === "zh" ? channelsZh : channelsEn;
  }

  private prune() {
    const cutoff = this.now() - PICKER_TTL_MS;
    for (const [k, v] of this.pending) if (v.createdAt < cutoff) this.pending.delete(k);
    while (this.pending.size > MAX_PENDING_PICKERS) {
      const oldest = this.pending.keys().next().value;
      if (oldest !== undefined) this.pending.delete(oldest);
    }
  }

  async send(input: {
    account: ChannelAccountRecord;
    person: ChannelPersonRecord;
    channelConversationId: string;
    conversationKind: "dm" | "group";
    message: InboundMessage;
    name: string;
    text: string;
    options: DirectoryEntry[];
    fuzzy?: boolean;
    switching?: boolean;
  }): Promise<void> {
    this.prune();
    const conn = this.connection(input.account.id);
    if (!conn) return;
    const t = this.t();
    const token = randomBytes(5).toString("hex");
    const options = input.options.slice(0, 8);
    const heading =
      input.switching && !input.name
        ? channelPickerHeading(this.language())
        : (input.fuzzy ? t["channels.im.picker.fuzzy"] : t["channels.im.ambiguous"]).replace(
            "{name}",
            input.name,
          );

    const useButtons = conn.capabilities.buttons;
    const buttons: OutboundButton[][] = [];
    if (useButtons) {
      const maxChoices = conn.platform === "wecom" ? 5 : options.length;
      for (let i = 0; i < Math.min(options.length, maxChoices); i += 2) {
        const row: OutboundButton[] = [];
        for (const item of options.slice(i, Math.min(i + 2, maxChoices))) {
          const idx = options.indexOf(item);
          row.push({ label: item.name.slice(0, 32), data: `c:${token}:${idx}` });
        }
        buttons.push(row);
      }
      buttons.push([{ label: t["channels.im.picker.cancel"], data: `c:${token}:x` }]);
    }

    const markdown =
      useButtons && (conn.platform !== "wecom" || options.length <= 5)
        ? heading
        : [
            heading,
            ...options.map((o, i) => `${i + 1}. ${o.name}`),
            t["channels.im.whoNumbered"],
          ].join("\n");

    const entry: PendingPicker = {
      token,
      account: input.account,
      person: input.person,
      channelConversationId: input.channelConversationId,
      conversationKind: input.conversationKind,
      originalMessage: input.message,
      text: input.text,
      options,
      switching: input.switching,
      createdAt: this.now(),
    };
    this.pending.set(token, entry);

    try {
      const replyTo =
        input.message.rawMeta?.actionMessageId ??
        (input.message.messageId.startsWith("action:") ? undefined : input.message.messageId);
      const cardMessageId = await this.outbound.enqueue(
        `${input.account.id}:${input.message.chatId}`,
        this.signal,
        () =>
          conn.send(
            input.message.chatId,
            {
              markdown,
              ...(input.message.topic ? { topic: input.message.topic } : {}),
              ...(input.message.chatKind === "group" && replyTo ? { replyTo } : {}),
              card: { kind: "picker", title: t["channels.im.whoTitle"], status: "pending" },
              ...(useButtons ? { buttons } : {}),
            },
            this.signal,
          ),
      );
      entry.cardMessageId = cardMessageId;
    } catch (error) {
      this.pending.delete(token);
      this.log.warn({
        module: "channels.picker",
        code: (error as { failure?: string }).failure ?? "internal",
      });
    }
  }

  /** Handles button clicks (`c:<token>:<idx|x>`) on picker cards. */
  async press(accountId: string, press: ActionPress): Promise<boolean> {
    const match = /^c:([0-9a-f]{10}):(\d+|x)$/.exec(press.data);
    if (!match) return false;
    this.prune();
    const [, token = "", choice = "x"] = match;
    const t = this.t();
    const pending = this.pending.get(token);
    if (
      !pending ||
      pending.account.id !== accountId ||
      pending.originalMessage.chatId !== press.chatId
    ) {
      await press.ack(t["channels.im.picker.expired"]);
      return true;
    }
    if (press.sender.id !== pending.originalMessage.sender.id) {
      await press.ack(t["channels.im.picker.senderOnly"]);
      return true;
    }
    this.pending.delete(token);

    if (choice === "x") {
      await this.updateCard(pending, t["channels.im.picker.cancelled"]);
      await press.ack();
      return true;
    }

    const chosen = pending.options[Number(choice)];
    if (!chosen) {
      await press.ack(t["channels.im.picker.expired"]);
      return true;
    }
    await this.updateCard(
      pending,
      pending.switching
        ? t["channels.im.whoTitle"]
        : t["channels.im.picker.selected"].replace("{name}", chosen.name),
    );
    await press.ack();
    await this.onPick(pending, chosen);
    return true;
  }

  /** Numbered-reply fallback for platforms without buttons (e.g. replying "1" or "2"). */
  async tryNumberedReply(accountId: string, m: InboundMessage): Promise<boolean> {
    this.prune();
    const num = /^\s*([1-8])\s*$/.exec(m.text);
    if (!num) return false;
    const idx = Number(num[1]) - 1;
    let matched: PendingPicker | undefined;
    for (const item of this.pending.values()) {
      if (
        item.account.id === accountId &&
        item.originalMessage.chatId === m.chatId &&
        item.originalMessage.topic === m.topic &&
        item.originalMessage.sender.id === m.sender.id
      ) {
        matched = item;
      }
    }
    if (!matched) return false;
    const chosen = matched.options[idx];
    if (!chosen) return false;
    this.pending.delete(matched.token);
    await this.updateCard(
      matched,
      matched.switching
        ? this.t()["channels.im.whoTitle"]
        : this.t()["channels.im.picker.selected"].replace("{name}", chosen.name),
    );
    await this.onPick(matched, chosen);
    return true;
  }

  private async updateCard(pending: PendingPicker, markdown: string) {
    if (!pending.cardMessageId) return;
    const conn = this.connection(pending.account.id);
    if (!conn) return;
    await this.outbound
      .enqueue(`${pending.account.id}:${pending.originalMessage.chatId}`, this.signal, () =>
        conn.edit(
          pending.originalMessage.chatId,
          pending.cardMessageId as string,
          { markdown, buttons: [], card: { kind: "picker", status: "resolved" } },
          this.signal,
        ),
      )
      .catch(() => {
        // Card update is best effort; the selected message is delivered regardless.
      });
  }

  dispose() {
    this.pending.clear();
  }
}
