import type {
  ChannelNotifyEvent,
  ChannelNotifySettings,
  ChannelPlatform,
} from "@pibot/channels-contract";
import { channelsEn, channelsZh } from "@pibot/channels-contract/i18n";
import { z } from "zod";
import type { ChannelConversationRecord } from "../store/index.ts";
import { splitText } from "./adapters/markdown.ts";
import type { ChannelConnection } from "./adapters/types.ts";
import type { ChannelKernelEvent, ChannelKernelPort, ChannelLog, ChannelRepos } from "./context.ts";
import type { ChannelDirectory } from "./directory.ts";
import type { OutboundQueue } from "./outbound.ts";

/** "Reply finished" for one conversation at most this often; later ones fold into the next. */
const MERGE_MS = 30_000;
const SUMMARY_CHARS = 200;
const QUEUE_LIMIT = 50;
const SEEN_LIMIT = 500;

const RoutineRunEventSchema = z.object({
  routineId: z.string().nullable(),
  routineRunId: z.string(),
  runId: z.string().nullable(),
  botId: z.string(),
  status: z.string(),
  conversationId: z.string().nullable(),
  messageId: z.string().nullable(),
});

const RoutineDetailSchema = z.object({
  id: z.string(),
  botId: z.string(),
  name: z.string(),
  imDelivery: z
    .object({
      accountId: z.string(),
      chatId: z.string(),
      topic: z.string().optional(),
    })
    .nullable()
    .optional(),
});

const RoutineRunSummarySchema = z.object({
  id: z.string(),
  status: z.string(),
  summary: z.string().nullable().optional(),
  attentionReason: z.string().nullable().optional(),
  errorCode: z.string().nullable().optional(),
});

const GroupPlanChangedSchema = z.object({
  groupId: z.string(),
  conversationId: z.string(),
  messageId: z.string(),
  card: z.object({
    id: z.string(),
    groupId: z.string(),
    status: z.enum(["pending", "ready", "starting", "started", "modify"]),
    plan: z.object({
      goal: z.string().optional(),
      name: z.string().optional(),
      steps: z.array(z.unknown()).optional(),
    }),
  }),
});

const ChatMessagePlanDoneSchema = z.object({
  botId: z.string(),
  conversationId: z.string(),
  message: z.object({
    content: z.string().optional(),
    usage: z
      .object({
        groupPlanDone: z.object({ workflowRunId: z.string() }),
      })
      .optional(),
  }),
});

const BackgroundCommandEventSchema = z.object({
  id: z.string(),
  botId: z.string(),
  conversationId: z.string().nullable(),
  status: z.string(),
  stopReason: z.string().nullable().optional(),
});

const ExecutionTaskEventSchema = z.object({
  id: z.string(),
  botId: z.string(),
  conversationId: z.string(),
  title: z.string(),
  status: z.string(),
});

export const inQuiet = (quiet: ChannelNotifySettings["quiet"], now = new Date()) => {
  if (!quiet) return false;
  const minute = now.getHours() * 60 + now.getMinutes();
  return quiet.from <= quiet.to
    ? minute >= quiet.from && minute < quiet.to
    : minute >= quiet.from || minute < quiet.to;
};

/**
 * Notices about work that did not start in a messaging app (spec §6a), key group plan milestones
 * posted into mapped IM groups, and completed routine result delivery to configured IM targets.
 * Approvals bypass quiet hours (handled in ApprovalCards); all other notices coalesce into a
 * single merged digest when quiet hours end.
 */
export class Notices {
  private readonly summaries = new Map<string, string>();
  private readonly lastSent = new Map<string, number>();
  private readonly pending = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly seen = new Set<string>();
  private quietQueue: string[] = [];
  private quietTimer?: ReturnType<typeof setInterval>;

  constructor(
    private readonly repos: ChannelRepos,
    private readonly kernel: ChannelKernelPort,
    private readonly directory: ChannelDirectory,
    private readonly connection: (accountId: string) => ChannelConnection | undefined,
    private readonly outbound: OutboundQueue,
    private readonly targets: () => ChannelConversationRecord[],
    private readonly fromChannel: (runId: string) => boolean,
    private readonly opened: () => string | undefined,
    private readonly language: () => "zh" | "en",
    private readonly audit: (event: {
      kind: string;
      platform: ChannelPlatform;
      detail?: Record<string, string>;
    }) => void,
    private readonly log: ChannelLog,
    private readonly signal: AbortSignal,
    private readonly clock: () => Date = () => new Date(),
    quietCheckMs = 60_000,
  ) {
    this.quietTimer = setInterval(() => this.flushQuiet(), quietCheckMs);
    this.quietTimer.unref?.();
  }

