import { type KernelMethodParams, RpcError } from "@pibot/protocol-base";
import {
  ConversationsRepo,
  deleteArchivedTopic,
  TopicCleanupRepo,
  TopicsRepo,
  transaction,
} from "@pibot/storage";
import type { LocalService } from "../../local-service.ts";
import type { ChatService } from "./chat.ts";

/** Archiving changes visibility; deleting removes an already-archived DM topic and its files. */
export class TopicArchiveService {
  constructor(
    private readonly local: LocalService,
    private readonly chat: ChatService,
    private readonly signal: AbortSignal,
    private readonly activeBot: (botId: string) => unknown,
    private readonly sweepTopic: (topicId: string) => Promise<void> = async () => {},
  ) {}

  private topic(
    botId: string,
    topicId: string,
    routineError: "topic_archive_routine" | "topic_delete_routine" = "topic_archive_routine",
  ) {
    this.signal.throwIfAborted();
    this.activeBot(botId);
    const repo = new ConversationsRepo(this.local.deps.db);
    const topic = repo.get(topicId);
    if (topic?.kind !== "dm" || topic.botId !== botId || repo.isInternal(topicId))
      throw new RpcError(-32602, "topic_unavailable");
    if (topic.routineId && this.routineLive(topic.routineId))
      throw new RpcError(-32602, routineError);
    return topic;
  }

  // A deleted routine leaves its topic behind as an ordinary one. Without an owner we cannot tell,
  // so the topic stays pinned as before rather than hiding a task's only conversation.
  private routineLive(routineId: string) {
    const owner = this.local.unattended;
    if (!owner) return true;
    const routine = owner.definition(routineId);
    return !!routine && !routine.deletedAt;
  }

  private assertIdle(
    topicId: string,
    code: "topic_archive_busy" | "topic_delete_busy" = "topic_archive_busy",
  ) {
    if (
      new TopicsRepo(this.local.deps.db).busy(topicId) ||
      this.local.background.repo.conversationBusy(topicId)
    )
      throw new RpcError(-32011, code);
  }

  async archive({ botId, topicId }: KernelMethodParams["topics.archive"]) {
    this.topic(botId, topicId);
    this.assertIdle(topicId);
    // Share the admission barrier with folder changes so a preflight cannot slip past idle.
    await this.chat.changeTopicWorkplace(botId, topicId, async () => {
      transaction(this.local.deps.db, () => {
        const topic = this.topic(botId, topicId);
        this.assertIdle(topicId);
        if (topic.archivedAt) return;
        new ConversationsRepo(this.local.deps.db).archive(topicId);
        this.audit(botId, topicId, "topic.archived");
      });
    });
    this.changed(botId);
    return { ok: true as const };
  }

  async restore({ botId, topicId }: KernelMethodParams["topics.restore"]) {
    this.topic(botId, topicId);
    const topic = transaction(this.local.deps.db, () => {
      const before = this.topic(botId, topicId);
      if (!before.archivedAt) return before;
      new ConversationsRepo(this.local.deps.db).restore(topicId);
      this.audit(botId, topicId, "topic.restored");
      return this.topic(botId, topicId);
    });
    this.changed(botId);
    return topic;
  }

  async delete({ botId, topicId }: KernelMethodParams["topics.delete"]) {
    const initial = this.topic(botId, topicId, "topic_delete_routine");
    if (!initial.archivedAt) throw new RpcError(-32602, "topic_delete_not_archived");
    this.assertIdle(topicId, "topic_delete_busy");
    // Share the admission barrier so a concurrent send, restore or workplace change cannot race.
    await this.chat.changeTopicWorkplace(botId, topicId, async () => {
      transaction(this.local.deps.db, () => {
        const current = this.topic(botId, topicId, "topic_delete_routine");
        if (!current.archivedAt) throw new RpcError(-32602, "topic_delete_not_archived");
        this.assertIdle(topicId, "topic_delete_busy");
        let manifest: ReturnType<typeof deleteArchivedTopic>;
        try {
          manifest = deleteArchivedTopic(this.local.deps.db, botId, topicId);
        } catch (error) {
          if (
            error instanceof TypeError &&
            (error.message === "topic_delete_busy" ||
              error.message === "Cancel pending approvals before deletion")
          )
            throw new RpcError(-32011, "topic_delete_busy");
          throw error;
        }
        if (
          manifest.sessionFiles.length > 0 ||
          manifest.attachments.length > 0 ||
          manifest.attachmentPaths.length > 0
        ) {
          new TopicCleanupRepo(this.local.deps.db).enqueue(botId, topicId, manifest);
        }
        this.audit(botId, topicId, "topic.deleted");
      });
    });
    this.changed(botId);
    this.local.deps.peer.emit("inbox.changed", {});
    await this.sweepTopic(topicId);
    return { ok: true as const };
  }

  private audit(
    botId: string,
    conversationId: string,
    kind: "topic.archived" | "topic.restored" | "topic.deleted",
  ) {
    this.local.approvals.audit.append({
      botId,
      kind,
      summary:
        kind === "topic.archived"
          ? "Topic archived"
          : kind === "topic.restored"
            ? "Topic restored"
            : "Topic deleted",
      detail: { conversationId, actor: "user" },
    });
  }

  private changed(botId: string) {
    const route = { conversationKey: `dm:${botId}` };
    this.local.deps.peer.emit("sidebar.topicsChanged", route);
    this.local.deps.peer.emit("sidebar.changed", route);
  }
}
