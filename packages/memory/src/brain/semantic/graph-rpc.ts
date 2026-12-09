import type { DatabaseSync } from "node:sqlite";
import type { BrainRedactor, RegisterRpc } from "@pibot/brain/kit";
import {
  type KernelMethodParams,
  type KernelMethodResults,
  type MemoryOwner,
  RpcError,
} from "@pibot/protocol-base";
import { MemoriesRepo, readTransaction, transaction } from "@pibot/storage";
import { graphEdge, graphNode, graphNodeColumns, graphNodeJoin } from "./graph-store.ts";

type List = KernelMethodParams["memory.graph.list"];
type Detail = KernelMethodParams["memory.graph.detail"];

const usable = `((m.scope='user' AND m.owner_id='user') OR
  (m.scope='bot' AND EXISTS(SELECT 1 FROM bots b WHERE b.id=m.owner_id AND b.archived_at IS NULL)) OR
  (m.scope='group' AND EXISTS(SELECT 1 FROM groups g WHERE g.id=m.owner_id AND g.archived_at IS NULL)) OR
  (m.scope='project' AND EXISTS(SELECT 1 FROM memory_projects p WHERE p.id=m.owner_id)))`;

// Drive pagination from the edge keyset before probing either endpoint. Starting with notes
// would sort a whole notebook graph before the first page can reach the renderer.
const edgeJoin = `CROSS JOIN scoped_memories m ON m.id=e.source_id AND m.scope=e.scope AND m.owner_id=e.owner_id
  CROSS JOIN scoped_memories n ON n.id=e.target_id AND n.scope=e.scope AND n.owner_id=e.owner_id
  AND NOT EXISTS(SELECT 1 FROM memory_graph_dirty d WHERE d.scope=e.scope AND d.owner_id=e.owner_id)`;
const edgeColumns = `e.*,(
  SELECT p.id FROM scoped_memory_proposals p
  WHERE p.scope=e.scope AND p.owner_id=e.owner_id AND p.status='pending'
    AND e.kind='conflict' AND p.id IN (
      SELECT proposal_id FROM memory_dream_comparisons c
      WHERE c.conflict=1 AND (
        (c.memory_id=e.source_id AND c.memory_updated_at=m.updated_at
          AND c.comparison_id=e.target_id AND c.comparison_updated_at=n.updated_at) OR
        (c.memory_id=e.target_id AND c.memory_updated_at=n.updated_at
          AND c.comparison_id=e.source_id AND c.comparison_updated_at=m.updated_at)
      )
    ) ORDER BY p.id LIMIT 1
) AS proposal_id`;

function checkOwner(db: DatabaseSync, owner: MemoryOwner) {
  const result =
    owner.scope === "user"
      ? owner.ownerId === "user"
      : owner.scope === "bot"
        ? db.prepare("SELECT 1 FROM bots WHERE id=? AND archived_at IS NULL").get(owner.ownerId)
        : owner.scope === "group"
          ? db.prepare("SELECT 1 FROM groups WHERE id=? AND archived_at IS NULL").get(owner.ownerId)
          : db.prepare("SELECT 1 FROM memory_projects WHERE id=?").get(owner.ownerId);
  if (!result) throw new RpcError(-32602, "memory_graph_unavailable");
}

