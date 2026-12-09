// Bind confirmed memory additions to the batch without changing pre-existing memories.
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  type ImportMemoryReview,
  type LayerCandidate,
  planMemoryLayers,
} from "@pibot/import-contract";
import {
  type Memory,
  type MemoryLayer,
  type MemoryOwner,
  type MemoryTier,
  RpcError,
} from "@pibot/protocol-base";
import { MemoriesRepo } from "@pibot/storage";
import { ImportFailure } from "./failure.ts";

export type ImportMemoryScope = "user" | "bot" | "project";
export type MemoryCandidate = ImportMemoryReview["items"][number];
export type ReviewedMemory = {
  item: MemoryCandidate;
  conflict: string;
  /** Requested layer (the review's choice or the program rules); resident may still not fit. */
  layer?: MemoryLayer;
  tier?: MemoryTier;
  /** Higher is newer. */
  order?: number;
};
export type MemorySelection = {
  scope: ImportMemoryScope;
  /** The memory project (one canonical folder) for scope "project". */
  projectId?: string;
  selected: ReviewedMemory[];
  /** Skip notes that changed since review instead of failing the batch (distilled notes). */
  bestEffort?: boolean;
};
export type AddedMemories = {
  scope: ImportMemoryScope;
  botId: string;
  /** "user", the Bot id, or the memory project id. */
  ownerId: string;
  added: number;
  reference: number;
  skipped: number;
};

export const normalized = (text: string) =>
  text.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

/** Placement is not content: a note moved between layers since the import is still the import's. */
function revision(memory: Memory) {
  const { lastUsedAt: _last, useCount: _count, layer: _layer, ...content } = memory;
  return digest(content);
}

