import type { DatabaseSync } from "node:sqlite";
import type { BrainRedactor, MemoryPromptRequest } from "@pibot/brain/kit";
import type { Memory, MemoryOwner, MemoryRecallSnapshot } from "@pibot/protocol-base";
import { MemoriesRepo, memoryRecallSnapshot, recallMemoryIds } from "@pibot/storage";

export const MEMORY_RECALL_TOKENS = 2000;
// Per non-user scope: below this, every active note is injected instead of recalled by keywords.
export const SMALL_SCOPE_TOKENS = 500;
/**
 * Maintainers 2026-11-11: user notes reach every Bot, and 46 of them (52 with Bot notes) were injected
 * in full on every turn. A fixed budget keeps that stable section from growing with the notebook.
 */
export const USER_RESIDENT_TOKENS = 800;
const byId = (a: Memory, b: Memory) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
// Oldest first: an established note is not displaced by a newer one, and nothing that changes per
// turn (use counts, last use) takes part, so the resident set only moves when the notes do.
const byCreation = (a: Memory, b: Memory) =>
  a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : byId(a, b);
const noteText = ({ id, text, category }: Memory) => ({ id, text, category });

/**
 * Scores a non-resident recalled note for budget selection:
 * - episodic notes decay with age (14-day half-life);
 * - procedural notes are weighted by positive/negative feedback counters;
 * - higher confidence gives a mild tie-break boost.
 */
function recallWeight(
  note: Memory,
  snapshot: MemoryRecallSnapshot | undefined,
  nowMs: number,
): number {
  let weight = 1 + (note.confidence ?? 0.5) * 0.25;
  if (note.memoryType === "episodic") {
    const updatedMs = Date.parse(note.updatedAt);
    const ageDays = Number.isFinite(updatedMs) ? Math.max(0, (nowMs - updatedMs) / 86_400_000) : 0;
    weight *= 1 / (1 + ageDays / 14);
  }
  if (note.memoryType === "procedural" && snapshot) {
    const pos = snapshot.positiveCount ?? 0;
    const neg = snapshot.negativeCount ?? 0;
    const delta = Math.max(-0.5, Math.min(0.6, (pos - neg * 1.5) * 0.1));
    weight *= Math.max(0.25, 1 + delta);
  }
  return weight;
}
// Same conservative heuristic as the agent's text budget: ASCII/4, non-ASCII per code unit.
// No provider tokenizer or model request is needed; usage timestamps never affect the result.
function tokens(text: string) {
  let value = 0;
  for (const point of text) value += (point.codePointAt(0) ?? 0) > 127 ? point.length : 0.25;
  return Math.ceil(value);
}

export type RankedMemory = MemoryOwner & { id: string; score: number };

