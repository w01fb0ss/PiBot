import type { DatabaseSync } from "node:sqlite";
import type { ChannelTarget } from "@pibot/channels-contract";
import { ConversationsRepo, transaction } from "@pibot/storage";
import { parseTarget, targetKey, text } from "./rows.ts";

export interface GuestScope {
  channelConversationId: string;
  personId: string;
  topic: string;
}

export interface ReplySource extends GuestScope {
  platformMessageId: string;
  platformAccountId: string | null;
  target: ChannelTarget;
  unlabelledBotId?: string;
}

interface RunSource {
  userMessageId: string | null;
  parentRunId: string | null;
  conversationId: string;
  groupId: string | null;
  botId: string;
  botName: string | null;
  automatic: 0 | 1;
  userInput: 0 | 1;
  resumedFrom: string | null;
  dispatchFrom: string | null;
  taskOrigin: string | null;
  answerOf: string | null;
}

/** Follow committed execution links, with a fixed bound even on invalid historical data. */
export class ChannelReplyRoutesRepo {
  constructor(private readonly db: DatabaseSync) {}

  bind(userMessageId: string, rootRunId: string, source: ReplySource) {
    this.db
      .prepare(`INSERT OR IGNORE INTO channel_reply_routes
        (user_message_id,root_run_id,channel_conversation_id,platform_message_id,person_id,platform_account_id,topic,target,unlabelled_bot_id)
        SELECT ?,?,c.id,m.platform_message_id,?,a.platform_account_id,?,?,?
        FROM channel_messages m JOIN channel_conversations c ON c.id=m.channel_conversation_id
        JOIN channel_accounts a ON a.id=c.account_id
        WHERE c.id=? AND m.platform_message_id=? AND m.direction='in'
          AND a.platform_account_id IS ?`)
      .run(
        userMessageId,
        rootRunId,
        source.personId,
        source.topic,
        targetKey(source.target),
        source.unlabelledBotId ?? null,
        source.channelConversationId,
        source.platformMessageId,
        source.platformAccountId,
      );
  }

  resolve(runId: string) {
    const start = this.runSource(runId);
    if (!start) return;
    const seen = new Set<string>();
    let dispatched = false;
    let current: RunSource | undefined = start;
    let id: string | null = runId;
    while (current && id && !seen.has(id) && seen.size < 64) {
      seen.add(id);
      // An automatic wake may retain the task's original user message after a newer desktop
      // answer took over that task. Its actual parent decides which turn caused the wake.
      if (
        current.automatic &&
        current.parentRunId &&
        !current.dispatchFrom &&
        !current.resumedFrom
      ) {
        id = current.parentRunId;
        current = this.runSource(id);
        continue;
      }
      const row = this.db
        .prepare(`SELECT r.*, c.account_id, c.platform_chat_id, c.kind
        FROM channel_reply_routes r JOIN channel_conversations c ON c.id=r.channel_conversation_id
        WHERE r.root_run_id=? OR r.user_message_id=? LIMIT 1`)
        .get(id, current.userMessageId);
      const taskRow =
        !row && current.automatic && !current.userInput && current.taskOrigin
          ? this.db
              .prepare(`SELECT r.*, c.account_id, c.platform_chat_id, c.kind
          FROM channel_reply_routes r JOIN channel_conversations c ON c.id=r.channel_conversation_id
          WHERE r.user_message_id=?`)
              .get(current.taskOrigin)
          : undefined;
      const found = row ?? taskRow;
      if (found) {
        const rootTarget = parseTarget(found.target);
        if (!rootTarget) return;
        const target: ChannelTarget = dispatched
          ? start.groupId
            ? { kind: "group", groupId: start.groupId }
            : { kind: "bot", botId: start.botId }
          : rootTarget;
        return {
          accountId: String(found.account_id),
          channelConversationId: String(found.channel_conversation_id),
          platformMessageId: String(found.platform_message_id),
          personId: String(found.person_id),
          platformAccountId: text(found.platform_account_id),
          chatId: String(found.platform_chat_id),
          topic: String(found.topic),
          replyTo:
            found.kind === "group" && !String(found.platform_message_id).startsWith("action:")
              ? String(found.platform_message_id)
              : undefined,
          pibotConversationId: start.conversationId,
          unlabelledBotId: text(found.unlabelled_bot_id),
          botName: start.botName,
          target,
          rootTarget,
        };
      }
      // A new typed message is a new source. Only a committed hand-off, a recovery receipt or
      // an answer to the run's own question can cross that boundary. Never use the topic,
      // clock, or after_run_id.
      if (current.dispatchFrom) dispatched = true;
      id =
        current.dispatchFrom ??
        current.resumedFrom ??
        current.answerOf ??
        (current.automatic && !current.userInput ? current.parentRunId : null);
      current = id ? this.runSource(id) : undefined;
    }
    return undefined;
  }