  private t() {
    return this.language() === "zh" ? channelsZh : channelsEn;
  }

  private rememberSeen(key: string): boolean {
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    while (this.seen.size > SEEN_LIMIT) {
      const oldest = this.seen.values().next().value;
      if (oldest !== undefined) this.seen.delete(oldest);
    }
    return true;
  }

  /**
   * Used by QuestionCards for desktop-initiated questions: if quiet hours are active, queues the
   * notice for the end-of-quiet digest and returns true; otherwise returns false so the live card sends.
   */
  deferIfQuiet(text: string): boolean {
    if (!inQuiet(this.repos.settings.notify().quiet, this.clock())) return false;
    if (this.quietQueue.length < QUEUE_LIMIT) this.quietQueue.push(text);
    return true;
  }

  handle(event: ChannelKernelEvent) {
    if (event.method === "routine.run") {
      void this.onRoutineRun(event.payload);
      return;
    }
    if (event.method === "groups.plan.changed") {
      void this.onGroupPlanChanged(event.payload);
      return;
    }
    if (event.method === "chat.message") {
      void this.onChatMessage(event.payload);
      return;
    }
    if (event.method === "backgroundCommands.changed") {
      void this.onBackgroundCommand(event.payload);
      return;
    }
    if (event.method === "execution.task.changed") {
      void this.onExecutionTask(event.payload);
      return;
    }

    const p = event.payload as {
      runId?: string;
      botId?: string;
      conversationId?: string;
      groupId?: string;
      text?: string;
      code?: string;
    };
    if (!p.runId || !p.botId || this.fromChannel(p.runId)) return;
    if (event.method === "chat.delta") {
      // Runs that never finish (crash, restart) must not pile up here.
      if (this.summaries.size > 500)
        this.summaries.delete(this.summaries.keys().next().value as string);
      const so = this.summaries.get(p.runId) ?? "";
      if (so.length < SUMMARY_CHARS)
        this.summaries.set(p.runId, (so + (p.text ?? "")).slice(0, SUMMARY_CHARS));
      return;
    }
    if (event.method !== "chat.done" && event.method !== "chat.error") return;
    const summary = this.summaries.get(p.runId);
    this.summaries.delete(p.runId);
    // A person stopping their own run is not news; group members' inner turns are not either.
    if (event.method === "chat.error" && p.code === "aborted") return;
    if (p.groupId || !p.conversationId || p.conversationId === this.opened()) return;
    const kind: ChannelNotifyEvent = event.method === "chat.done" ? "reply_done" : "run_failed";
    this.schedule(kind, p.botId, p.conversationId, summary);
  }

