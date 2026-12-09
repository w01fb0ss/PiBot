import type { DatabaseSync } from "node:sqlite";

export interface ChannelGroupScope {
  channelConversationId: string;
  personId: string;
  topic: string;
}

/** The private topic stays tied to the actual sender and their current grant. */
export class ChannelGroupScopes {
  constructor(private readonly db: DatabaseSync) {}

  source(groupId: string): string | null | undefined {
    const row = this.db
      .prepare(
        `SELECT source_group_id, channel_conversation_id, person_id, active FROM channel_group_scopes
         WHERE group_id=?`,
      )
      .get(groupId);
    if (!row) return undefined;
    if (row.active !== 1 || !row.source_group_id || !row.channel_conversation_id || !row.person_id)
      return null;
    const source = String(row.source_group_id);
    return this.permitted(source, String(row.channel_conversation_id), String(row.person_id))
      ? source
      : null;
  }

  permitted(source: string, conversationId: string, personId: string): boolean {
    return !!this.db
      .prepare(
        `SELECT 1 FROM channel_people AS p
         JOIN channel_conversations AS c ON c.account_id=p.account_id
         JOIN channel_accounts AS a ON a.id=p.account_id
         WHERE p.id=? AND c.id=? AND p.role='authorized' AND c.status='active' AND a.enabled=1
           AND (c.kind='group' OR c.person_id=p.id)
           AND (p.allowed IS NULL OR EXISTS (
             SELECT 1 FROM json_each(p.allowed) WHERE json_extract(value,'$.kind')='group'
               AND json_extract(value,'$.groupId')=?
           ))`,
      )
      .get(personId, conversationId, source);
  }

  current(source: string, scope: ChannelGroupScope): string | undefined {
    const row = this.db
      .prepare(
        `SELECT group_id FROM channel_group_scopes WHERE source_group_id=?
         AND channel_conversation_id=? AND person_id=? AND topic=? AND active=1`,
      )
      .get(source, scope.channelConversationId, scope.personId, scope.topic);
    return row ? String(row.group_id) : undefined;
  }

  bind(groupId: string, source: string, scope: ChannelGroupScope) {
    this.db
      .prepare(
        `INSERT INTO channel_group_scopes(group_id,source_group_id,channel_conversation_id,person_id,topic)
         VALUES(?,?,?,?,?)`,
      )
      .run(groupId, source, scope.channelConversationId, scope.personId, scope.topic);
  }
}
