import { createPolicyTrace } from "./explain.ts";
import type { PolicyResult } from "./types.ts";

export type MemoryWriteOrigin = "explicit" | "inferred" | "execution" | "dream";
export type MemoryWriteOperation = "add" | "update" | "remove" | "move" | "project_file";

export interface MemoryWriteFacts {
  text?: string;
  afterUntrusted?: boolean;
  scope?: "user" | "bot" | "group" | "project";
  origin?: MemoryWriteOrigin;
  operation?: MemoryWriteOperation;
  projectFile?: boolean;
  crossScopeMove?: boolean;
  permanentDelete?: boolean;
}

// Bounded deterministic heuristics request consent; they do not classify or retain medical data.
const sensitive = [
  /(?:sk-|gh[pousr]_|github_pat_|AKIA|ASIA)[A-Za-z0-9_-]{12,}/,
  /-----BEGIN (?:[A-Z ]*PRIVATE KEY|PGP PRIVATE KEY BLOCK)-----/i,
  /(?:password|passwd|api[ _-]?key|access[ _-]?token|secret|密码|口令|密钥|令牌)\s*(?:is\b|是|为|[:=：])\s*\S+/i,
  /\b\d{17}[\dXx]\b|\b\d{3}-\d{2}-\d{4}\b/,
  /(?:身份证|证件号|护照号|passport(?:\s+(?:number|no\.?))?|social security)\s*(?:是|为|[:=：#])?\s*[A-Za-z0-9-]{5,}/i,
  /(?:诊断|病史|病历|患有|过敏|用药|服药|抑郁症|糖尿病|高血压|怀孕|癌症|HIV|medical history|diagnos(?:is|ed)|allerg(?:y|ic)|medication|diabet(?:es|ic)|pregnan(?:t|cy)|cancer|blood pressure)/i,
];

export function isSensitiveMemoryText(text: string | undefined): boolean {
  return !!text && sensitive.some((pattern) => pattern.test(text));
}

/**
 * The same decision guards tool dispatch, background extraction, automatic acceptance,
 * cross-scope moves, project-file projection and permanent deletion.
 */
export function memoryWritePolicy(facts: MemoryWriteFacts): PolicyResult {
  const isSensitive = isSensitiveMemoryText(facts.text);
  const inferred =
    facts.origin === "inferred" || facts.origin === "execution" || facts.origin === "dream";
  const warnings: PolicyResult["facts"] = [];
  if (facts.scope === "user") warnings.push({ kind: "warning", value: "memory_scope_user" });
  if (inferred) warnings.push({ kind: "warning", value: "memory_low_confidence" });

  // Inferred sensitive material is never persisted or proposed.
  if (inferred && isSensitive) {
    return createPolicyTrace().result(
      {
        decision: "deny",
        reason: "memory_inferred_sensitive",
        risk: "normal",
        facts: warnings,
        canRemember: false,
      },
      "boundary",
    );
  }

  const reason = facts.afterUntrusted
    ? "memory_after_untrusted"
    : isSensitive
      ? "memory_sensitive"
      : facts.crossScopeMove || facts.operation === "move"
        ? "memory_cross_scope_move"
        : facts.projectFile || facts.operation === "project_file"
          ? "memory_project_file"
          : facts.permanentDelete || facts.operation === "remove"
            ? "memory_permanent_delete"
            : "bot_owned_memory";

  return createPolicyTrace().result(
    {
      decision: reason === "bot_owned_memory" ? "allow" : "ask",
      reason,
      risk: "normal",
      facts: warnings,
      canRemember: false,
    },
    "boundary",
  );
}
