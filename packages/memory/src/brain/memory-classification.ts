// Deterministic classification, confidence scoring and permission-rule detection for memory notes.
import {
  looksLikeConstraint,
  type Memory,
  type MemoryPermissionSuggestion,
  type MemorySource,
  type MemoryType,
} from "@pibot/protocol-base";

// Shared with the import's layer rules so both read a note the same way.
export { deriveMemoryType } from "@pibot/protocol-base";

/** Keeps legacy category columns populated for older builds and UI grouping. */
export function deriveLegacyCategory(memoryType: MemoryType): NonNullable<Memory["category"]> {
  if (memoryType === "preference") return "about_you";
  if (memoryType === "procedural") return "how_to";
  return "work";
}

/** Deterministic 0..1 confidence from source provenance, repetition count and confirmation state. */
export function computeConfidence(
  source: MemorySource,
  evidenceCount: number,
  confirmed: boolean,
): number {
  const repetitions = Math.min(Math.max(0, evidenceCount - 1), 4);
  if (source === "explicit") return confirmed ? 1 : 0.95;
  if (source === "dream") return Math.min(0.95, 0.75 + repetitions * 0.05);
  if (source === "execution") return confirmed ? 0.9 : Math.min(0.85, 0.4 + repetitions * 0.12);
  return confirmed ? 0.9 : Math.min(0.85, 0.45 + repetitions * 0.1);
}

const PERMISSION_SUGGESTION_RULES: readonly {
  suggestion: MemoryPermissionSuggestion;
  pattern: RegExp;
}[] = [
  {
    suggestion: "run_command",
    pattern:
      /(?:命令|终端|shell|bash|sudo|rm\s+-rf|git\s+push|脚本执行|\b(?:run|execute)\s+(?:shell\s+)?commands?\b|\bterminal\b)/iu,
  },
  {
    suggestion: "write_file",
    pattern:
      /(?:改文件|写文件|修改文件|删文件|删除文件|工作文件夹外|\b(?:write|edit|modify|delete)\s+files?\b|\boutside\s+(?:the\s+)?folder\b)/iu,
  },
  {
    suggestion: "web",
    pattern:
      /(?:联网|上网|访问网站|抓网页|外网|\b(?:internet|network|web\s+access|browse|fetch\s+urls?)\b)/iu,
  },
  {
    suggestion: "computer",
    pattern:
      /(?:操作电脑|控制电脑|点屏幕|截屏|\b(?:control|operate)\s+(?:the\s+)?computer\b|\bscreen\b)/iu,
  },
  {
    suggestion: "send_out",
    pattern:
      /(?:发邮件|发消息|对外发送|发送给别人|发推|发帖|\b(?:send\s+(?:emails?|messages?)|post\s+publicly|publish)\b)/iu,
  },
];

/**
 * Constraint notes never replace policy enforcement. When a constraint note reads like a
 * permission boundary, return the corresponding settings area so the UI can suggest configuring
 * the real permission rule.
 */
export function detectPermissionRuleSuggestion(
  text: string,
  memoryType: MemoryType,
): MemoryPermissionSuggestion | null {
  const looksLikeRule = memoryType === "constraint" || looksLikeConstraint(text);
  if (!looksLikeRule) return null;
  for (const rule of PERMISSION_SUGGESTION_RULES) {
    if (rule.pattern.test(text)) return rule.suggestion;
  }
  return memoryType === "constraint" ? "general" : null;
}
