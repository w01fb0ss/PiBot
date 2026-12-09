// Two memory layers and the program rules that place a note in one of them.
import { z } from "zod";

/**
 * Resident notes are counted by the per-owner cap and may be injected into every turn. Reference
 * notes are stored and recalled the same way, but only reach a turn when they are relevant.
 */
export const MemoryLayerSchema = z.enum(["resident", "reference"]);
export type MemoryLayer = z.infer<typeof MemoryLayerSchema>;

/** The resident cap the database triggers enforce per owner (scope + owner id). */
export const RESIDENT_MEMORY_ENTRIES = 100;
export const RESIDENT_MEMORY_CHARS = 8000;
/**
 * Reference cap per owner. 2,000 notes is ten times the largest real notebook seen in imports
 * (about 212 Claude Code memory files) and 400,000 characters averages 200 characters a note. The
 * cap keeps the per-insert trigger count, the FTS index and the organizer's program pass bounded
 * (all are linear in the owner's notes) while never being the reason an import fails.
 */
export const REFERENCE_MEMORY_ENTRIES = 2000;
export const REFERENCE_MEMORY_CHARS = 400_000;
/** Longer notes are reference material unless they state a hard rule. */
export const RESIDENT_NOTE_MAX_CHARS = 200;

type MemoryTypeName = "preference" | "semantic" | "episodic" | "procedural" | "constraint";
type Category = "about_you" | "work" | "how_to" | null;
type Kind = "preference" | "method" | "project" | "decision" | null;

const CONSTRAINT_PATTERNS: readonly RegExp[] = [
  /(?:永远不要|绝不要|绝对不要|禁止|不许|不能|不得|严禁|必须先|一定要先|未经[^。！？；.!?;\r\n]{0,20}不|先确认再)/u,
  /\b(?:never|must\s+not|must\s+always|do\s+not\s+ever|forbidden|prohibited|always\s+ask\s+before|without\s+(?:my\s+)?confirmation)\b/i,
];

const EPISODIC_PATTERNS: readonly RegExp[] = [
  /(?:上次|之前遇到|那次|踩坑|当时|某次运行|失败后重试)/u,
  /\b(?:last\s+time|previously\s+encountered|on\s+retry|worked\s+around\s+when|failed\s+with)\b/i,
];

export function looksLikeConstraint(text: string) {
  return CONSTRAINT_PATTERNS.some((pattern) => pattern.test(text));
}

/** Derives the orthogonal memory type from an explicit type, legacy kind/category, or text cues. */
export function deriveMemoryType(input: {
  memoryType?: MemoryTypeName | null;
  kind?: Kind | undefined;
  category?: Category | undefined;
  text: string;
}): MemoryTypeName {
  if (input.memoryType) return input.memoryType;
  if (looksLikeConstraint(input.text)) return "constraint";
  if (input.kind === "preference" || input.category === "about_you") return "preference";
  if (input.kind === "method" || input.category === "how_to") return "procedural";
  if (EPISODIC_PATTERNS.some((pattern) => pattern.test(input.text))) return "episodic";
  return "semantic";
}

/** Fill order for resident space; `reference` never takes resident space by default. */
export const MemoryTierSchema = z.enum(["constraint", "preference", "procedural", "reference"]);
export type MemoryTier = z.infer<typeof MemoryTierSchema>;

/** Labels some sources put on a memory (Claude Code memory frontmatter `type:`). */
export type MemorySourceLabel = "user" | "feedback" | "project" | "reference";

// A note that opens with a date is a status snapshot ("2026-11-12: …", "11/12 …", "12月5日 …").
const DATED =
  /^\s*(?:\d{4}[-/.年]\d{1,2}(?:[-/.月]\d{1,2})?|\d{1,2}[-/月]\d{1,2}日?)(?:\s|[:：,，)）\]】-])/u;
// Pointers: links, dashboards and file locations are looked up when needed, not kept in mind.
const POINTER =
  /(?:https?:\/\/|www\.|\bdashboard\b|(?:^|[\s(（"'`])(?:~|\.{1,2})?[/\\][\w.-]+[/\\][\w./\\-]+|\b[A-Za-z]:\\|\b\w+\.(?:md|json|ya?ml|ts|tsx|js|py|sql|csv|txt|toml)\b)/iu;
// Project-specific wording keeps an otherwise general way of working out of the resident set.
const PROJECT_SPECIFIC =
  /(?:这个项目|本项目|此项目|该仓库|这个仓库|\b(?:in|for)\s+this\s+(?:project|repo(?:sitory)?|codebase)\b)/iu;

/**
 * Program-only placement of an incoming note (no model). Hard rules, facts about the person and
 * general ways of working are resident candidates; project facts, past events, dated status,
 * pointers and long notes are reference. A source label, when present, wins over the text cues.
 */
export function classifyMemoryLayer(input: {
  text: string;
  category?: Category | undefined;
  kind?: Kind | undefined;
  memoryType?: MemoryTypeName | null;
  label?: MemorySourceLabel | undefined;
  project?: boolean;
}): { layer: MemoryLayer; tier: MemoryTier } {
  const type = deriveMemoryType(input);
  const size = Array.from(input.text).length;
  if (input.label === "project" || input.label === "reference")
    return { layer: "reference", tier: "reference" };
  if (type === "constraint") return { layer: "resident", tier: "constraint" };
  // The author already said this is about them or how to work: length and cues do not demote it;
  // the fill order (shorter first) decides whether it fits.
  if (input.label === "user") return { layer: "resident", tier: "preference" };
  if (input.label === "feedback") return { layer: "resident", tier: "procedural" };
  const residentTier: MemoryTier | undefined =
    type === "preference"
      ? "preference"
      : type === "procedural" && !input.project && !PROJECT_SPECIFIC.test(input.text)
        ? "procedural"
        : undefined;
  if (
    !residentTier ||
    size > RESIDENT_NOTE_MAX_CHARS ||
    DATED.test(input.text) ||
    POINTER.test(input.text)
  )
    return { layer: "reference", tier: "reference" };
  return { layer: "resident", tier: residentTier };
}
