// Programmatic guard deciding what may enter project memory and AGENTS.md.
import { isSensitiveMemoryText } from "@pibot/policy";

/**
 * Normalizes a filesystem path for cross-platform prefix comparison (macOS, Linux, Windows).
 * Windows drive letters are uppercased and separators unified to `/`; trailing slashes are
 * trimmed except on root paths (`/` or `C:/`).
 */
export function normalizeProjectPath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  // Handle Windows extended-length prefix \\?\C:\... or \\?\UNC\server\share
  const stripped = trimmed.startsWith("\\\\?\\UNC\\")
    ? `//${trimmed.slice(8)}`
    : trimmed.startsWith("\\\\?\\")
      ? trimmed.slice(4)
      : trimmed;
  let unified = stripped.replaceAll("\\", "/");
  if (/^[a-zA-Z]:\//.test(unified)) {
    unified = `${unified[0]?.toUpperCase() ?? ""}${unified.slice(1)}`;
  }
  while (unified.length > 1 && unified.endsWith("/") && !/^[A-Z]:\/$/.test(unified)) {
    unified = unified.slice(0, -1);
  }
  return unified;
}

/**
 * Ephemeral task progress and dated status updates must never enter project memory or AGENTS.md.
 * Only durable project facts (conventions, build/test commands, layout, architectural rules) qualify.
 */
const EPHEMERAL_PROGRESS_PATTERNS: readonly RegExp[] = [
  // Chinese dated / completed progress statements ("视频已于 12-02 做好", "0.1.3 已于 12-02 发布")
  /(?:已(?:经)?于|于)\s*\d{1,4}[-/.年]\d{1,2}(?:[-/.月]\d{1,2}日?)?\s*(?:完成|做好|做完|发布|上线|合并|修好|修复|交付|搞定|结束|通过|提交)/u,
  /\d{1,4}[-/.年]\d{1,2}(?:[-/.月]\d{1,2}日?)?\s*(?:已完成|已做好|已做完|已发布|已上线|已合并|已修好|做好了|完成了)/u,
  /(?:今天|昨天|刚才|刚刚|本周|上周|本月|上月|目前|现已|刚)\s*(?:已完成|完成|做好|做完|修好|修复|合并|发布|上线|交付|提交|搞定|结束|推进到)/u,
  /^(?:任务进度|当前进度|项目进度|进展|状态更新)\s*[:：]/u,
  /\b(?:v?\d+\.\d+(?:\.\d+)?)\s*(?:宣传)?(?:视频|版本|发版|发布|PR|任务)\s*(?:已|已经)?(?:于\s*[\d\-/.年月日]+\s*)?(?:做好|完成|做完|发布|上线|合并|搞定)/iu,
  // English dated / completed progress statements ("0.1.3 video finished on 12-02", "PR #42 merged today")
  /\b(?:finished|completed|done|shipped|merged|fixed|deployed|published|delivered|wrapped\s+up|ready)\s+(?:on\s+\d|yesterday|today|this\s+(?:week|morning|afternoon|evening)|last\s+(?:week|night)|just\s+now)\b/i,
  /\b(?:as\s+of|on)\s+\d{1,4}[-/]\d{1,2}(?:[-/]\d{1,2})?\b[^.\n]{0,40}\b(?:finished|completed|done|shipped|merged|fixed|ready|released|published)\b/i,
  /^(?:task\s+progress|status\s+update|progress\s+update|current\s+status)\s*[:：]/i,
  /\b(?:v?\d+\.\d+(?:\.\d+)?)\s+(?:promo\s+|release\s+)?(?:video|release|build|pr|task)\s+(?:is\s+|was\s+)?(?:finished|completed|done|ready|shipped|merged)\b/i,
];

export function isEphemeralTaskProgress(text: string): boolean {
  return EPHEMERAL_PROGRESS_PATTERNS.some((pattern) => pattern.test(text));
}

/** Personal preferences or user-profile statements that must never be projected into a shared project file. */
const PERSONAL_PREFERENCE_PATTERNS: readonly RegExp[] = [
  /(?:所有|每个|全部|任何|各个)\s*(?:的\s*)?(?:Bot|bot|助手|机器人)/u,
  /(?:我|用户)(?:平时|个人|本人)?(?:喜欢|偏好|习惯|倾向|不喜欢|讨厌|叫|住在|来自|生日)/u,
  /\b(?:for\s+all\s+bots|every\s+bot|all\s+bots|my\s+name\s+is|my\s+birthday|my\s+home\s+address)\b/i,
  /\b(?:I|the\s+user)\s+(?:personally\s+)?(?:prefer|prefers|like|likes|dislike|dislikes|hate|hates)\b/i,
];

/** Extracts absolute POSIX or Windows paths from text to detect references to another project folder. */
const ABSOLUTE_PATH_RE =
  /(?:^|[\s"'`([（【])((?:\/(?:Users|home|var|opt|srv|mnt\/[a-z]|Volumes)\/[^\s"'`)\]}），。；;]+)|(?:[A-Za-z]:[/\\][^\s"'`)\]}），。；;]+)|(?:\/\/[^\s/]+\/[^\s"'`)\]}），。；;]+))/gu;

function referencesOtherProject(text: string, projectPath: string): boolean {
  const root = normalizeProjectPath(projectPath);
  if (!root) return false;
  const rootPrefix = root.endsWith("/") ? root : `${root}/`;
  const isWinRoot = /^[A-Z]:\//.test(root);
  for (const match of text.matchAll(ABSOLUTE_PATH_RE)) {
    const raw = match[1];
    if (!raw) continue;
    const candidate = normalizeProjectPath(raw);
    if (!candidate) continue;
    // Windows paths compare case-insensitively on drive + segments; POSIX is exact.
    const eq = isWinRoot
      ? candidate.toLowerCase() === root.toLowerCase() ||
        candidate.toLowerCase().startsWith(rootPrefix.toLowerCase())
      : candidate === root || candidate.startsWith(rootPrefix);
    if (!eq) return true;
  }
  return false;
}

export type ProjectFactRejection = "sensitive" | "ephemeral_progress" | "personal_or_other_project";

export function isDurableProjectFact(
  text: string,
  projectPath?: string,
): { eligible: true } | { eligible: false; reason: ProjectFactRejection } {
  const trimmed = text.trim();
  if (!trimmed) return { eligible: false, reason: "ephemeral_progress" };
  if (isSensitiveMemoryText(trimmed)) return { eligible: false, reason: "sensitive" };
  if (isEphemeralTaskProgress(trimmed)) return { eligible: false, reason: "ephemeral_progress" };
  if (PERSONAL_PREFERENCE_PATTERNS.some((pattern) => pattern.test(trimmed)))
    return { eligible: false, reason: "personal_or_other_project" };
  if (projectPath && referencesOtherProject(trimmed, projectPath))
    return { eligible: false, reason: "personal_or_other_project" };
  return { eligible: true };
}