  private async onRoutineRun(payload: unknown) {
    const parsed = RoutineRunEventSchema.safeParse(payload);
    if (!parsed.success) return;
    const { routineId, routineRunId, botId, status } = parsed.data;
    if (status !== "done" && status !== "failed" && status !== "timeout") return;
    if (!this.rememberSeen(`routine:${routineRunId}:${status}`)) return;

    let routine: z.infer<typeof RoutineDetailSchema> | undefined;
    let summary: string | undefined;
    if (routineId) {
      try {
        routine = RoutineDetailSchema.parse(
          await this.kernel.dispatch(
            "routines.get",
            { id: routineId },
            { deviceId: "channels", signal: this.signal },
          ),
        );
      } catch {
        // Routine may have been deleted; continue with fallback title.
      }
      try {
        const runs = z
          .array(RoutineRunSummarySchema)
          .parse(
            await this.kernel.dispatch(
              "routines.runs",
              { id: routineId, limit: 10 },
              { deviceId: "channels", signal: this.signal },
            ),
          );
        const matched = runs.find((r) => r.id === routineRunId);
        summary = (
          matched?.attentionReason ||
          matched?.summary ||
          matched?.errorCode ||
          undefined
        )?.trim();
      } catch {
        // Optional summary lookup; notification and delivery still proceed.
      }
    }

    const t = this.t();
    const title = routine?.name ?? routineId ?? "Routine";
    const botName =
      (await this.directory
        .name({ kind: "bot", botId: routine?.botId ?? botId }, this.signal)
        .catch(() => undefined)) ?? "Pi";

    // 1. Explicit Routine IM Delivery: post result directly to configured IM chat under Bot identity.
    const imDelivery = routine?.imDelivery;
    let deliveredAccountChat: string | undefined;
    if (imDelivery) {
      const conn = this.connection(imDelivery.accountId);
      const account = this.repos.accounts.get(imDelivery.accountId);
      // Results go only to a confirmed IM group or the owner's own private chat, never to a
      // contact's DM or an unknown chat id.
      const chat = this.repos.conversations.find(imDelivery.accountId, imDelivery.chatId);
      const destination =
        chat?.status === "active" &&
        (chat.kind === "group" || chat.personId === this.repos.people.owner(chat.accountId)?.id);
      if (conn && account && destination) {
        const head =
          status === "done"
            ? t["channels.im.routine.resultHead"].replace("{title}", title)
            : t["channels.im.routine.failedHead"].replace("{title}", title);
        const markdown = summary ? `${head}\n${summary}` : head;
        try {
          for (const part of splitText(markdown, conn.maxText))
            await this.outbound.enqueue(
              `${imDelivery.accountId}:${imDelivery.chatId}`,
              this.signal,
              () =>
                conn.send(
                  imDelivery.chatId,
                  {
                    markdown: part,
                    label: botName,
                    sender: { botId: routine?.botId ?? botId, name: botName },
                    ...(imDelivery.topic ? { topic: imDelivery.topic } : {}),
                    card: { kind: "reply" },
                  },
                  this.signal,
                ),
            );
          deliveredAccountChat = `${imDelivery.accountId}:${imDelivery.chatId}`;
          // Audit without ever logging the message body.
          this.audit({
            kind: "channels.routine_delivered",
            platform: account.platform,
            detail: {
              routineId: routineId ?? "",
              routineRunId,
              botId: routine?.botId ?? botId,
              status,
              length: String(markdown.length),
              ...(routine?.name ? { label: routine.name } : {}),
            },
          });
        } catch (error) {
          this.log.warn({
            module: "channels.notices",
            code: (error as { failure?: string }).failure ?? "internal",
          });
        }
      }
    }

    // 2. Owner DM notification for routine_done / routine_failed (respects toggle & quiet hours).
    const settings = this.repos.settings.notify();
    if (!settings.events.routine_done) return;
    const noticeHead = (
      status === "done"
        ? t["channels.im.notice.routine_done"]
        : t["channels.im.notice.routine_failed"]
    ).replace("{title}", title);
    const noticeText =
      settings.summaries && summary
        ? `${noticeHead}\n${summary.slice(0, SUMMARY_CHARS)}${summary.length > SUMMARY_CHARS ? "…" : ""}`
        : noticeHead;
    // Skip duplicate notice to an owner DM that just received the full routine delivery.
    this.deliver(noticeText, deliveredAccountChat);
  }

  private async onGroupPlanChanged(payload: unknown) {
    const parsed = GroupPlanChangedSchema.safeParse(payload);
    if (!parsed.success) return;
    const { groupId, conversationId, card } = parsed.data;
    if (card.status !== "pending" && card.status !== "started") return;

    const t = this.t();
    const title =
      (await this.directory.name({ kind: "group", groupId }, this.signal).catch(() => undefined)) ??
      groupId;
    const goal = card.plan.goal?.trim() || card.plan.name?.trim() || title;
    const steps = String(card.plan.steps?.length ?? 0);

    // 1. Deliver key plan milestone to any mapped active IM group.
    if (this.rememberSeen(`milestone:${card.id}:${card.status}`)) {
      const milestoneText =
        card.status === "pending"
          ? `${t["channels.im.notice.group_plan"].replace("{title}", title)}\n${goal}\n（${t["channels.im.openInPiBot"]}）`
          : `${t["channels.im.notice.group_plan_started"]
              .replace("{title}", title)
              .replace("{goal}", goal)
              .replace("{steps}", steps)}\n（${t["channels.im.openInPiBot"]}）`;
      await this.sendToMappedImGroups(groupId, conversationId, milestoneText, title);
    }

    // 2. Owner DM notice when the plan needs owner decision (respects toggle, foreground, quiet hours).
    if (card.status !== "pending") return;
    if (!this.rememberSeen(`plan:${card.id}:pending`)) return;
    if (conversationId === this.opened()) return;
    const settings = this.repos.settings.notify();
    if (!settings.events.group_plan) return;
    const head = t["channels.im.notice.group_plan"].replace("{title}", title);
    const body = settings.summaries
      ? `${head}\n${goal.slice(0, SUMMARY_CHARS)}\n（${t["channels.im.openInPiBot"]}）`
      : `${head}（${t["channels.im.openInPiBot"]}）`;
    this.deliver(body);
  }

