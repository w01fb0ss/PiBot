// Context-aware conflict ranking, coexistence checks and importance-based retention rules.
import type { Memory, MemorySource } from "@pibot/protocol-base";

/** Unconfirmed inferred/execution candidates retire after this many days without confirmation. */
export const LOW_CONFIDENCE_RETIRE_DAYS = 14;
export const LOW_CONFIDENCE_THRESHOLD = 0.55;

const SOURCE_RANK: Record<MemorySource, number> = {
  explicit: 4,
  dream: 3,
  execution: 2,
  inferred: 1,
};

const SCOPE_RANK: Record<NonNullable<Memory["scope"]>, number> = {
  project: 4,
  group: 3,
  bot: 2,
  user: 1,
};

function evidenceCount(note: Memory): number {
  const refs = note.evidence?.length ?? 0;
  const legacy = new Set(
    (note.sources ?? [])
      .slice(0, 20)
      .map((s) => s.messageId)
      .filter(Boolean),
  ).size;
  return Math.max(refs, legacy, note.sourceMessageId ? 1 : 0);
}

/**
 * Compares two notes by Dream authority:
 * 1. source: explicit > dream > execution > inferred
 * 2. scope specificity: project > group > bot > user
 * 3. evidence count
 * 4. recency (`updatedAt`), only among equals
 * Positive means `a` has higher authority than `b`.
 */
export function compareNoteAuthority(a: Memory, b: Memory): number {
  const sourceDiff = SOURCE_RANK[a.source ?? "inferred"] - SOURCE_RANK[b.source ?? "inferred"];
  if (sourceDiff !== 0) return sourceDiff;
  const scopeDiff = SCOPE_RANK[a.scope ?? "bot"] - SCOPE_RANK[b.scope ?? "bot"];
  if (scopeDiff !== 0) return scopeDiff;
  const evDiff = evidenceCount(a) - evidenceCount(b);
  if (evDiff !== 0) return evDiff;
  const timeA = Date.parse(a.updatedAt);
  const timeB = Date.parse(b.updatedAt);
  if (Number.isFinite(timeA) && Number.isFinite(timeB) && timeA !== timeB) return timeA - timeB;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

const CONDITION_MATCHERS: readonly { key: string; pattern: RegExp }[] = [
  {
    key: "script",
    pattern:
      /(?:这个脚本|此脚本|该脚本|单次脚本|\b(?:for|in)\s+this\s+script\b|\bscript[- ]specific\b)/iu,
  },
  {
    key: "project",
    pattern:
      /(?:这个项目|本项目|此项目|该仓库|这个仓库|\b(?:in|for)\s+this\s+(?:project|repo(?:sitory)?|folder|codebase)\b)/iu,
  },
  {
    key: "group",
    pattern: /(?:这个群|本群|群里|\b(?:in|for)\s+this\s+group\b)/iu,
  },
  {
    key: "general",
    pattern:
      /(?:平时|默认|一般情况|通常|总体上|全局|\b(?:in\s+general|by\s+default|generally|usually|globally)\b)/iu,
  },
];

/** Extracts a coarse applicability condition so scoped variants coexist instead of colliding. */
export function extractConditionKey(text: string, conditionNote?: string | null): string | null {
  if (conditionNote?.trim()) return `note:${conditionNote.trim().toLowerCase()}`;
  for (const matcher of CONDITION_MATCHERS) {
    if (matcher.pattern.test(text)) return matcher.key;
  }
  const explicitClause =
    text.match(/(?:仅在|只在|当)([^，。；,.;]{2,24})(?:时|下|里|中)/u)?.[1] ??
    text.match(/\b(?:only\s+)?(?:when|for|in)\s+([a-z0-9_-]+(?:\s+[a-z0-9_-]+){0,3})\b/i)?.[1];
  return explicitClause ? `clause:${explicitClause.trim().toLowerCase()}` : null;
}

/**
 * Notes under different conditions (e.g. "TypeScript in general", "JavaScript in this project",
 * "Python for this script") must coexist and must never be auto-merged or collapsed as duplicates.
 */
export function haveDifferentConditions(a: Memory, b: Memory): boolean {
  if ((a.scope ?? "bot") !== (b.scope ?? "bot")) return true;
  if ((a.ownerId ?? a.botId) !== (b.ownerId ?? b.botId)) return true;
  const condA = extractConditionKey(a.text, a.conditionNote);
  const condB = extractConditionKey(b.text, b.conditionNote);
  if (condA !== condB) return true;
  return false;
}

/**
 * Explicit preferences, constraints, user-scope notes and rule-like boundaries are never
 * auto-retired for low use.
 */
export function isProtectedFromAutoRetire(note: Memory): boolean {
  if (note.scope === "user" || note.source === "explicit") return true;
  if (note.memoryType === "constraint") return true;
  if (note.memoryType === "preference" && note.confirmedAt != null) return true;
  return (
    /不要|不许|不能|禁止|必须先|一定要|未经[^。！？；.!?;\r\n]{0,20}不|永远不|先确认/u.test(
      note.text,
    ) ||
    /\b(?:never|don['’]t|do\s+not|must|always\s+ask|without\s+confirmation)\b/i.test(note.text) ||
    /\bbefore(?:\s+[a-z-]+){0,4}\s+[a-z-]+ing\b/i.test(note.text)
  );
}

/**
 * Low-confidence inferred or execution candidates that remain unconfirmed after N days
 * are eligible for retirement. Explicit notes and constraints never match.
 */
export function isUnconfirmedLowConfidenceExpired(
  note: Memory,
  nowMs: number,
  retireDays = LOW_CONFIDENCE_RETIRE_DAYS,
): boolean {
  if (isProtectedFromAutoRetire(note)) return false;
  if (note.source !== "inferred" && note.source !== "execution") return false;
  if (note.confirmedAt != null) return false;
  const confidence = note.confidence ?? 0.5;
  if (confidence >= LOW_CONFIDENCE_THRESHOLD) return false;
  const updated = Date.parse(note.updatedAt);
  if (!Number.isFinite(updated)) return false;
  return updated <= nowMs - retireDays * 86_400_000;
}