function qualifiers(text: string) {
  return text
    .replace(/\d+(?:\.\d+)?/gu, "#")
    .replace(/不|没|无|别|勿|未|非|\b(?:not|no|never)\s*/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
}

export class ImportMemories {
  constructor(
    private readonly db: DatabaseSync,
    private readonly redact: (text: string) => string,
  ) {}

  /** `botId` writes the note; a project note belongs to the project, whoever wrote it. */
  private owner(botId: string, scope: ImportMemoryScope, projectId?: string): MemoryOwner {
    if (scope === "project") {
      if (!projectId) throw new Error("import_memory_project_missing");
      return { scope, ownerId: projectId };
    }
    return { scope, ownerId: scope === "user" ? "user" : botId };
  }

  private repo(botId: string, scope: ImportMemoryScope, projectId?: string) {
    return new MemoriesRepo(this.db, this.redact, this.owner(botId, scope, projectId));
  }

  /** Room left in this destination's resident and reference layers. */
  space(botId: string, scope: ImportMemoryScope, projectId?: string) {
    return this.repo(botId, scope, projectId).space(botId);
  }

  inspection(botId: string, scope: ImportMemoryScope, projectId?: string) {
    const repo = this.repo(botId, scope, projectId);
    const active = repo.list(botId);
    return (candidate: Omit<MemoryCandidate, "outcome" | "existingText">): ReviewedMemory => {
      const duplicate = repo.similar(botId, candidate.text);
      if (duplicate) return { item: { ...candidate, outcome: "duplicate" }, conflict: "" };
      const key = qualifiers(normalized(candidate.text));
      const matched =
        key.length >= 8
          ? active.filter((memory) => qualifiers(normalized(memory.text)) === key)
          : [];
      const existing = matched[0];
      if (!existing) return { item: { ...candidate, outcome: "add" }, conflict: "" };
      return {
        item: { ...candidate, outcome: "conflict", existingText: this.redact(existing.text) },
        conflict: digest(matched.map(revision)),
      };
    };
  }

  /**
   * Never fails for space: resident requests that do not fit become reference notes, and only
   * what does not fit the reference cap either is left out (counted as skipped).
   */
  add(importId: string, botId: string, selection: MemorySelection): AddedMemories | undefined {
    const { scope, projectId, selected, bestEffort } = selection;
    const repo = this.repo(botId, scope, projectId);
    const inspect = this.inspection(botId, scope, projectId);
    // The review compared a project target with the folder it suggested; the person may have
    // picked another folder since, so a different digest there is expected, not a change.
    const sameConflict = (current: string, reviewed: string) =>
      scope === "project" || current === reviewed;
    const accepted = new Map<string, { text: string; item: MemoryCandidate }>();
    const candidates: LayerCandidate[] = [];
    const seen = new Set<string>();
    for (const [index, { item, conflict, layer, tier, order }] of selected.entries()) {
      const text = this.redact(item.text);
      const current = inspect({ id: item.id, category: item.category, text });
      if (text !== item.text || !sameConflict(current.conflict, conflict)) {
        if (bestEffort) continue;
        throw new ImportFailure("memory_conflict");
      }
      const key = normalized(text);
      if (current.item.outcome === "duplicate" || seen.has(key) || repo.similar(botId, text))
        continue;
      seen.add(key);
      accepted.set(item.id, { text, item });
      candidates.push({
        id: item.id,
        chars: Array.from(text).length,
        layer: layer ?? "resident",
        tier: tier ?? (layer === "reference" ? "reference" : "procedural"),
        order: order ?? index,
      });
    }
    const plan = planMemoryLayers(candidates, repo.space(botId));
    let added = 0;
    let reference = 0;
    let skipped = 0;
    // Project rows keep scope 'bot' (the column's check predates project targets) with the
    // project in project_id, so a previous release still reads the table it knows.
    const record = this.db.prepare(`INSERT INTO import_memories
          (import_id,memory_id,scope,revision,owner_id,project_id) VALUES(?,?,?,?,?,?)`);
    for (const candidate of candidates) {
      const { text, item } = accepted.get(candidate.id) as { text: string; item: MemoryCandidate };
      const layer = plan.layers.get(candidate.id);
      if (!layer || layer === "skipped") {
        skipped++;
        continue;
      }
      // An earlier note in this batch can be near enough to count as the same memory.
      if (repo.similar(botId, text)) continue;
      const memory = repo.add(botId, text, null, item.category, { layer });
      const saved = repo.get(botId, memory.id);
      if (!saved) throw new Error("import_memory_missing");
      record.run(
        importId,
        memory.id,
        scope === "user" ? "user" : "bot",
        revision(saved),
        botId,
        projectId ?? null,
      );
      added++;
      if (layer === "reference") reference++;
    }
    this.db
      .prepare(`UPDATE import_jobs SET added_memories=added_memories+?,
        reference_memories=reference_memories+?,skipped_memories=skipped_memories+? WHERE id=?`)
      .run(added, reference, skipped, importId);
    const ownerId = this.owner(botId, scope, projectId).ownerId;
    return added || skipped ? { scope, botId, ownerId, added, reference, skipped } : undefined;
  }

  /** `botId` is the batch Bot, the owner of rows recorded before per-item destinations. */
  remove(importId: string, botId: string) {
    const rows = this.db
      .prepare(
        "SELECT memory_id,scope,revision,owner_id,project_id FROM import_memories WHERE import_id=?",
      )
      .all(importId);
    const changed = new Map<string, { scope: ImportMemoryScope; botId: string; ownerId: string }>();
    let removed = 0;
    for (const row of rows) {
      const projectId = typeof row.project_id === "string" ? row.project_id : undefined;
      const scope: ImportMemoryScope = projectId
        ? "project"
        : row.scope === "user"
          ? "user"
          : "bot";
      const owner = typeof row.owner_id === "string" ? row.owner_id : botId;
      const id = String(row.memory_id);
      const stored = this.repo(owner, scope, projectId).get(owner, id);
      if (!stored) continue;
      if (stored.id !== id || revision(stored) !== row.revision)
        throw new RpcError(-32011, "import_memory_conflict");
      removed += Number(this.db.prepare("DELETE FROM scoped_memories WHERE id=?").run(id).changes);
      const ownerId = this.owner(owner, scope, projectId).ownerId;
      changed.set(`${scope}:${ownerId}`, { scope, botId: owner, ownerId });
    }
    this.db.prepare("DELETE FROM import_memories WHERE import_id=?").run(importId);
    return { owners: [...changed.values()], removed };
  }
}
