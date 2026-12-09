import type { TranslationKey } from "@pibot/i18n";
import type { AuditEntry } from "@pibot/protocol";
import type { AuditT } from "./facts.ts";

/** Also recognize historical records before the dedicated file audit kind existed. */
export function isFileCheckpoint(entry: Pick<AuditEntry, "kind" | "detail">): boolean {
  return (
    entry.kind === "file.checkpoint" ||
    (entry.kind === "exec.finished" && entry.detail.toolName === "managed.checkpoint_create")
  );
}

const skipReasons = {
  checkpoint_bytes_quota: "checkpoint.skip.checkpoint_bytes_quota",
  project_items_quota: "checkpoint.skip.project_items_quota",
  snapshot_unavailable: "checkpoint.skip.snapshot_unavailable",
  authority_changed: "checkpoint.skip.authority_changed",
  capture_interrupted: "checkpoint.skip.capture_interrupted",
  capture_failed: "checkpoint.skip.capture_failed",
} as const satisfies Record<string, TranslationKey>;
type SkipReason = keyof typeof skipReasons;

function skipReason(entry: AuditEntry): SkipReason | undefined {
  const reason = entry.detail.reasonCode;
  return reason && Object.hasOwn(skipReasons, reason) ? (reason as SkipReason) : undefined;
}

/**
 * The row says in one short line whether this round can be undone and, if not, why; the full
 * explanation (quota sizes and so on) stays in the record's details.
 */
export function checkpointAuditSummary(entry: AuditEntry, t: AuditT): string {
  const reason = skipReason(entry);
  return reason
    ? t("audit.checkpoint.skipped", {
        reason: t(`audit.checkpoint.short.${reason}`),
      })
    : t("audit.checkpoint.automatic");
}

export function checkpointAuditNote(entry: AuditEntry, t: AuditT): string {
  const reason = skipReason(entry);
  if (reason) return t(skipReasons[reason]);
  return entry.detail.reasonCode === "retained" ? t("audit.checkpoint.retained") : "";
}

export function checkpointAuditResult(
  entry: AuditEntry,
  t: AuditT,
): {
  text: string;
  tone: "ok" | "warn" | "muted";
} {
  return skipReason(entry)
    ? { text: t("audit.checkpoint.skippedBadge"), tone: "warn" }
    : { text: "", tone: "muted" };
}
