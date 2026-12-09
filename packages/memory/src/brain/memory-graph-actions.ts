import type { CapabilityContext } from "@pibot/brain/kit";
import { type KernelEvents, type KernelMethods, type Peer, RpcError } from "@pibot/protocol-base";
import {
  AuditRepo,
  MemoriesRepo,
  MemoryManagementRepo,
  MemoryUndoRepo,
  sameMemoryRevision,
  transaction,
} from "@pibot/storage";
import { haveDifferentConditions } from "./memory-conflict.ts";
import { memoryChanged } from "./memory-context.ts";
import { conflictingWording } from "./memory-dream-program.ts";
import type { MemoryService } from "./memory-service.ts";

export function registerMemoryGraphActions(ctx: CapabilityContext, memory: MemoryService) {
  const { db, redactor } = ctx;
  const peer = ctx.peer as Peer<typeof KernelMethods, typeof KernelEvents>;
  const owners = new MemoryManagementRepo(db);

  ctx.rpc.handle(
    "memory.graph.merge",
    async ({ scope, ownerId, keep, archive }, { signal, origin }) => {
      if (origin?.origin !== "desktop") throw new RpcError(-32602, "memory_graph_unavailable");
      const owner = { scope, ownerId };
      const actor = owners.actor(owner);
      const repo = new MemoriesRepo(db, (text) => redactor.redact(text), owner);
      signal.throwIfAborted();
      const proposalId = transaction(db, () => {
        const survivor = repo.get(actor, keep.id);
        const duplicate = repo.get(actor, archive.id);
        if (
          scope === "project" ||
          keep.id === archive.id ||
          !survivor ||
          !duplicate ||
          survivor.archivedAt ||
          duplicate.archivedAt ||
          !sameMemoryRevision(survivor, keep) ||
          !sameMemoryRevision(duplicate, archive) ||
          haveDifferentConditions(survivor, duplicate) ||
          conflictingWording(survivor, duplicate)
        )
          throw new RpcError(-32011, "memory_conflict");
        const proposal = repo.propose(
          actor,
          duplicate.text,
          null,
          { action: "update", memoryId: duplicate.id },
          duplicate.category,
        );
        const result = repo.resolve(proposal.id, true, "archive");
        if (!result.memory) throw new RpcError(-32011, "memory_conflict");
        // Keep the original note as a recoverable earlier version. Restoring it clears the link.
        db.prepare(
          "UPDATE scoped_memories SET superseded_by_id=? WHERE id=? AND scope=? AND owner_id=?",
        ).run(survivor.id, duplicate.id, scope, ownerId);
        new MemoryUndoRepo(db).set(
          actor,
          proposal.id,
          duplicate,
          repo.get(actor, duplicate.id) ?? null,
        );
        new AuditRepo(db, redactor).append({
          botId: actor,
          kind: "memory.changed",
          summary: "Duplicate memory merged",
          detail: {
            actor: "user",
            memoryScope: scope,
            memoryOwnerId: ownerId,
            reasonCode: "memory_user_merge",
            memoryId: duplicate.id,
            memoryProposalId: proposal.id,
            ...(scope === "group" ? { groupId: ownerId } : {}),
          },
        });
        return proposal.id;
      });
      memoryChanged(db, peer, actor, "resolved", archive.id, proposalId, owner);
      return { proposalId };
    },
  );
  ctx.rpc.handle(
    "memory.graph.keep",
    async ({ scope, ownerId, id, otherId, proposalId }, { signal, origin }) => {
      if (origin?.origin !== "desktop") throw new RpcError(-32602, "memory_graph_unavailable");
      signal.throwIfAborted();
      owners.actor({ scope, ownerId });
      const pending = db
        .prepare(`SELECT 1 FROM memory_dream_comparisons c
      JOIN scoped_memory_proposals p ON p.id=c.proposal_id
      JOIN scoped_memories a ON a.id=c.memory_id AND a.updated_at=c.memory_updated_at
      JOIN scoped_memories b ON b.id=c.comparison_id AND b.updated_at=c.comparison_updated_at
      WHERE p.id=? AND p.scope=? AND p.owner_id=? AND p.status='pending' AND c.conflict=1
        AND a.scope=p.scope AND a.owner_id=p.owner_id AND a.archived_at IS NULL
        AND b.scope=p.scope AND b.owner_id=p.owner_id AND b.archived_at IS NULL
        AND ((a.id=? AND b.id=?) OR (a.id=? AND b.id=?))`)
        .get(proposalId, scope, ownerId, id, otherId, otherId, id);
      if (!pending || id === otherId) throw new RpcError(-32011, "memory_conflict");
      memory.resolve(proposalId, false);
      return { ok: true };
    },
  );
}
