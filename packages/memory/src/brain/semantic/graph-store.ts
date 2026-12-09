import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  MemoryEvidenceRefSchema,
  type MemoryGraphEdge,
  type MemoryGraphNode,
  type MemoryOwner,
  type MemoryScope,
} from "@pibot/protocol-base";
import { transaction } from "@pibot/storage/transactions";
import { z } from "zod";
import { extractConditionKey } from "../memory-conflict.ts";
import type { ComputedGraph, GraphFact } from "./graph-compute.ts";
import { decodeVector } from "./vector-store.ts";

interface DirtyScope extends MemoryOwner {
  version: number;
}

const sourceRefs = z.array(z.object({ messageId: z.string().nullable() })).max(100);
const evidenceRefs = z.array(MemoryEvidenceRefSchema).max(5);

function references(row: Record<string, unknown>) {
  const refs = new Set<string>();
  if (typeof row.source_message_id === "string") refs.add(`message:${row.source_message_id}`);
  const sources = sourceRefs.safeParse(JSON.parse(String(row.sources_json ?? "[]")));
  for (const entry of sources.data ?? [])
    if (entry.messageId) refs.add(`message:${entry.messageId}`);
  const evidence = evidenceRefs.safeParse(JSON.parse(String(row.evidence_json ?? "[]")));
  for (const entry of evidence.data ?? [])
    if (entry.kind !== "audit") refs.add(`${entry.kind}:${entry.id}`);
  return [...refs];
}

export class GraphStore {
  constructor(private readonly db: DatabaseSync) {}

  next(waitForVectors: boolean): DirtyScope | undefined {
    const row = this.db
      .prepare(`SELECT d.* FROM memory_graph_dirty d WHERE (?=0 OR NOT EXISTS (
      SELECT 1 FROM scoped_memories m JOIN memory_embedding_pending p ON p.memory_id=m.id
      WHERE m.scope=d.scope AND m.owner_id=d.owner_id
    )) ORDER BY d.scope,d.owner_id LIMIT 1`)
      .get(Number(waitForVectors));
    return (
      row && {
        scope: row.scope as MemoryScope,
        ownerId: String(row.owner_id),
        version: Number(row.version),
      }
    );
  }

