import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { ChannelConversation, ChannelTarget } from "@pibot/channels-contract";
import { pageById, parseTarget, type Row, targetKey, text } from "./rows.ts";

export interface ChannelConversationRecord extends ChannelConversation {
  platformChatId: string;
}
const conversation = (row: Row): ChannelConversationRecord => ({
  id: String(row.id),
  accountId: String(row.account_id),
  platformChatId: String(row.platform_chat_id),
  kind: String(row.kind) as ChannelConversation["kind"],
  title: String(row.title),
  personId: text(row.person_id),
  target: parseTarget(row.target),
  status: String(row.status) as ChannelConversation["status"],
  directors: JSON.parse(String(row.directors)) as string[],
  lastMessageAt: text(row.last_message_at),
});
/** Platform message ids are kept this long for quote-replies and duplicate checks. */
const MESSAGE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export interface ChannelMessageRecord {
  direction: "in" | "out";
  pibotConversationId: string | null;
  runId: string | null;
  target: ChannelTarget | null;
}

export class ChannelConversationsRepo {
  constructor(private readonly db: DatabaseSync) {}
  get(id: string): ChannelConversationRecord | undefined {
    const row = this.db.prepare("SELECT * FROM channel_conversations WHERE id = ?").get(id);
    return row ? conversation(row as Row) : undefined;
  }
  find(accountId: string, platformChatId: string): ChannelConversationRecord | undefined {
    const row = this.db
      .prepare("SELECT * FROM channel_conversations WHERE account_id = ? AND platform_chat_id = ?")
      .get(accountId, platformChatId);
    return row ? conversation(row as Row) : undefined;
  }
  /** Latest known private chat for platforms whose menu events identify only the operator. */
  dmForPerson(accountId: string, personId: string): ChannelConversationRecord | undefined {
    const row = this.db
      .prepare(
        "SELECT * FROM channel_conversations WHERE account_id = ? AND person_id = ? AND kind = 'dm' ORDER BY last_message_at DESC LIMIT 1",
      )
      .get(accountId, personId);
    return row ? conversation(row as Row) : undefined;
  }
  /** Personal route; never changes the owner's mapped default for an IM group. */
  selectedTarget(conversationId: string, personId: string): ChannelTarget | null {
    const row = this.db
      .prepare(
        "SELECT target FROM channel_selected_targets WHERE channel_conversation_id = ? AND person_id = ?",
      )
      .get(conversationId, personId);
    return row ? parseTarget(row.target) : null;
  }
  setSelectedTarget(conversationId: string, personId: string, target: ChannelTarget | null) {
    if (target) {
      this.db
        .prepare(
          `INSERT INTO channel_selected_targets(channel_conversation_id,person_id,target) VALUES(?,?,?)
           ON CONFLICT(channel_conversation_id,person_id) DO UPDATE SET target = excluded.target`,
        )
        .run(conversationId, personId, targetKey(target));
    } else {
      this.db
        .prepare(
          "DELETE FROM channel_selected_targets WHERE channel_conversation_id = ? AND person_id = ?",
        )
        .run(conversationId, personId);
    }
  }
  /**
   * First message in a chat creates its record. A private chat talks to Pi by default; a group
   * waits for the owner to say what it is for.
   */
  ensure(input: {
    accountId: string;
    platformChatId: string;
    kind: "dm" | "group";
    title: string;
    personId: string | null;
  }): ChannelConversationRecord {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO channel_conversations(id,account_id,platform_chat_id,kind,title,person_id,target,status,directors,last_message_at)
         VALUES(?,?,?,?,?,?,NULL,?,'[]',?)
         ON CONFLICT(account_id,platform_chat_id) DO UPDATE SET
           title = excluded.title,
           person_id = COALESCE(excluded.person_id, channel_conversations.person_id),
           last_message_at = excluded.last_message_at`,
      )
      .run(
        randomUUID(),
        input.accountId,
        input.platformChatId,
        input.kind,
        input.title.slice(0, 200),
        input.personId,
        input.kind === "dm" ? "active" : "pending",
        now,
      );
    return this.find(input.accountId, input.platformChatId) as ChannelConversationRecord;
  }
  page(accountId: string | undefined, after: string | undefined, limit: number) {
    const rows = (
      accountId
        ? this.db
            .prepare(
              "SELECT * FROM channel_conversations WHERE account_id = ? AND id > ? ORDER BY id LIMIT ?",
            )
            .all(accountId, after ?? "", limit + 1)
        : this.db
            .prepare("SELECT * FROM channel_conversations WHERE id > ? ORDER BY id LIMIT ?")
            .all(after ?? "", limit + 1)
    ).map((row) => conversation(row as Row));
    return pageById(rows, limit, (row) => row.id);
  }
  update(
    id: string,
    patch: { target?: ChannelTarget | null; status?: "active" | "blocked"; directors?: string[] },
  ) {
    if (patch.target !== undefined)
      this.db
        .prepare("UPDATE channel_conversations SET target = ? WHERE id = ?")
        .run(patch.target ? targetKey(patch.target) : null, id);
    if (patch.status)
      this.db
        .prepare("UPDATE channel_conversations SET status = ? WHERE id = ?")
        .run(patch.status, id);
    if (patch.directors)
      this.db
        .prepare("UPDATE channel_conversations SET directors = ? WHERE id = ?")
        .run(JSON.stringify([...new Set(patch.directors)]), id);
    return this.get(id);
  }

  /** The Pi Bot conversation a chat (or one topic in it) uses with a target, per person in DMs. */
  thread(conversationId: string, topic: string, target: ChannelTarget): string | undefined {
    const row = this.db
      .prepare(
        "SELECT pibot_conversation_id FROM channel_threads WHERE channel_conversation_id = ? AND topic = ? AND target = ?",
      )
      .get(conversationId, topic, targetKey(target));
    return row ? String(row.pibot_conversation_id) : undefined;
  }
  /** The Bot or group a platform topic was opened for. */
  topicTarget(conversationId: string, topic: string): ChannelTarget | null {
    if (!topic) return null;
    const row = this.db
      .prepare(
        "SELECT target FROM channel_threads WHERE channel_conversation_id = ? AND topic = ? LIMIT 1",
      )
      .get(conversationId, topic);
    return row ? parseTarget(row.target) : null;
  }
  setThread(
    conversationId: string,
    topic: string,
    target: ChannelTarget,
    pibotConversationId: string,
    personId: string | null,
  ) {
    this.db
      .prepare(
        `INSERT INTO channel_threads(channel_conversation_id,topic,target,pibot_conversation_id,person_id,created_at)
         VALUES(?,?,?,?,?,?)
         ON CONFLICT(channel_conversation_id,topic,target) DO UPDATE SET pibot_conversation_id = excluded.pibot_conversation_id`,
      )
      .run(
        conversationId,
        topic,
        targetKey(target),
        pibotConversationId,
        personId,
        new Date().toISOString(),
      );
  }
  /** Where replies to a Pi Bot conversation go back to (a conversation can be linked to several chats). */
  chatsFor(
    pibotConversationId: string,
  ): { conversation: ChannelConversationRecord; topic: string }[] {
    return this.db
      .prepare(
        `SELECT c.*, t.topic AS thread_topic FROM channel_threads t
         JOIN channel_conversations c ON c.id = t.channel_conversation_id
         WHERE t.pibot_conversation_id = ?`,
      )
      .all(pibotConversationId)
      .map((row) => ({
        conversation: conversation(row as Row),
        topic: String((row as Row).thread_topic),
      }));
  }

  /** Returns false when this platform message was already seen (redelivery after reconnect). */
  recordMessage(
    conversationId: string,
    platformMessageId: string,
    message: ChannelMessageRecord,
  ): boolean {
    const result = this.db
      .prepare(
        "INSERT OR IGNORE INTO channel_messages(channel_conversation_id,platform_message_id,direction,pibot_conversation_id,run_id,target,created_at) VALUES(?,?,?,?,?,?,?)",
      )
      .run(
        conversationId,
        platformMessageId,
        message.direction,
        message.pibotConversationId,
        message.runId,
        message.target ? targetKey(message.target) : null,
        new Date().toISOString(),
      );
    return Number(result.changes) > 0;
  }
  message(conversationId: string, platformMessageId: string): ChannelMessageRecord | undefined {
    const row = this.db
      .prepare(
        "SELECT * FROM channel_messages WHERE channel_conversation_id = ? AND platform_message_id = ?",
      )
      .get(conversationId, platformMessageId) as Row | undefined;
    return row
      ? {
          direction: String(row.direction) as "in" | "out",
          pibotConversationId: text(row.pibot_conversation_id),
          runId: text(row.run_id),
          target: parseTarget(row.target),
        }
      : undefined;
  }
  /** Active IM groups mapped by default to `target` (used for group plan milestone delivery). */
  activeGroupsForTarget(target: ChannelTarget): ChannelConversationRecord[] {
    return this.db
      .prepare(
        "SELECT * FROM channel_conversations WHERE kind = 'group' AND status = 'active' AND target = ?",
      )
      .all(targetKey(target))
      .map((row) => conversation(row as Row));
  }
  /** The owners' private chats, most recently used first: default home for approvals and notices. */
  ownerDms(): ChannelConversationRecord[] {
    return this.db
      .prepare(
        `SELECT c.* FROM channel_conversations c JOIN channel_people p ON p.id = c.person_id
         WHERE c.kind = 'dm' AND c.status = 'active' AND p.role = 'owner'
         ORDER BY c.last_message_at DESC`,
      )
      .all()
      .map((row) => conversation(row as Row));
  }
  addApprovalCard(input: {
    approvalId: string;
    channelConversationId: string;
    platformMessageId: string;
    pibotConversationId: string | null;
    allowRun: boolean;
    canAnswer: boolean;
    /** The card offered "always allow"; only then may a press or numbered reply remember. */
    canRemember: boolean;
  }) {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO channel_approval_cards
         (approval_id,channel_conversation_id,platform_message_id,created_at,pibot_conversation_id,allow_run,can_answer,can_remember)
         VALUES(?,?,?,?,?,?,?,?)`,
      )
      .run(
        input.approvalId,
        input.channelConversationId,
        input.platformMessageId,
        new Date().toISOString(),
        input.pibotConversationId,
        Number(input.allowRun),
        Number(input.canAnswer),
        Number(input.canRemember),
      );
  }
  approvalCards(approvalId: string) {
    return this.db
      .prepare(
        `SELECT c.*, a.platform_message_id AS card_message_id, a.pibot_conversation_id, a.allow_run, a.can_answer, a.can_remember
         FROM channel_approval_cards a
         JOIN channel_conversations c ON c.id = a.channel_conversation_id WHERE a.approval_id = ?`,
      )
      .all(approvalId)
      .map((row) => ({
        conversation: conversation(row as Row),
        messageId: String((row as Row).card_message_id),
        pibotConversationId: text(row.pibot_conversation_id),
        allowRun: row.allow_run === 1,
        canAnswer: row.can_answer === 1,
        canRemember: row.can_remember === 1,
      }));
  }
  /**
   * The approval a numbered reply in a private chat answers: the card it quotes, else the newest
   * open card when nothing else was said in that chat since it was sent.
   */
  approvalCardForReply(
    accountId: string,
    platformChatId: string,
    current: { messageId: string; replyTo?: string },
  ): string | undefined {
    const row = current.replyTo
      ? this.db
          .prepare(
            `SELECT a.approval_id FROM channel_approval_cards a
             JOIN channel_conversations c ON c.id = a.channel_conversation_id
             WHERE c.account_id = ? AND c.platform_chat_id = ? AND c.kind = 'dm'
               AND a.platform_message_id = ?`,
          )
          .get(accountId, platformChatId, current.replyTo)
      : this.db
          .prepare(
            `SELECT a.approval_id FROM channel_approval_cards a
             JOIN channel_conversations c ON c.id = a.channel_conversation_id
             WHERE c.account_id = ? AND c.platform_chat_id = ? AND c.kind = 'dm'
               AND NOT EXISTS (SELECT 1 FROM channel_messages m
                 WHERE m.channel_conversation_id = a.channel_conversation_id
                   AND m.created_at > a.created_at AND m.platform_message_id <> ?)
             ORDER BY a.created_at DESC LIMIT 1`,
          )
          .get(accountId, platformChatId, current.messageId);
    return row ? String((row as Row).approval_id) : undefined;
  }
  /** One account's open approval cards, for the startup sweep of approvals that ended unseen. */
  approvalCardsForAccount(accountId: string) {
    return this.db
      .prepare(
        `SELECT c.*, a.approval_id, a.platform_message_id AS card_message_id, a.created_at AS card_created_at
         FROM channel_approval_cards a
         JOIN channel_conversations c ON c.id = a.channel_conversation_id WHERE c.account_id = ?`,
      )
      .all(accountId)
      .map((row) => ({
        approvalId: String((row as Row).approval_id),
        conversation: conversation(row as Row),
        messageId: String((row as Row).card_message_id),
        createdAt: String((row as Row).card_created_at),
      }));
  }
  removeApprovalCard(approvalId: string, channelConversationId: string) {
    this.db
      .prepare(
        "DELETE FROM channel_approval_cards WHERE approval_id = ? AND channel_conversation_id = ?",
      )
      .run(approvalId, channelConversationId);
  }
  removeApprovalCards(approvalId: string) {
    this.db.prepare("DELETE FROM channel_approval_cards WHERE approval_id = ?").run(approvalId);
  }
  pruneMessages(now = Date.now()) {
    this.db
      .prepare("DELETE FROM channel_approval_cards WHERE created_at < ?")
      .run(new Date(now - MESSAGE_RETENTION_MS).toISOString());
    this.db
      .prepare("DELETE FROM channel_messages WHERE created_at < ?")
      .run(new Date(now - MESSAGE_RETENTION_MS).toISOString());
  }
}
