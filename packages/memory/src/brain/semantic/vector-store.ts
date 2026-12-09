import type { DatabaseSync } from "node:sqlite";
import type { MemoryOwner } from "@pibot/protocol-base";
import { transaction } from "@pibot/storage/transactions";
import { SemanticError } from "./model-file.ts";

export type SemanticSource = "builtin" | "ollama";
interface Preferences {
  enabled: boolean;
  prompt: "pending" | "offered" | "resolved";
  source: SemanticSource;
  model: string | undefined;
  key: string | undefined;
}
export interface PendingEmbedding {
  id: string;
  text: string;
}

export function decodeVector(data: unknown, dims: unknown): Float32Array | undefined {
  if (
    !(data instanceof Uint8Array) ||
    typeof dims !== "number" ||
    dims < 1 ||
    dims > 4096 ||
    data.byteLength !== dims * 4
  )
    return undefined;
  // Explicit little endian preserves database portability between supported architectures.
  const input = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const vector = Float32Array.from({ length: dims }, (_, i) => input.getFloat32(i * 4, true));
  return vector.every(Number.isFinite) ? vector : undefined;
}

function encodeVector(vector: Float32Array) {
  const value = Buffer.allocUnsafe(vector.length * 4);
  for (let index = 0; index < vector.length; index++)
    value.writeFloatLE(vector[index] ?? 0, index * 4);
  return value;
}

export class VectorStore {
  constructor(private readonly db: DatabaseSync) {}

  read(): Preferences {
    const row = this.db.prepare("SELECT * FROM memory_semantic_settings WHERE id=1").get();
    return {
      enabled: row?.enabled === 1,
      prompt:
        row?.prompt_state === "offered" || row?.prompt_state === "resolved"
          ? row.prompt_state
          : "pending",
      source: row?.source === "ollama" ? "ollama" : "builtin",
      model: typeof row?.model === "string" ? row.model : undefined,
      key: typeof row?.model_key === "string" ? row.model_key : undefined,
    };
  }

  offer(miss: boolean) {
    this.db
      .prepare(`UPDATE memory_semantic_settings SET prompt_state='offered'
      WHERE id=1 AND enabled=0 AND prompt_state='pending' AND (? OR
        (SELECT COUNT(*) FROM scoped_memories WHERE archived_at IS NULL AND
          (expires_at IS NULL OR expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')))>=30)`)
      .run(Number(miss));
  }

  decide(enabled: boolean | undefined, source?: SemanticSource, model?: string, key?: string) {
    transaction(this.db, () => {
      if (enabled === undefined) {
        this.db
          .prepare("UPDATE memory_semantic_settings SET prompt_state='resolved' WHERE id=1")
          .run();
        return;
      }
      const current = this.read();
      if ((key && current.key !== key) || (source && current.source !== source)) this.reset();
      if (enabled !== current.enabled)
        this.db.exec(`INSERT INTO memory_graph_dirty(scope,owner_id)
          SELECT m.scope,m.owner_id FROM scoped_memories m JOIN memory_embeddings v ON v.memory_id=m.id
          GROUP BY m.scope,m.owner_id
          ON CONFLICT(scope,owner_id) DO UPDATE SET version=version+1`);
      this.db
        .prepare(`UPDATE memory_semantic_settings SET enabled=?,prompt_state='resolved',
        source=?, model=?, model_key=? WHERE id=1`)
        .run(
          Number(enabled),
          source ?? current.source,
          model ?? (source && current.source !== source ? null : (current.model ?? null)),
          key ?? (source && current.source !== source ? null : (current.key ?? null)),
        );
    });
  }

  reset() {
    transaction(this.db, () => {
      this.db.exec(`DELETE FROM memory_embeddings;
        INSERT OR IGNORE INTO memory_embedding_pending SELECT id FROM scoped_memories WHERE archived_at IS NULL;`);
    });
  }

  counts() {
    const result = this.db
      .prepare(`SELECT
      (SELECT COUNT(*) FROM memory_embeddings) AS indexed,
      (SELECT COUNT(*) FROM memory_embedding_pending) AS pending`)
      .get();
    return { indexed: Number(result?.indexed ?? 0), pending: Number(result?.pending ?? 0) };
  }

  pending(limit: number): PendingEmbedding[] {
    return this.db
      .prepare(`SELECT m.id,m.text FROM memory_embedding_pending p
      JOIN scoped_memories m ON m.id=p.memory_id WHERE m.archived_at IS NULL ORDER BY p.memory_id LIMIT ?`)
      .all(limit)
      .map((row) => ({ id: String(row.id), text: String(row.text) }));
  }

  commit(key: string, batch: PendingEmbedding[], vectors: Float32Array[]) {
    transaction(this.db, () => {
      const current = this.read();
      if (!current.enabled || current.key !== key) return;
      const insert =
        this.db.prepare(`INSERT OR REPLACE INTO memory_embeddings(memory_id,model_key,dimensions,vector)
        SELECT id,?,?,? FROM scoped_memories WHERE id=? AND text=? AND archived_at IS NULL`);
      const finish = this.db.prepare(`DELETE FROM memory_embedding_pending WHERE memory_id IN
        (SELECT id FROM scoped_memories WHERE id=? AND text=? AND archived_at IS NULL)`);
      for (const [index, note] of batch.entries()) {
        const vector = vectors[index];
        if (!vector?.length) continue;
        insert.run(key, vector.length, encodeVector(vector), note.id, note.text);
        finish.run(note.id, note.text);
      }
    });
  }

  vectors(owners: readonly MemoryOwner[], key: string) {
    const select = this.db.prepare(`SELECT m.id,v.dimensions,v.vector
      FROM scoped_memories m JOIN memory_embeddings v ON v.memory_id=m.id
      WHERE m.scope=? AND m.owner_id=? AND v.model_key=? AND m.archived_at IS NULL
        AND (m.expires_at IS NULL OR m.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      ORDER BY m.id LIMIT 200`);
    return owners.flatMap((owner) =>
      select.all(owner.scope, owner.ownerId, key).flatMap((row) => {
        const vector = decodeVector(row.vector, row.dimensions);
        if (!vector) throw new SemanticError("index");
        return [{ ...owner, id: String(row.id), vector }];
      }),
    );
  }
}
