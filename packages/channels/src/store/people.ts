import { randomInt, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  type ChannelPairing,
  type ChannelPerson,
  type ChannelTarget,
  ChannelTargetSchema,
} from "@pibot/channels-contract";
import { transaction } from "@pibot/storage";
import { pageById, type Row } from "./rows.ts";

/** No 0/O/1/I, so a code read aloud or retyped is not mistaken. */
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const PAIRING_TTL_MS = 60 * 60 * 1000;
/** Per account; further requests wait until one expires or is answered (spam guard). */
export const MAX_PENDING_PAIRINGS = 3;

export interface ChannelPersonRecord extends ChannelPerson {
  platformUserId: string;
}
export interface ChannelPairingRecord extends ChannelPairing {
  platformUserId: string;
  platformChatId: string;
}
const person = (row: Row): ChannelPersonRecord => ({
  id: String(row.id),
  accountId: String(row.account_id),
  platformUserId: String(row.platform_user_id),
  displayName: String(row.display_name),
  role: String(row.role) as ChannelPerson["role"],
  allowed:
    row.allowed === null
      ? null
      : ChannelTargetSchema.array().parse(JSON.parse(String(row.allowed))),
  createdAt: String(row.created_at),
});
const pairing = (row: Row): ChannelPairingRecord => ({
  id: String(row.id),
  accountId: String(row.account_id),
  platformUserId: String(row.platform_user_id),
  platformChatId: String(row.platform_chat_id),
  displayName: String(row.display_name),
  code: String(row.code),
  role: String(row.role) as ChannelPairing["role"],
  expiresAt: String(row.expires_at),
});

/** Display metadata never participates in pairing or authorization. */
export function knownChannelName(platformUserId: string, name: string): string | undefined {
  const clean = name
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")
    .trim()
    .slice(0, 200);
  return clean && clean !== platformUserId ? clean : undefined;
}

export class ChannelPeopleRepo {
  constructor(private readonly db: DatabaseSync) {}
  find(accountId: string, platformUserId: string): ChannelPersonRecord | undefined {
    const row = this.db
      .prepare("SELECT * FROM channel_people WHERE account_id = ? AND platform_user_id = ?")
      .get(accountId, platformUserId);
    return row ? person(row as Row) : undefined;
  }
  get(id: string): ChannelPersonRecord | undefined {
    const row = this.db.prepare("SELECT * FROM channel_people WHERE id = ?").get(id);
    return row ? person(row as Row) : undefined;
  }
  owner(accountId: string): ChannelPersonRecord | undefined {
    const row = this.db
      .prepare("SELECT * FROM channel_people WHERE account_id = ? AND role = 'owner'")
      .get(accountId);
    return row ? person(row as Row) : undefined;
  }
  /** Owners across every connected platform: where approvals and notifications can go. */
  owners(): ChannelPersonRecord[] {
    return this.db
      .prepare("SELECT * FROM channel_people WHERE role = 'owner' ORDER BY account_id")
      .all()
      .map((row) => person(row as Row));
  }
  page(accountId: string, after: string | undefined, limit: number) {
    const rows = this.db
      .prepare("SELECT * FROM channel_people WHERE account_id = ? AND id > ? ORDER BY id LIMIT ?")
      .all(accountId, after ?? "", limit + 1)
      .map((row) => person(row as Row));
    return pageById(rows, limit, (row) => row.id);
  }
  updateDisplayName(
    accountId: string,
    platformUserId: string,
    name: string,
    onlyUnresolved = false,
  ): boolean {
    const displayName = knownChannelName(platformUserId, name);
    if (!displayName) return false;
    return transaction(this.db, () => {
      const people = this.db
        .prepare(
          `UPDATE channel_people SET display_name=? WHERE account_id=? AND platform_user_id=? AND display_name<>?
            AND (?=0 OR display_name=platform_user_id OR trim(display_name)='')`,
        )
        .run(displayName, accountId, platformUserId, displayName, onlyUnresolved ? 1 : 0);
      const pairings = this.db
        .prepare(
          `UPDATE channel_pairings SET display_name=? WHERE account_id=? AND platform_user_id=? AND display_name<>?
            AND (?=0 OR display_name=platform_user_id OR trim(display_name)='')`,
        )
        .run(displayName, accountId, platformUserId, displayName, onlyUnresolved ? 1 : 0);
      // A DM title is display metadata as well. Never rewrite group titles or routing fields.
      if (Number(people.changes) > 0)
        this.db
          .prepare(`UPDATE channel_conversations SET title=? WHERE account_id=? AND kind='dm'
        AND person_id IN (SELECT id FROM channel_people WHERE account_id=? AND platform_user_id=?)
        AND title<>?`)
          .run(displayName, accountId, accountId, platformUserId, displayName);
      return Number(people.changes) + Number(pairings.changes) > 0;
    });
  }
  setAllowed(id: string, allowed: ChannelTarget[] | null) {
    this.db
      .prepare("UPDATE channel_people SET allowed = ? WHERE id = ? AND role = 'authorized'")
      .run(allowed === null ? null : JSON.stringify(allowed), id);
  }
  remove(id: string) {
    this.db.prepare("DELETE FROM channel_people WHERE id = ?").run(id);
  }