function readList(db: DatabaseSync, redact: BrainRedactor, input: List, semantic: boolean) {
  const scope = input.scope && input.scope !== "all" ? input.scope : undefined;
  if (input.ownerId && !scope) throw new RpcError(-32602, "memory_graph_unavailable");
  if (scope && input.ownerId) checkOwner(db, { scope, ownerId: input.ownerId });
  const ownerKey = input.ownerId ?? null;
  const filter = `AND (? IS NULL OR m.scope=?) AND (? IS NULL OR m.owner_id=?) AND ${usable}`;
  const nodesLimit = input.nodesLimit ?? 200;
  const edgesLimit = input.edgesLimit ?? 400;
  const nodes = nodesLimit
    ? db
        .prepare(`SELECT ${graphNodeColumns} FROM scoped_memories m
      ${graphNodeJoin} WHERE m.id>? ${filter} ORDER BY m.id LIMIT ?`)
        .all(
          input.nodesAfter ?? "",
          scope ?? null,
          scope ?? null,
          ownerKey,
          ownerKey,
          nodesLimit + 1,
        )
    : [];
  const edges = edgesLimit
    ? db
        .prepare(`SELECT ${edgeColumns} FROM memory_graph_edges e ${edgeJoin}
      WHERE e.id>? AND (? OR e.kind<>'semantic')
      AND (e.kind='revision' OR (m.archived_at IS NULL AND n.archived_at IS NULL))
      AND (? IS NULL OR e.kind IN (SELECT value FROM json_each(?))) ${filter}
      ORDER BY e.id LIMIT ?`)
        .all(
          input.edgesAfter ?? "",
          Number(semantic),
          input.kinds ? JSON.stringify(input.kinds) : null,
          JSON.stringify(input.kinds ?? []),
          scope ?? null,
          scope ?? null,
          ownerKey,
          ownerKey,
          edgesLimit + 1,
        )
    : [];
  const pageNodes = nodes
    .slice(0, nodesLimit)
    .map((row) => graphNode(row, (text) => redact.redact(text)));
  const pageEdges = edges.slice(0, edgesLimit).map(graphEdge);
  const rebuilding = !!db
    .prepare(`SELECT 1 FROM memory_graph_dirty m WHERE
    (? IS NULL OR m.scope=?) AND (? IS NULL OR m.owner_id=?) AND ${usable} LIMIT 1`)
    .get(scope ?? null, scope ?? null, ownerKey, ownerKey);
  return {
    nodes: pageNodes,
    edges: pageEdges,
    nextNodesAfter: nodes.length > nodesLimit ? (pageNodes.at(-1)?.id ?? null) : null,
    nextEdgesAfter: edges.length > edgesLimit ? (pageEdges.at(-1)?.id ?? null) : null,
    semantic,
    rebuilding,
  };
}

function readDetail(
  db: DatabaseSync,
  redactor: BrainRedactor,
  owner: Detail,
  semantic: boolean,
): KernelMethodResults["memory.graph.detail"] {
  checkOwner(db, owner);
  const repo = new MemoriesRepo(db, (text) => redactor.redact(text), owner);
  const row = db
    .prepare(`SELECT ${graphNodeColumns} FROM scoped_memories m ${graphNodeJoin}
    WHERE m.scope=? AND m.owner_id=? AND m.id=?`)
    .get(owner.scope, owner.ownerId, owner.id);
  const memory = repo.get(owner.ownerId, owner.id);
  if (!row || !memory) throw new RpcError(-32602, "memory_graph_unavailable");
  const edges = db
    .prepare(`SELECT ${edgeColumns} FROM memory_graph_edges e ${edgeJoin}
    WHERE e.scope=? AND e.owner_id=? AND (e.source_id=? OR e.target_id=?)
    AND (? OR e.kind<>'semantic')
    AND (e.kind='revision' OR (m.archived_at IS NULL AND n.archived_at IS NULL))
    ORDER BY e.weight DESC,e.id LIMIT 100`)
    .all(owner.scope, owner.ownerId, owner.id, owner.id, Number(semantic))
    .map(graphEdge);
  const ids = [
    ...new Set(edges.map((edge) => (edge.sourceId === owner.id ? edge.targetId : edge.sourceId))),
  ].slice(0, 60);
  const related = db
    .prepare(`SELECT ${graphNodeColumns} FROM scoped_memories m ${graphNodeJoin}
    WHERE m.scope=? AND m.owner_id=? AND m.id IN (SELECT value FROM json_each(?))`)
    .all(owner.scope, owner.ownerId, JSON.stringify(ids))
    .map((n) => graphNode(n, (text) => redactor.redact(text)));
  // Only same-owner revisions can appear, even when data was imported or a note moved scopes.
  const revisions = db
    .prepare(`WITH RECURSIVE notebook(scope,owner_id) AS (VALUES (?,?)), chain(id) AS (
        SELECT ?
        UNION
        SELECT m.supersedes_id FROM chain c JOIN scoped_memories m ON m.id=c.id
        JOIN notebook n ON n.scope=m.scope AND n.owner_id=m.owner_id WHERE m.supersedes_id IS NOT NULL
        UNION
        SELECT m.superseded_by_id FROM chain c JOIN scoped_memories m ON m.id=c.id
        JOIN notebook n ON n.scope=m.scope AND n.owner_id=m.owner_id WHERE m.superseded_by_id IS NOT NULL
        UNION
        SELECT m.id FROM chain c JOIN scoped_memories m ON m.supersedes_id=c.id OR m.superseded_by_id=c.id
        JOIN notebook n ON n.scope=m.scope AND n.owner_id=m.owner_id LIMIT 21
      ) SELECT id FROM chain WHERE id<>?`)
    .all(owner.scope, owner.ownerId, owner.id, owner.id)
    .flatMap((id) => {
      const revision = repo.get(owner.ownerId, String(id.id));
      return revision ? [safeMemory(revision, redactor)] : [];
    })
    .slice(0, 20);
  return {
    memory: safeMemory(memory, redactor),
    related,
    edges,
    revisions,
    community: graphNode(row, (text) => redactor.redact(text)).community,
  };
}