  isMain(target: ChannelTarget) {
    return (
      target.kind === "bot" &&
      !!this.db.prepare("SELECT 1 FROM bots WHERE id=? AND is_main=1").get(target.botId)
    );
  }

  isChannelInput(runId: string) {
    return !!this.db
      .prepare(`SELECT 1 FROM runs r JOIN messages m ON m.id=r.user_message_id
      WHERE r.id=? AND json_extract(m.usage,'$.inputOrigin')='channel'`)
      .get(runId);
  }

  guestTarget(scope: GuestScope) {
    if (!scope.topic) return null;
    const row = this.db
      .prepare(`SELECT target FROM channel_guest_topics
      WHERE channel_conversation_id=? AND person_id=? AND topic=? LIMIT 1`)
      .get(scope.channelConversationId, scope.personId, scope.topic);
    return parseTarget(row?.target);
  }

  /** The existing private session for a target, without creating a conversation to list commands. */
  guestConversation(scope: GuestScope, target: ChannelTarget): string | undefined {
    const row = this.db
      .prepare(`SELECT t.pibot_conversation_id FROM channel_guest_topics t
        JOIN conversations c ON c.id=t.pibot_conversation_id
        WHERE t.channel_conversation_id=? AND t.person_id=? AND t.topic=? AND t.target=?
          AND c.archived_at IS NULL`)
      .get(scope.channelConversationId, scope.personId, scope.topic, targetKey(target));
    return row ? String(row.pibot_conversation_id) : undefined;
  }

  guestDm(scope: GuestScope, botId: string) {
    return transaction(this.db, () => {
      const target = targetKey({ kind: "bot", botId });
      const row = this.db
        .prepare(`SELECT t.pibot_conversation_id FROM channel_guest_topics t
        JOIN conversations c ON c.id=t.pibot_conversation_id
        WHERE t.channel_conversation_id=? AND t.person_id=? AND t.topic=? AND t.target=?
          AND c.kind='dm' AND c.bot_id=? AND c.archived_at IS NULL
          AND NOT EXISTS(SELECT 1 FROM messages m WHERE m.conversation_id=c.id AND m.role='user'
            AND COALESCE(json_extract(m.usage,'$.channel.role'),'')<>'authorized')`)
        .get(scope.channelConversationId, scope.personId, scope.topic, target, botId);
      if (row) return String(row.pibot_conversation_id);
      const conversations = new ConversationsRepo(this.db);
      // Preserve the host's implicit selection before the more recent remote topic exists.
      if (!this.db.prepare("SELECT 1 FROM settings WHERE key=?").get(`topic:${botId}`)) {
        const ownerTopic = conversations.currentDm(botId);
        conversations.switchTopic(botId, ownerTopic.id);
      }
      const topic = conversations.create({ botId, workplace: { primary: "home", readonly: [] } });
      this.db
        .prepare(`INSERT INTO channel_guest_topics
        (channel_conversation_id,person_id,topic,target,pibot_conversation_id) VALUES (?,?,?,?,?)
        ON CONFLICT(channel_conversation_id,person_id,topic,target) DO UPDATE
          SET pibot_conversation_id=excluded.pibot_conversation_id`)
        .run(scope.channelConversationId, scope.personId, scope.topic, target, topic.id);
      return topic.id;
    });
  }

  private runSource(runId: string): RunSource | undefined {
    return this.db
      .prepare(`SELECT r.user_message_id AS userMessageId, r.parent_run_id AS parentRunId,
      r.conversation_id AS conversationId, r.group_id AS groupId, r.bot_id AS botId,
      b.name AS botName, r.automatic, COALESCE(m.role='user',0) AS userInput,
      rr.resumed_from AS resumedFrom, o.source_message_id AS taskOrigin,
      (SELECT d.pi_run_id FROM pi_dispatches d WHERE d.target_run_id=r.id LIMIT 1) AS dispatchFrom,
      (SELECT q.run_id FROM messages q WHERE m.role='user'
        AND q.id=json_extract(m.usage,'$.questionMessageId')) AS answerOf
      FROM runs r
      LEFT JOIN bots b ON b.id=r.bot_id
      LEFT JOIN messages m ON m.id=r.user_message_id
      LEFT JOIN run_recovery rr ON rr.run_id=r.id
      LEFT JOIN group_task_origins o ON o.task_id=r.task_id AND o.cycle_id=r.cycle_id
      WHERE r.id=?`)
      .get(runId) as RunSource | undefined;
  }
}
