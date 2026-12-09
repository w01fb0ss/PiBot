// Per-Bot repeat counter for execution-event memory candidates. Stores a hash, never the text.
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

const SEEN_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Counts this candidate for the Bot and says whether it has now been seen at least twice in the
 * last 30 days. A one-off failure, retry or rejection stays quiet instead of becoming a card in
 * 等你处理; one that keeps happening is worth asking about. Only a hash is stored.
 */
export function seenRepeatedly(
  db: DatabaseSync,
  botId: string,
  kind: string,
  text: string,
): boolean {
  const key = createHash("sha256").update(`${kind}\0${text.trim().toLowerCase()}`).digest("hex");
  const now = new Date();
  const cutoff = new Date(now.getTime() - SEEN_WINDOW_MS).toISOString();
  db.prepare("DELETE FROM memory_execution_seen WHERE bot_id=? AND last_seen_at<?").run(
    botId,
    cutoff,
  );
  const row = db
    .prepare(
      `INSERT INTO memory_execution_seen(bot_id,key_hash,seen_count,last_seen_at) VALUES(?,?,1,?)
       ON CONFLICT(bot_id,key_hash) DO UPDATE SET seen_count=seen_count+1,last_seen_at=excluded.last_seen_at
       RETURNING seen_count AS count`,
    )
    .get(botId, key, now.toISOString());
  return Number(row?.count ?? 0) >= 2;
}