  private async onChatMessage(payload: unknown) {
    const parsed = ChatMessagePlanDoneSchema.safeParse(payload);
    if (!parsed.success) return;
    const { botId, conversationId, message } = parsed.data;
    const workflowRunId = message.usage?.groupPlanDone.workflowRunId;
    if (!workflowRunId) return;
    const groups = await this.directory.groupsList(this.signal).catch(() => []);
    const group = groups.find((g) => g.conversationId === conversationId);
    if (!group) return;

    const t = this.t();
    const botName =
      (await this.directory.name({ kind: "bot", botId }, this.signal).catch(() => undefined)) ??
      group.name;

    if (this.rememberSeen(`milestone:${workflowRunId}:done`)) {
      const text = `${t["channels.im.notice.group_plan_done"].replace("{title}", group.name)}（${t["channels.im.openInPiBot"]}）`;
      await this.sendToMappedImGroups(group.id, conversationId, text, botName, botId);
    }

    if (!this.rememberSeen(`plan:${workflowRunId}:done`)) return;
    if (conversationId === this.opened()) return;
    const settings = this.repos.settings.notify();
    if (!settings.events.group_plan) return;
    const head = t["channels.im.notice.group_plan_done"].replace("{title}", group.name);
    const summary = message.content?.trim();
    const body =
      settings.summaries && summary
        ? `${head}\n${summary.slice(0, SUMMARY_CHARS)}${summary.length > SUMMARY_CHARS ? "…" : ""}`
        : `${head}（${t["channels.im.openInPiBot"]}）`;
    this.deliver(body);
  }

  private async onBackgroundCommand(payload: unknown) {
    const parsed = BackgroundCommandEventSchema.safeParse(payload);
    if (!parsed.success) return;
    const { id, botId, conversationId, status, stopReason } = parsed.data;
    if (status === "running" || stopReason === "user") return;
    if (!this.rememberSeen(`bgcmd:${id}:${status}`)) return;
    if (conversationId && conversationId === this.opened()) return;
    const settings = this.repos.settings.notify();
    if (!settings.events.background_done) return;
    const bot =
      (await this.directory.name({ kind: "bot", botId }, this.signal).catch(() => undefined)) ??
      "Pi";
    this.deliver(this.t()["channels.im.notice.background_done"].replace("{bot}", bot));
  }

  private async onExecutionTask(payload: unknown) {
    const parsed = ExecutionTaskEventSchema.safeParse(payload);
    if (!parsed.success) return;
    const { id, botId, conversationId, title, status } = parsed.data;
    if (status !== "done" && status !== "error") return;
    if (!this.rememberSeen(`bgtask:${id}:${status}`)) return;
    if (conversationId === this.opened()) return;
    const settings = this.repos.settings.notify();
    if (!settings.events.background_done) return;
    const bot =
      (await this.directory.name({ kind: "bot", botId }, this.signal).catch(() => undefined)) ??
      "Pi";
    const head = this.t()["channels.im.notice.background_done"].replace("{bot}", bot);
    this.deliver(settings.summaries && title ? `${head}\n${title}` : head);
  }