  pendingPairings(accountId?: string, now = Date.now()): ChannelPairingRecord[] {
    this.db
      .prepare("DELETE FROM channel_pairings WHERE expires_at <= ?")
      .run(new Date(now).toISOString());
    const rows = accountId
      ? this.db
          .prepare("SELECT * FROM channel_pairings WHERE account_id = ? ORDER BY expires_at")
          .all(accountId)
      : this.db.prepare("SELECT * FROM channel_pairings ORDER BY expires_at").all();
    return rows.map((row) => pairing(row as Row));
  }
  pairing(id: string): ChannelPairingRecord | undefined {
    const row = this.db.prepare("SELECT * FROM channel_pairings WHERE id = ?").get(id);
    return row ? pairing(row as Row) : undefined;
  }
  /** A full or recently declined queue must not make replies to the same sender unlimited. */
  claimPairingReply(accountId: string, platformUserId: string, now = Date.now()): boolean {
    return transaction(this.db, () => {
      this.db.prepare("DELETE FROM channel_pairing_replies WHERE expires_at <= ?").run(now);
      const result = this.db
        .prepare(
          `INSERT OR IGNORE INTO channel_pairing_replies(account_id,platform_user_id,expires_at)
           VALUES(?,?,?)`,
        )
        .run(accountId, platformUserId, now + PAIRING_TTL_MS);
      return Number(result.changes) > 0;
    });
  }
  /**
   * A stranger wrote to Pi privately. Repeats reuse the same code; at most three are pending per
   * account. The first person on an account without an owner asks to become the owner.
   */
  requestPairing(
    input: {
      accountId: string;
      platformUserId: string;
      platformChatId: string;
      displayName: string;
    },
    now = Date.now(),
  ): { request: ChannelPairingRecord; created: boolean } | "full" {
    return transaction(this.db, () => {
      const pending = this.pendingPairings(input.accountId, now);
      const existing = pending.find((p) => p.platformUserId === input.platformUserId);
      if (existing) return { request: existing, created: false };
      if (pending.length >= MAX_PENDING_PAIRINGS) return "full";
      const request: ChannelPairingRecord = {
        id: randomUUID(),
        ...input,
        displayName:
          knownChannelName(input.platformUserId, input.displayName) ??
          input.platformUserId.slice(0, 200),
        code: Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join(
          "",
        ),
        role: this.owner(input.accountId) ? "authorized" : "owner",
        expiresAt: new Date(now + PAIRING_TTL_MS).toISOString(),
      };
      this.db
        .prepare(
          "INSERT INTO channel_pairings(id,account_id,platform_user_id,platform_chat_id,display_name,code,role,expires_at) VALUES(?,?,?,?,?,?,?,?)",
        )
        .run(
          request.id,
          request.accountId,
          request.platformUserId,
          request.platformChatId,
          request.displayName,
          request.code,
          request.role,
          request.expiresAt,
        );
      return { request, created: true };
    });
  }
  /** Approving turns the request into a person; the owner role is only granted while none exists. */
  resolvePairing(id: string, approve: boolean, now = Date.now()): ChannelPersonRecord | null {
    return transaction(this.db, () => {
      const request = this.pairing(id);
      this.db.prepare("DELETE FROM channel_pairings WHERE id = ?").run(id);
      if (!request || !approve || Date.parse(request.expiresAt) <= now) return null;
      const role =
        request.role === "owner" && !this.owner(request.accountId) ? "owner" : "authorized";
      const created: ChannelPersonRecord = {
        id: randomUUID(),
        accountId: request.accountId,
        platformUserId: request.platformUserId,
        displayName: request.displayName,
        role,
        // Authorized people start with Pi only; the owner widens it in Settings.
        allowed: role === "owner" ? null : [],
        createdAt: new Date(now).toISOString(),
      };
      this.db
        .prepare(
          "INSERT INTO channel_people(id,account_id,platform_user_id,display_name,role,allowed,created_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(account_id,platform_user_id) DO UPDATE SET role = excluded.role, allowed = excluded.allowed",
        )
        .run(
          created.id,
          created.accountId,
          created.platformUserId,
          created.displayName,
          created.role,
          created.allowed === null ? null : "[]",
          created.createdAt,
        );
      return this.find(created.accountId, created.platformUserId) ?? created;
    });
  }
}
