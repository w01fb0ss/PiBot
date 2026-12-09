import type { DatabaseSync } from "node:sqlite";
import {
  IdSchema,
  type Memory,
  type MemoryEvidenceRef,
  SkillProposeInputSchema,
} from "@pibot/protocol-base";
import { z } from "zod";
import type { OrganizationDeps } from "./memory-organization-queue.ts";

export const dreamReflectionSchema = z.object({
  ids: z.array(IdSchema).min(2).max(5),
  text: z.string().trim().min(1).max(300),
  skill: SkillProposeInputSchema.optional().catch(undefined),
});

type EpisodeSource = { runId: string; messageId: string };

/** A successful owner-initiated run verifies an episode without sending its transcript. */
export function verifiedDreamEpisodes(db: DatabaseSync, botId: string, notes: readonly Memory[]) {
  const lookup = db.prepare(`SELECT r.id AS runId, m.id AS messageId
      FROM runs r JOIN messages m ON m.run_id=r.id AND m.bot_id=r.bot_id
        AND m.conversation_id=r.conversation_id
      JOIN conversations c ON c.id=r.conversation_id
      JOIN messages src ON src.id=r.user_message_id AND src.conversation_id=c.id
      WHERE r.bot_id=? AND r.status='done' AND r.stop_reason='stop'
        AND r.origin IN ('desktop','phone') AND r.group_id IS NULL AND r.automatic=0
        AND c.kind='dm' AND c.import_id IS NULL AND c.internal_task_id IS NULL
        AND src.role='user' AND src.bot_id IS NULL AND src.import_id IS NULL
        AND m.role='assistant' AND m.status='done' AND m.import_id IS NULL
        AND (r.id IN (SELECT value FROM json_each(?)) OR src.id IN (SELECT value FROM json_each(?)))
      ORDER BY r.finished_at DESC,m.created_at DESC,m.id DESC LIMIT 1`);
  const episodes = new Map<string, EpisodeSource>();
  for (const note of notes) {
    if (note.scope !== "bot" || note.ownerId !== botId || note.memoryType !== "episodic") continue;
    if (note.source !== "execution" && !note.confirmedAt) continue;
    const runRefs = note.evidence?.filter((ref) => ref.kind === "run").map((ref) => ref.id);
    const messageRefs = (note.evidence ?? [])
      .filter((ref) => ref.kind === "message")
      .map((ref) => ref.id);
    if (note.sourceMessageId) messageRefs.push(note.sourceMessageId);
    const row = lookup.get(botId, JSON.stringify(runRefs ?? []), JSON.stringify(messageRefs));
    if (typeof row?.runId === "string" && typeof row.messageId === "string")
      episodes.set(note.id, { runId: row.runId, messageId: row.messageId });
  }
  return episodes;
}

export function buildDreamReflection(
  draft: z.infer<typeof dreamReflectionSchema> | undefined,
  episodes: ReadonlyMap<string, EpisodeSource>,
) {
  if (!draft) return undefined;
  const ids = [...new Set(draft.ids)];
  const sources = ids.flatMap((id) => episodes.get(id) ?? []);
  const anchor = sources[0];
  if (!anchor || ids.length !== sources.length || new Set(sources.map((s) => s.runId)).size < 2)
    return undefined;
  const evidence: MemoryEvidenceRef[] = sources.map(({ runId }) => ({ kind: "run", id: runId }));
  return { ...draft, ids, evidence, anchor };
}

export function proposeDreamReflection(
  deps: OrganizationDeps,
  botId: string,
  reflection: NonNullable<ReturnType<typeof buildDreamReflection>>,
) {
  let count = 0;
  if (deps.memory.dreamProcedure(botId, reflection.text, reflection.evidence)) count++;
  if (
    reflection.skill &&
    deps.proposeDreamSkill?.(botId, reflection.anchor.messageId, reflection.skill)
  )
    count++;
  return count;
}