  private async sendToMappedImGroups(
    groupId: string,
    pibotConversationId: string,
    markdown: string,
    label: string,
    botId?: string,
  ) {
    const seen = new Set<string>();
    const destinations: { accountId: string; chatId: string; topic: string }[] = [];
    for (const chat of this.repos.conversations.activeGroupsForTarget({ kind: "group", groupId })) {
      const k = `${chat.accountId}:${chat.platformChatId}:`;
      if (seen.has(k)) continue;
      seen.add(k);
      destinations.push({ accountId: chat.accountId, chatId: chat.platformChatId, topic: "" });
    }
    for (const linked of this.repos.conversations.chatsFor(pibotConversationId)) {
      if (linked.conversation.kind !== "group" || linked.conversation.status !== "active") continue;
      const k = `${linked.conversation.accountId}:${linked.conversation.platformChatId}:${linked.topic}`;
      if (seen.has(k)) continue;
      seen.add(k);
      destinations.push({
        accountId: linked.conversation.accountId,
        chatId: linked.conversation.platformChatId,
        topic: linked.topic,
      });
    }
    for (const dest of destinations) {
      const conn = this.connection(dest.accountId);
      if (!conn) continue;
      void this.outbound
        .enqueue(`${dest.accountId}:${dest.chatId}`, this.signal, () =>
          conn.send(
            dest.chatId,
            {
              markdown,
              label,
              sender: { ...(botId ? { botId } : {}), name: label },
              ...(dest.topic ? { topic: dest.topic } : {}),
              card: { kind: "notice" },
            },
            this.signal,
          ),
        )
        .catch((error: { failure?: string }) =>
          this.log.warn({ module: "channels.notices", code: error?.failure ?? "internal" }),
        );
    }
  }

  private schedule(
    kind: ChannelNotifyEvent,
    botId: string,
    conversationId: string,
    summary?: string,
  ) {
    const settings = this.repos.settings.notify();
    if (!settings.events[kind]) return;
    const key = `${kind}:${conversationId}`;
    const wait = (this.lastSent.get(key) ?? 0) + MERGE_MS - Date.now();
    clearTimeout(this.pending.get(key));
    const send = () => {
      this.pending.delete(key);
      this.lastSent.set(key, Date.now());
      void this.compose(kind, botId, settings.summaries ? summary : undefined).then((text) =>
        this.deliver(text),
      );
    };
    if (wait <= 0) send();
    else this.pending.set(key, setTimeout(send, wait));
  }

  private async compose(kind: ChannelNotifyEvent, botId: string, summary?: string) {
    const t = this.t();
    const bot =
      (await this.directory.name({ kind: "bot", botId }, this.signal).catch(() => undefined)) ??
      "Pi";
    const key =
      kind === "run_failed" ? "channels.im.notice.run_failed" : "channels.im.notice.reply_done";
    const head = t[key].replace("{bot}", bot);
    return summary?.trim()
      ? `${head}\n${summary.trim()}${summary.length >= SUMMARY_CHARS ? "…" : ""}`
      : head;
  }

  private deliver(text: string, skipAccountChat?: string) {
    if (inQuiet(this.repos.settings.notify().quiet, this.clock())) {
      if (this.quietQueue.length < QUEUE_LIMIT) this.quietQueue.push(text);
      return;
    }
    this.send(text, skipAccountChat);
  }

  /** Flushes deferred notices as a single merged digest once quiet hours end. */
  flushQuiet() {
    if (!this.quietQueue.length || inQuiet(this.repos.settings.notify().quiet, this.clock()))
      return;
    const items = this.quietQueue;
    this.quietQueue = [];
    const header = this.t()["channels.im.notice.quietDigest"].replace(
      "{count}",
      String(items.length),
    );
    const merged =
      items.length === 1
        ? (items[0] as string)
        : [header, ...items.map((item) => `• ${item}`)].join("\n");
    this.send(merged);
  }

  private send(text: string, skipAccountChat?: string) {
    for (const chat of this.targets()) {
      if (skipAccountChat && `${chat.accountId}:${chat.platformChatId}` === skipAccountChat)
        continue;
      const connection = this.connection(chat.accountId);
      if (!connection) continue;
      for (const markdown of splitText(text, connection.maxText)) {
        void this.outbound
          .enqueue(`${chat.accountId}:${chat.platformChatId}`, this.signal, async () => {
            if (
              this.connection(chat.accountId) !== connection ||
              this.repos.people.owner(chat.accountId)?.id !== chat.personId
            )
              return;
            await connection.send(
              chat.platformChatId,
              { markdown, card: { kind: "notice" } },
              this.signal,
            );
          })
          .catch((error: { failure?: string }) =>
            this.log.warn({ module: "channels.notices", code: error?.failure ?? "internal" }),
          );
      }
    }
  }

  dispose() {
    clearInterval(this.quietTimer);
    for (const timer of this.pending.values()) clearTimeout(timer);
    this.pending.clear();
    this.summaries.clear();
    this.seen.clear();
    this.quietQueue = [];
  }
}
