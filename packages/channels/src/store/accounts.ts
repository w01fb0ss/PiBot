import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { ChannelPlatform } from "@pibot/channels-contract";
import { transaction } from "@pibot/storage";
import { type Row, text } from "./rows.ts";

export interface ChannelAccountRecord {
  id: string;
  platform: ChannelPlatform;
  label: string | null;
  enabled: boolean;
  cursor: string | null;
  platformAccountId: string | null;
  createdAt: string;
}
const record = (row: Row): ChannelAccountRecord => ({
  id: String(row.id),
  platform: String(row.platform) as ChannelPlatform,
  label: text(row.label),
  enabled: Number(row.enabled) === 1,
  cursor: text(row.cursor),
  platformAccountId: text(row.platform_account_id),
  createdAt: String(row.created_at),
});

export class ChannelAccountsRepo {
  constructor(private readonly db: DatabaseSync) {}
  list(): ChannelAccountRecord[] {
    return this.db
      .prepare("SELECT * FROM channel_accounts ORDER BY created_at, id")
      .all()
      .map((row) => record(row as Row));
  }
  get(id: string): ChannelAccountRecord | undefined {
    const row = this.db.prepare("SELECT * FROM channel_accounts WHERE id = ?").get(id);
    return row ? record(row as Row) : undefined;
  }
  byPlatform(platform: ChannelPlatform): ChannelAccountRecord | undefined {
    const row = this.db.prepare("SELECT * FROM channel_accounts WHERE platform = ?").get(platform);
    return row ? record(row as Row) : undefined;
  }
  /** Reconnecting a platform keeps its people and chat mappings (one Pi per platform). */
  upsert(platform: ChannelPlatform, label: string | null, platformAccountId?: string) {
    return transaction(this.db, () => {
      const existing = this.byPlatform(platform);
      if (existing) return this.updateIdentity(existing, label, platformAccountId, true);
      const created: ChannelAccountRecord = {
        id: randomUUID(),
        platform,
        label,
        enabled: true,
        cursor: null,
        platformAccountId: platformAccountId ?? null,
        createdAt: new Date().toISOString(),
      };
      this.db
        .prepare(
          `INSERT INTO channel_accounts(id,platform,label,enabled,cursor,platform_account_id,created_at)
           VALUES(?,?,?,1,NULL,?,?)`,
        )
        .run(created.id, platform, label, created.platformAccountId, created.createdAt);
      return created;
    });
  }
  setEnabled(id: string, enabled: boolean) {
    this.db
      .prepare("UPDATE channel_accounts SET enabled = ? WHERE id = ?")
      .run(enabled ? 1 : 0, id);
  }
  bindIdentity(id: string, label: string | null, platformAccountId?: string) {
    transaction(this.db, () => {
      const existing = this.get(id);
      if (existing) this.updateIdentity(existing, label, platformAccountId, false);
    });
  }
  private updateIdentity(
    existing: ChannelAccountRecord,
    label: string | null,
    platformAccountId: string | undefined,
    replacingCredentials: boolean,
  ) {
    const changed =
      platformAccountId !== undefined &&
      platformAccountId !== existing.platformAccountId &&
      (existing.platformAccountId !== null || replacingCredentials);
    if (changed) {
      // Message ids and outstanding codes belong to the old bot. Retain the owner's
      // configured people and routes, which are keyed by the platform's people and chats.
      this.db
        .prepare(
          `DELETE FROM channel_messages WHERE channel_conversation_id IN
           (SELECT id FROM channel_conversations WHERE account_id = ?)`,
        )
        .run(existing.id);
      this.db
        .prepare(
          `DELETE FROM channel_approval_cards WHERE channel_conversation_id IN
           (SELECT id FROM channel_conversations WHERE account_id = ?)`,
        )
        .run(existing.id);
      this.db.prepare("DELETE FROM channel_pairings WHERE account_id = ?").run(existing.id);
    }
    const account: ChannelAccountRecord = {
      ...existing,
      label,
      enabled: replacingCredentials || existing.enabled,
      cursor: changed ? null : existing.cursor,
      platformAccountId: platformAccountId ?? existing.platformAccountId,
    };
    this.db
      .prepare(
        `UPDATE channel_accounts SET label = ?, enabled = ?, cursor = ?, platform_account_id = ?
         WHERE id = ?`,
      )
      .run(label, account.enabled ? 1 : 0, account.cursor, account.platformAccountId, account.id);
    return account;
  }
  setCursor(id: string, cursor: string | null) {
    this.db.prepare("UPDATE channel_accounts SET cursor = ? WHERE id = ?").run(cursor, id);
  }
  /** Cascades to people, pairings and chat mappings; Pi Bot conversations are not touched. */
  remove(id: string) {
    this.db.prepare("DELETE FROM channel_accounts WHERE id = ?").run(id);
  }
}
