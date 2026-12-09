// Program-only layer moves of the light organizing pass: no model, every move audited.
import type { DatabaseSync } from "node:sqlite";
import type { BrainRedactor } from "@pibot/brain/kit";
import type { Memory, MemoryLayer, MemoryOwner } from "@pibot/protocol-base";
import {
  AuditRepo,
  frequentReferenceIds,
  MemoriesRepo,
  staleReferenceIds,
  transaction,
} from "@pibot/storage";
import { isProtectedFromAutoRetire } from "./memory-conflict.ts";
import { longUnused, type RecallObservation } from "./memory-dream-plan.ts";
import { ORGANIZATION_PROPOSALS } from "./memory-organization.ts";

/** Recalled into this many separate runs within the window, a reference note becomes resident. */
export const PROMOTE_RECALLS = 3;
export const PROMOTE_WINDOW_DAYS = 14;
/** Reference notes untouched this long are proposed for deletion (never deleted automatically). */
export const REFERENCE_STALE_DAYS = 180;
const day = 86_400_000;

const summaries = {
  promoted: "Often recalled memory made resident / 常被调出的记忆设为常驻",
  demoted: "Unused memory moved to reference / 长期没用到的记忆移到参考",
} as const;

export type LayerMoves = { promoted: number; demoted: number };

/**
 * Promotes reference notes recalled in at least three runs over 14 days while resident room
 * lasts, and moves resident notes unused for 60 days to reference instead of proposing to delete
 * them. Notes the protection rules keep (explicit, user-scope, rule-like) are never demoted
 * automatically; promotion only adds a note to the prompt and is shown in the activity log.
 */
export function applyLayerMoves(
  deps: { db: DatabaseSync; redactor: BrainRedactor },
  botId: string,
  owner: MemoryOwner,
  resident: readonly Memory[],
  observations: ReadonlyMap<string, RecallObservation>,
  now: number,
  signal: AbortSignal,
): LayerMoves {
  const repo = new MemoriesRepo(deps.db, (text) => deps.redactor.redact(text), owner);
  const audit = new AuditRepo(deps.db, deps.redactor);
  return transaction(deps.db, () => {
    signal.throwIfAborted();
    const moved: LayerMoves = { promoted: 0, demoted: 0 };
    const record = (memoryId: string, layer: MemoryLayer) =>
      audit.append({
        botId,
        kind: "memory.changed",
        summary: layer === "resident" ? summaries.promoted : summaries.demoted,
        detail: {
          actor: "automatic",
          reasonCode: layer === "resident" ? "memory_layer_promoted" : "memory_layer_demoted",
          memoryScope: owner.scope,
          memoryOwnerId: owner.ownerId,
          memoryId,
        },
      });
    let space = repo.space(botId);
    const demote = resident.filter(
      (note) =>
        !isProtectedFromAutoRetire(note) && longUnused(note, observations.get(note.id), now),
    );
    for (const note of demote) {
      const size = Array.from(note.text).length;
      if (space.reference.entries < 1 || space.reference.chars < size) break;
      if (repo.setLayer(botId, note.id, "reference")?.layer !== "reference") continue;
      space = repo.space(botId);
      record(note.id, "reference");
      moved.demoted++;
    }
    const since = new Date(now - PROMOTE_WINDOW_DAYS * day).toISOString();
    for (const id of frequentReferenceIds(deps.db, owner, since, PROMOTE_RECALLS, 20)) {
      const note = repo.get(botId, id);
      if (note?.layer !== "reference") continue;
      const size = Array.from(note.text).length;
      if (space.resident.entries < 1) break;
      if (space.resident.chars < size) continue;
      if (repo.setLayer(botId, id, "resident")?.layer === "reference") continue;
      space = repo.space(botId);
      record(id, "resident");
      moved.promoted++;
    }
    return moved;
  });
}

/** Stale reference notes worth proposing for deletion, bounded like every organizing run. */
export function staleReferenceNotes(
  db: DatabaseSync,
  redactor: BrainRedactor,
  botId: string,
  owner: MemoryOwner,
  now: number,
): Memory[] {
  const repo = new MemoriesRepo(db, (text) => redactor.redact(text), owner);
  const before = new Date(now - REFERENCE_STALE_DAYS * day).toISOString();
  return staleReferenceIds(db, owner, before, ORGANIZATION_PROPOSALS * 2)
    .map((id) => repo.get(botId, id))
    .filter((note): note is Memory => !!note && note.memoryType !== "constraint")
    .slice(0, ORGANIZATION_PROPOSALS);
}

/** Every reference note of an owner, read in pages (the cap keeps this to 20 pages). */
export function referenceNotes(
  db: DatabaseSync,
  redactor: BrainRedactor,
  botId: string,
  owner: MemoryOwner,
  signal: AbortSignal,
): Memory[] {
  const repo = new MemoriesRepo(db, (text) => redactor.redact(text), owner);
  const notes: Memory[] = [];
  let before: string | undefined;
  for (;;) {
    signal.throwIfAborted();
    const page = repo.page(botId, { limit: 100, ...(before ? { before } : {}) }, "reference");
    notes.push(...page);
    if (page.length < 100) return notes;
    before = page.at(-1)?.id;
  }
}