export function selectMemory(
  db: DatabaseSync,
  redactor: BrainRedactor,
  botId: string,
  owners: readonly MemoryOwner[],
  request?: MemoryPromptRequest,
  semantic: readonly RankedMemory[] = [],
) {
  request?.signal.throwIfAborted();
  const repos = new Map(
    owners.map((owner) => [
      `${owner.scope}:${owner.ownerId}`,
      new MemoriesRepo(db, (text) => redactor.redact(text), owner),
    ]),
  );
  const nowMs = Date.now();
  const resident: Memory[] = [];
  for (const [key, repo] of repos) {
    const candidates: Memory[] = [];
    let before: string | undefined;
    for (;;) {
      request?.signal.throwIfAborted();
      const page = repo.residentPage(botId, { limit: 100, ...(before ? { before } : {}) });
      candidates.push(
        ...page.filter((note) => !note.expiresAt || Date.parse(note.expiresAt) > nowMs),
      );
      if (page.length < 100) break;
      before = page.at(-1)?.id;
    }
    if (!key.startsWith("user:")) {
      resident.push(...candidates);
      continue;
    }
    let remaining = USER_RESIDENT_TOKENS;
    for (const note of candidates.sort(byCreation)) {
      const cost = tokens(redactor.redact(JSON.stringify(noteText(note)))) + 1;
      // A long note that does not fit is skipped, not a stop: later short notes still fit, and the
      // skipped one remains reachable through recall and the read tools.
      if (cost > remaining) continue;
      resident.push(note);
      remaining -= cost;
    }
  }
  // Keyword recall misses paraphrases (about 60% on tools/probes/memory/recall-zh.ts),
  // so a scope whose remaining active notes are small enough is kept whole; only larger scopes
  // fall back to recall. The per-scope cap bounds the extra prompt. Reference notes never take
  // part: a scope that has any is recalled, never pulled in wholesale.
  const residentIds = new Set(resident.map((note) => note.id));
  for (const [key, repo] of repos) {
    if (key.startsWith("user:")) continue;
    if (repo.page(botId, { limit: 1 }, "reference").length) continue;
    const rest: Memory[] = [];
    let total = 0;
    let before: string | undefined;
    scan: for (;;) {
      request?.signal.throwIfAborted();
      const page = repo.page(botId, { limit: 100, ...(before ? { before } : {}) }, "resident");
      for (const note of page) {
        if (residentIds.has(note.id) || (note.expiresAt && Date.parse(note.expiresAt) <= nowMs))
          continue;
        total += tokens(redactor.redact(recalledMemoryText([note]))) + 1;
        if (total > SMALL_SCOPE_TOKENS) {
          rest.length = 0;
          break scan;
        }
        rest.push(note);
      }
      if (page.length < 100) break;
      before = page.at(-1)?.id;
    }
    for (const note of rest) residentIds.add(note.id);
    resident.push(...rest);
  }
  const recalled: Memory[] = [];
  const candidateNotes: Memory[] = [];
  const keywords = recallMemoryIds(db, owners, request?.query ?? "", request?.signal, [
    ...residentIds,
  ]);
  const given = new Set(residentIds);
  const remembered = new Set(keywords.map(({ id }) => id));
  for (const candidate of [...keywords, ...semantic]) {
    request?.signal.throwIfAborted();
    if (given.has(candidate.id)) continue;
    given.add(candidate.id);
    const note = repos.get(`${candidate.scope}:${candidate.ownerId}`)?.get(botId, candidate.id);
    if (note && (!note.expiresAt || Date.parse(note.expiresAt) > nowMs)) candidateNotes.push(note);
  }
  if (request?.query && given.size > residentIds.size && candidateNotes.length) {
    const together = db.prepare(`SELECT source_id,target_id FROM memory_graph_edges
      WHERE scope=? AND owner_id=? AND kind='co_used' AND NOT EXISTS(SELECT 1 FROM memory_graph_dirty d WHERE d.scope=memory_graph_edges.scope AND d.owner_id=memory_graph_edges.owner_id) AND (source_id=? OR target_id=?)
      ORDER BY weight DESC,id LIMIT 2`);
    for (const seed of candidateNotes.slice(0, 3)) {
      const owner = owners.find(
        (item) => item.scope === seed.scope && item.ownerId === seed.ownerId,
      );
      if (!owner) continue;
      for (const edge of together.all(owner.scope, owner.ownerId, seed.id, seed.id)) {
        const id = String(edge.source_id === seed.id ? edge.target_id : edge.source_id);
        if (given.has(id)) continue;
        given.add(id);
        const note = repos.get(`${owner.scope}:${owner.ownerId}`)?.get(botId, id);
        if (note && !note.archivedAt && (!note.expiresAt || Date.parse(note.expiresAt) > nowMs))
          candidateNotes.push(note);
      }
    }
  }
  const snapshots =
    candidateNotes.length && request?.signal
      ? new Map(
          memoryRecallSnapshot(
            db,
            owners,
            candidateNotes.map((note) => note.id),
            request.signal,
          ).map((entry) => [entry.memoryId, entry]),
        )
      : new Map<string, MemoryRecallSnapshot>();
  const rankedCandidates = candidateNotes
    .map((note, index) => ({
      note,
      score: recallWeight(note, snapshots.get(note.id), nowMs) - index * 0.01,
      keyword: remembered.has(note.id),
    }))
    .sort(
      (a, b) => Number(b.keyword) - Number(a.keyword) || b.score - a.score || byId(a.note, b.note),
    );
  // Reserve room for section labels, owner labels and JSON separators inside the shared budget.
  let remaining = MEMORY_RECALL_TOKENS - 100;
  for (const { note } of rankedCandidates) {
    request?.signal.throwIfAborted();
    const cost = tokens(redactor.redact(recalledMemoryText([note]))) + 1;
    if (cost > remaining) continue;
    recalled.push(note);
    remaining -= cost;
  }
  request?.signal.throwIfAborted();
  return { resident: resident.sort(byId), recalled: recalled.sort(byId) };
}

export function recalledMemoryText(notes: readonly Memory[]) {
  return JSON.stringify(notes.map((note) => ({ scope: note.scope, ...noteText(note) })));
}

/**
 * Measure the active notes in each visible scope. This stops as soon as the run's fixed-size
 * tool catalog has enough information, and does not retain note text or counts in that catalog.
 */
export function largeMemoryScopes(
  db: DatabaseSync,
  redactor: BrainRedactor,
  botId: string,
  owners: readonly MemoryOwner[],
  signal?: AbortSignal,
) {
  return owners.filter((owner) => {
    const repo = new MemoriesRepo(db, (text) => redactor.redact(text), owner);
    // Reference notes are only ever recalled, so their scope stays searchable.
    if (repo.page(botId, { limit: 1 }, "reference").length) return true;
    let total = 0;
    let before: string | undefined;
    for (;;) {
      signal?.throwIfAborted();
      const notes = repo.page(botId, { limit: 32, ...(before ? { before } : {}) }, "resident");
      for (const note of notes) {
        total += tokens(redactor.redact(recalledMemoryText([note]))) + 1;
        if (total > SMALL_SCOPE_TOKENS) return true;
      }
      if (notes.length < 32) return false;
      before = notes.at(-1)?.id;
    }
  });
}

export function memorySections(notes: readonly Memory[], owners: readonly MemoryOwner[]) {
  return owners
    .flatMap((owner) => {
      const values = notes.filter(
        (note) => note.scope === owner.scope && note.ownerId === owner.ownerId,
      );
      return values.length ? [`${owner.scope}:\n${JSON.stringify(values.map(noteText))}`] : [];
    })
    .join("\n\n");
}