  facts({ scope, ownerId }: MemoryOwner, model: string | undefined): GraphFact[] {
    const rows = this.db
      .prepare(`SELECT m.*,v.vector,v.dimensions
      FROM scoped_memories m LEFT JOIN memory_embeddings v ON v.memory_id=m.id AND v.model_key=?
      WHERE m.scope=? AND m.owner_id=? AND
        (m.archived_at IS NULL OR m.superseded_by_id IS NOT NULL OR m.supersedes_id IS NOT NULL)
      ORDER BY m.archived_at IS NOT NULL,m.updated_at DESC,m.id LIMIT 1000`)
      .all(model ?? null, scope, ownerId);
    const ids = new Set(rows.map((row) => row.id));
    // A deleted or moved note cannot leave an edge in its former owner's graph.
    const now = Date.now();
    return rows
      .map((row) => ({
        id: String(row.id),
        text: String(row.text),
        normalized: String(row.normalized_text),
        condition: extractConditionKey(
          String(row.text),
          typeof row.condition_note === "string" ? row.condition_note : null,
        ),
        supersedesId:
          typeof row.supersedes_id === "string" && ids.has(row.supersedes_id)
            ? row.supersedes_id
            : null,
        supersededById:
          typeof row.superseded_by_id === "string" && ids.has(row.superseded_by_id)
            ? row.superseded_by_id
            : null,
        archived:
          row.archived_at != null ||
          (row.expires_at != null && Date.parse(String(row.expires_at)) <= now),
        references: references(row),
        vector: decodeVector(row.vector, row.dimensions),
      }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  together({ scope, ownerId }: MemoryOwner): Array<[string, string, number]> {
    return this.db
      .prepare(`WITH recent(run_id) AS MATERIALIZED (
        SELECT DISTINCT o.run_id FROM memory_recall_observations o
        JOIN scoped_memories m ON m.id=o.memory_id
        WHERE m.scope=? AND m.owner_id=? AND o.used_at IS NOT NULL
        ORDER BY o.run_id DESC LIMIT 128
      ), used AS MATERIALIZED (
        SELECT o.run_id,o.memory_id FROM recent r JOIN memory_recall_observations o ON o.run_id=r.run_id
        JOIN scoped_memories m ON m.id=o.memory_id
        WHERE m.scope=? AND m.owner_id=? AND m.archived_at IS NULL AND o.used_at IS NOT NULL
      )
      SELECT a.memory_id AS a,b.memory_id AS b, COUNT(*) AS count
      FROM used a JOIN used b ON a.run_id=b.run_id AND a.memory_id<b.memory_id
      GROUP BY a.memory_id,b.memory_id HAVING COUNT(*)>=2
      ORDER BY count DESC,a.memory_id,b.memory_id LIMIT 240`)
      .all(scope, ownerId, scope, ownerId)
      .map((row) => [String(row.a), String(row.b), Number(row.count)]);
  }

  replace({ scope, ownerId, version }: DirtyScope, computed: ComputedGraph) {
    transaction(this.db, () => {
      const current = this.db
        .prepare("SELECT version FROM memory_graph_dirty WHERE scope=? AND owner_id=?")
        .get(scope, ownerId);
      if (current?.version !== version) return;
      const old = new Map(
        this.db
          .prepare(`SELECT id,weight FROM memory_graph_edges
        WHERE scope=? AND owner_id=?`)
          .all(scope, ownerId)
          .map((row) => [String(row.id), Number(row.weight)]),
      );
      const changed = [];
      for (const edge of computed.edges) {
        const id = `${edge.sourceId}/${edge.targetId}/${edge.kind}`;
        if (old.get(id) !== edge.weight)
          changed.push([id, edge.sourceId, edge.targetId, edge.kind, edge.weight]);
        old.delete(id);
      }
      if (changed.length)
        this.db
          .prepare(`INSERT INTO memory_graph_edges(id,scope,owner_id,source_id,target_id,kind,weight)
          SELECT value->>0,?,?,value->>1,value->>2,value->>3,value->>4 FROM json_each(?) WHERE true
          ON CONFLICT(id) DO UPDATE SET scope=excluded.scope,owner_id=excluded.owner_id,weight=excluded.weight`)
          .run(scope, ownerId, JSON.stringify(changed));
      if (old.size)
        this.db
          .prepare(`DELETE FROM memory_graph_edges WHERE scope=? AND owner_id=?
          AND id IN (SELECT value FROM json_each(?))`)
          .run(scope, ownerId, JSON.stringify([...old.keys()]));
      this.communities({ scope, ownerId }, computed.communities);
      this.db
        .prepare("DELETE FROM memory_graph_dirty WHERE scope=? AND owner_id=?")
        .run(scope, ownerId);
    });
  }

  private communities({ scope, ownerId }: MemoryOwner, groups: ComputedGraph["communities"]) {
    const old = new Map(
      this.db
        .prepare(`SELECT gm.memory_id,gc.id
      FROM memory_graph_members gm JOIN memory_graph_communities gc ON gc.id=gm.community_id
      WHERE gc.scope=? AND gc.owner_id=? ORDER BY gm.memory_id`)
        .all(scope, ownerId)
        .map((row) => [String(row.memory_id), String(row.id)]),
    );
    const add =
      this.db.prepare(`INSERT INTO memory_graph_communities(id,scope,owner_id,generated_name)
      VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET generated_name=excluded.generated_name
      WHERE generated_name<>excluded.generated_name`);
    const member = this.db.prepare(`INSERT INTO memory_graph_members VALUES (?,?)
      ON CONFLICT(memory_id) DO UPDATE SET community_id=excluded.community_id`);
    const assigned = new Set<string>();
    for (const group of groups.sort((a, b) => b.members.length - a.members.length)) {
      const overlap = new Map<string, number>();
      for (const memoryId of group.members) {
        const id = old.get(memoryId);
        if (id && !assigned.has(id)) overlap.set(id, (overlap.get(id) ?? 0) + 1);
      }
      const best = [...overlap].sort(([a, n], [b, m]) => m - n || a.localeCompare(b))[0]?.[0];
      const id =
        best ??
        createHash("sha256")
          .update(JSON.stringify([scope, ownerId, group.members]))
          .digest("hex");
      assigned.add(id);
      add.run(id, scope, ownerId, group.name.trim().slice(0, 160) || "…");
      for (const memoryId of group.members) {
        if (old.get(memoryId) !== id) member.run(memoryId, id);
        old.delete(memoryId);
      }
    }
    const removeMember = this.db.prepare(
      `DELETE FROM memory_graph_members WHERE memory_id=? AND community_id=?`,
    );
    for (const [memoryId, communityId] of old) removeMember.run(memoryId, communityId);
    // Retain a user-chosen name even if the grouping briefly disappears during a rebuild.
    this.db
      .prepare(`DELETE FROM memory_graph_communities WHERE scope=? AND owner_id=?
      AND custom_name IS NULL AND NOT EXISTS
        (SELECT 1 FROM memory_graph_members WHERE community_id=memory_graph_communities.id)`)
      .run(scope, ownerId);
  }
}

export const graphNodeJoin = `LEFT JOIN memory_recall_metrics r ON r.memory_id=m.id
  LEFT JOIN memory_graph_members gm ON gm.memory_id=m.id
  LEFT JOIN memory_graph_communities gc ON gc.id=gm.community_id AND gc.scope=m.scope AND gc.owner_id=m.owner_id
  AND NOT EXISTS(SELECT 1 FROM memory_graph_dirty d WHERE d.scope=m.scope AND d.owner_id=m.owner_id)`;
export const graphNodeColumns = `m.id,m.scope,m.owner_id,m.bot_id,m.text,m.normalized_text,m.memory_type,
  m.archived_at,m.layer,r.used_count,r.last_used_at,gc.id AS community_id,COALESCE(gc.custom_name,gc.generated_name) AS community_name`;

export function graphNode(
  row: Record<string, unknown>,
  redact: (text: string) => string,
): MemoryGraphNode {
  return {
    id: String(row.id),
    scope: row.scope as MemoryScope,
    ownerId: String(row.owner_id),
    botId: String(row.bot_id),
    label: redact(String(row.text)).replace(/\s+/gu, " ").trim().slice(0, 240) || "…",
    memoryType: row.memory_type as MemoryGraphNode["memoryType"],
    archived: row.archived_at != null,
    usedCount: Number(row.used_count ?? 0),
    lastUsedAt: typeof row.last_used_at === "string" ? row.last_used_at : null,
    community:
      typeof row.community_id === "string" && typeof row.community_name === "string"
        ? { id: row.community_id, name: redact(row.community_name).trim().slice(0, 160) || "…" }
        : null,
    ...(row.layer === "reference" ? { reference: true as const } : {}),
  };
}

export function graphEdge(row: Record<string, unknown>): MemoryGraphEdge {
  return {
    id: String(row.id),
    sourceId: String(row.source_id),
    targetId: String(row.target_id),
    weight: Number(row.weight),
    kind: row.kind as MemoryGraphEdge["kind"],
    ...(typeof row.proposal_id === "string" && { proposalId: row.proposal_id }),
  };
}