function safeMemory(memory: NonNullable<ReturnType<MemoriesRepo["get"]>>, redact: BrainRedactor) {
  return {
    ...memory,
    text: redact.redact(memory.text),
    conditionNote: memory.conditionNote
      ? redact.redact(memory.conditionNote)
      : memory.conditionNote,
    why: memory.why ? redact.redact(memory.why) : memory.why,
    how: memory.how ? redact.redact(memory.how) : memory.how,
  };
}

export function registerMemoryGraph(
  handle: RegisterRpc,
  db: DatabaseSync,
  redactor: BrainRedactor,
  semantic: () => boolean,
) {
  const check = (origin?: string, read = true) => {
    if (origin !== "desktop" && !(read && origin === "phone"))
      throw new RpcError(-32602, "memory_graph_unavailable");
  };
  handle("memory.graph.list", async (params: List, { origin }) => {
    check(origin?.origin);
    if (origin?.origin === "phone" && (!params.scope || params.scope === "all" || !params.ownerId))
      throw new RpcError(-32602, "memory_graph_unavailable");
    return readTransaction(db, () => readList(db, redactor, params, semantic()));
  });
  handle("memory.graph.detail", async (params: Detail, { origin }) => {
    check(origin?.origin);
    return readTransaction(db, () => readDetail(db, redactor, params, semantic()));
  });
  handle(
    "memory.graph.rename",
    async (params: KernelMethodParams["memory.graph.rename"], { origin }) => {
      check(origin?.origin, false);
      transaction(db, () => {
        checkOwner(db, params);
        const name = redactor
          .redact(params.name)
          .replace(/[\p{Cc}\p{Cf}]+/gu, " ")
          .trim()
          .slice(0, 160);
        if (!name) throw new RpcError(-32602, "memory_graph_unavailable");
        const result = db
          .prepare(`UPDATE memory_graph_communities SET custom_name=?
        WHERE id=? AND scope=? AND owner_id=? AND EXISTS
        (SELECT 1 FROM memory_graph_members gm WHERE gm.community_id=memory_graph_communities.id)`)
          .run(name, params.id, params.scope, params.ownerId);
        if (!result.changes) throw new RpcError(-32602, "memory_graph_unavailable");
      });
      return { ok: true as const };
    },
  );
}
