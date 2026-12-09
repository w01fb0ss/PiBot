// Settles extraction candidates, coverage, diagnostics and the optional chat receipt.

import type { MemoryDraftResult } from "@pibot/agent";
import { memoryNoted } from "@pibot/protocol-base";
import {
  AuditRepo,
  type BackgroundTaskHealthRepo,
  MemoryDreamRepo,
  type MemoryExtraction,
  type MemoryExtractionsRepo,
  MessagesRepo,
} from "@pibot/storage";
import { recordCorrectionReceipt } from "./memory-correction-receipt.ts";
import type { ExtractionSource } from "./memory-extraction.ts";
import type { MemoryExtractionAttemptDeps } from "./memory-extraction-attempt.ts";
import { applyExtractionCandidates } from "./memory-extraction-result.ts";

export function settleExtraction(
  deps: MemoryExtractionAttemptDeps,
  repo: MemoryExtractionsRepo,
  health: BackgroundTaskHealthRepo,
  row: MemoryExtraction,
  source: ExtractionSource,
  result: MemoryDraftResult,
  replyId?: string,
) {
  const reply = replyId ? new MessagesRepo(deps.db).get(replyId) : undefined;
  const receipt = replyId
    ? {
        replyId,
        notes: [] as { id: string; text: string }[],
        noted: new Set(((reply && memoryNoted(reply.usage)) ?? []).map((note) => note.id)),
      }
    : undefined;
  const counts = applyExtractionCandidates(
    deps.memory,
    row,
    source.subjectMessageId,
    result.draft,
    source.groupSourceIds,
    source.groupSourceTexts,
    receipt,
  );
  repo.diagnostics(row.id, counts);
  const accepted = counts.applied + counts.proposed;
  audit(deps, row, source.messageCount, accepted);
  // Repeating a waiting/undone card, skipping session-only notes, dropping ephemeral project
  // progress, or refusing inferred sensitive content are deliberate skips, not worker faults.
  const failed =
    counts.raw &&
    !accepted &&
    !counts.reasons.candidate_duplicate &&
    !counts.reasons.candidate_undone &&
    !counts.reasons.candidate_session_only &&
    !counts.reasons.candidate_ephemeral_project &&
    !counts.reasons.candidate_sensitive_dropped;
  // Naming the full notebook lets the window offer to open it instead of an unknown error.
  const notApplied = counts.reasons.candidate_quota ? "memory_full" : "candidates_not_applied";
  repo.finish(row.id, {
    status: failed ? "failed" : "done",
    coverageMessageId: replyId ? null : source.watermarkId,
    tokens: result.tokens,
    costUsd: result.costUsd,
    candidates: accepted,
    fallback: failed ? undefined : result.fallback,
    error: !counts.raw
      ? "no_candidates"
      : !counts.valid
        ? "candidates_invalid"
        : !accepted
          ? notApplied
          : null,
  });
  if (!failed && !replyId)
    new MemoryDreamRepo(deps.db).recordFacts(row.id, counts.acceptedFactProposalIds);
  // Wanted repeated zero results noticed, but "nothing worth remembering" is the normal
  // outcome of short task chats (run a command, make a page): as a card it told users to check
  // their models and keys for a working job (v0.0.2 test, 2026-11-14). It stays in the log line
  // above; only invalid or unapplied candidates, a real fault, count against health.
  if (failed)
    health.fail("memory_extraction", row.botId, !counts.valid ? "candidates_invalid" : notApplied);
  else health.recover("memory_extraction", row.botId);
  if (!receipt?.notes.length) return undefined;
  return recordCorrectionReceipt(deps.db, receipt.replyId, receipt.notes, deps.redactor);
}

function audit(
  deps: MemoryExtractionAttemptDeps,
  row: MemoryExtraction,
  messages: number,
  applied: number,
) {
  new AuditRepo(deps.db, deps.redactor).append({
    botId: row.botId,
    kind: "memory.changed",
    summary: "Memory extracted automatically / 自动提炼记忆",
    detail: {
      actor: "automatic",
      reasonCode: "memory_extracted",
      conversationId: row.conversationId,
      messageCount: Math.min(messages, 50),
      ...(row.groupId ? { groupId: row.groupId } : {}),
      revision: applied,
    },
  });
}
