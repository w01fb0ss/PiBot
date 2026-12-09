// Programmatic execution-event capture (no extra model calls).
// Every candidate enters the normal memory service with `source: "execution"` and low confidence.
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { BrainRedactor, MemoryExecutionEvent } from "@pibot/brain/kit";
import type { MemoryEvidenceRef } from "@pibot/protocol-base";
import { MemoryProjectsRepo, seenRepeatedly } from "@pibot/storage";
import { isDurableProjectFact } from "./memory-project-filter.ts";
import type { MemoryService } from "./memory-service.ts";

const LOCKFILE_RULES: readonly {
  lockfile: string;
  failedTool: RegExp;
  rule: string;
}[] = [
  {
    lockfile: "pnpm-lock.yaml",
    failedTool: /\b(?:npm|yarn)\s+(?:install|i|add|run|test|build|exec|ci)\b/i,
    rule: "This project uses pnpm (pnpm-lock.yaml is present); prefer pnpm over npm/yarn commands.",
  },
  {
    lockfile: "yarn.lock",
    failedTool: /\b(?:npm|pnpm)\s+(?:install|i|add|run|test|build|exec|ci)\b/i,
    rule: "This project uses yarn (yarn.lock is present); prefer yarn over npm/pnpm commands.",
  },
  {
    lockfile: "bun.lockb",
    failedTool: /\b(?:npm|pnpm|yarn)\s+(?:install|i|add|run|test|build|exec|ci)\b/i,
    rule: "This project uses bun (bun.lockb is present); prefer bun commands.",
  },
  {
    lockfile: "bun.lock",
    failedTool: /\b(?:npm|pnpm|yarn)\s+(?:install|i|add|run|test|build|exec|ci)\b/i,
    rule: "This project uses bun (bun.lock is present); prefer bun commands.",
  },
  {
    lockfile: "uv.lock",
    failedTool: /\b(?:pip|pip3|poetry)\s+(?:install|run|sync)\b/i,
    rule: "This project uses uv (uv.lock is present); prefer uv over pip/poetry.",
  },
];

/**
 * Inspects a failed command against known project lockfiles without invoking any model.
 * Returns a durable project rule description when a package-manager mismatch is observed.
 */
export function detectLockfileRule(command: string, projectPath: string): string | undefined {
  for (const entry of LOCKFILE_RULES) {
    if (!entry.failedTool.test(command)) continue;
    try {
      if (existsSync(join(projectPath, entry.lockfile))) return entry.rule;
    } catch {
      // Unreadable project directory must never break a running chat turn.
    }
  }
  return undefined;
}

function summarizeChange(failedSummary: string, succeededSummary: string, maxChars = 260): string {
  const clean = (value: string) => value.replace(/\s+/g, " ").trim().slice(0, 110);
  const text = `Retry succeeded after failure: changed from "${clean(failedSummary)}" to "${clean(succeededSummary)}".`;
  return Array.from(text).slice(0, maxChars).join("");
}

function buildEvidence(event: MemoryExecutionEvent): MemoryEvidenceRef[] {
  const refs: MemoryEvidenceRef[] = [];
  if (event.runId) refs.push({ kind: "run", id: event.runId });
  if (event.auditId) refs.push({ kind: "audit", id: event.auditId });
  return refs;
}

/**
 * Converts a programmatic execution observation into a low-confidence `execution`-source
 * memory candidate. Sensitive items are denied by policy; boundary candidates (rejected
 * approvals/tools) and project rules always wait for explicit human confirmation.
 */
export function captureExecutionEvent(
  memory: MemoryService,
  db: DatabaseSync,
  redactor: BrainRedactor,
  event: MemoryExecutionEvent,
): boolean {
  const evidence = buildEvidence(event);
  try {
    if (event.kind === "project_rule_discovered") {
      if (!event.projectPath) return false;
      const ruleText =
        event.rule ??
        (event.failedCommand
          ? detectLockfileRule(event.failedCommand, event.projectPath)
          : undefined);
      if (!ruleText) return false;
      const redacted = redactor.redact(ruleText);
      if (!isDurableProjectFact(redacted, event.projectPath).eligible) return false;
      const project = new MemoryProjectsRepo(db).ensure(event.projectPath);
      const projectMeta = memory.projectProposalForPath(event.projectPath, redacted);
      memory.execute(
        event.botId,
        null,
        {
          tool: "memory_add",
          args: {
            scope: "project",
            category: "work",
            memoryType: "semantic",
            text: redacted,
          },
        },
        false,
        undefined,
        event.groupId,
        undefined,
        project.id,
        true,
        projectMeta,
        "execution",
        evidence,
      );
      return true;
    }

    if (event.kind === "approval_rejected") {
      const target = redactor.redact(event.target).replace(/\s+/g, " ").trim().slice(0, 180);
      if (!target) return false;
      const text = `Do not perform "${target}" without explicit confirmation (previously rejected).`;
      if (!seenRepeatedly(db, event.botId, event.kind, text)) return false;
      memory.execute(
        event.botId,
        null,
        {
          tool: "memory_add",
          args: {
            scope: "bot",
            category: "work",
            memoryType: "constraint",
            text,
          },
        },
        false,
        undefined,
        event.groupId,
        undefined,
        undefined,
        // Boundary candidates are NEVER auto-active.
        true,
        undefined,
        "execution",
        evidence,
      );
      return true;
    }

    if (event.kind === "retry_succeeded") {
      const text = redactor.redact(summarizeChange(event.failedSummary, event.succeededSummary));
      if (!text) return false;
      if (!seenRepeatedly(db, event.botId, event.kind, text)) return false;
      memory.execute(
        event.botId,
        null,
        {
          tool: "memory_add",
          args: {
            scope: "bot",
            category: "how_to",
            memoryType: "procedural",
            text,
          },
        },
        false,
        undefined,
        event.groupId,
        undefined,
        undefined,
        true,
        undefined,
        "execution",
        evidence,
      );
      return true;
    }

    if (event.kind === "delivered_file_edited") {
      const summary = redactor.redact(event.diffSummary).replace(/\s+/g, " ").trim().slice(0, 220);
      if (!summary) return false;
      const fileLabel = event.fileName ? ` (${redactor.redact(event.fileName).slice(0, 60)})` : "";
      const text = Array.from(`User edited delivered file${fileLabel}: ${summary}`)
        .slice(0, 300)
        .join("");
      if (!seenRepeatedly(db, event.botId, event.kind, text)) return false;
      memory.execute(
        event.botId,
        null,
        {
          tool: "memory_add",
          args: {
            scope: "bot",
            category: "about_you",
            memoryType: "preference",
            text,
          },
        },
        false,
        undefined,
        event.groupId,
        undefined,
        undefined,
        true,
        undefined,
        "execution",
        evidence,
      );
      return true;
    }

    if (event.kind === "group_plan_repaired") {
      const summary = redactor
        .redact(event.repairSummary)
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 240);
      if (!summary) return false;
      const text = Array.from(`Group plan succeeded after repair: ${summary}`)
        .slice(0, 300)
        .join("");
      if (!event.groupId) return false;
      // Observations from another group cannot make this group's experience eligible.
      if (!seenRepeatedly(db, event.groupId, event.kind, text)) return false;
      return memory.proposeGroupExperience(event.botId, event.groupId, text, evidence);
    }

    return false;
  } catch {
    // Duplicate/policy-denied/quota candidates are expected skips and must never disrupt a user run.
    return false;
  }
}
