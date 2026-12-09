import type { AuditDetail, AuditEntry } from "@pibot/protocol";

type Row = Pick<AuditEntry, "kind" | "detail">;

/**
 * Records about something a Bot asked for or was given: the person only answered, so the row
 * stays the Bot's even though the record says the person acted.
 */
const botSubjectKinds = new Set<string>([
  "approval.requested",
  "approval.paused",
  "approval.resolved",
  "grant.created",
  "grant.revoked",
  "policy.denied",
  "external_agent.permission",
  "collaboration.queued",
]);

/**
 * Who acted, as recorded. Program-install rows written before they stored an actor: the
 * confirmation, refusal and removal are clicks on the person's own card (ACP is refused), the
 * offer and the install itself are Pi Bot's own work.
 */
export function auditActor(entry: Row): AuditDetail["actor"] {
  const detail = entry.detail;
  if (detail.actor || entry.kind !== "skill.tool.installed") return detail.actor;
  const result = detail.skillTool?.result;
  return result === "approved" || result === "declined" || result === "removed" ? "user" : "system";
}

/** A client-wide failure has no owning Bot; the record is filed under main but belongs to the system. */
export function isSystemAudit(entry: Row): boolean {
  if (entry.kind === "runtime.drain_failed")
    return entry.detail.reasonCode === "interactive_drain_failed";
  // Pi Bot's own skill work (built-in sync, a program install it ran), not the Bot's.
  return (
    (entry.kind === "skill.changed" || entry.kind === "skill.tool.installed") &&
    auditActor(entry) === "system"
  );
}

/**
 * Rows a person did themselves are filed under a Bot (the audit table needs one) but belong to
 * the user: a skill imported or given, a switch turned, the Git install from its card. The page
 * shows the person, not the Bot the row is filed under.
 */
export function isUserAudit(entry: Row): boolean {
  return auditActor(entry) === "user" && !botSubjectKinds.has(entry.kind);
}

/**
 * The row shows the person or the app instead of a Bot, yet the record still belongs to that
 * Bot (a skill given to it, its YOLO switch): the details name the Bot so nothing is lost. The Git
 * install and a client-wide failure are filed under main only because a Bot is required.
 */
export function auditOwnerHidden(entry: Row): boolean {
  return (
    entry.kind !== "git.install" &&
    entry.kind !== "runtime.drain_failed" &&
    (isUserAudit(entry) || isSystemAudit(entry))
  );
}
