import type { TranslationKey } from "@pibot/i18n";
import { type AuditEntry, agentDescriptor } from "@pibot/protocol";
import type { AuditT } from "./facts.ts";
import { safeAuditText } from "./text.ts";

type Tone = "ok" | "warn" | "danger" | "muted";

export function isAgentAudit(entry: Pick<AuditEntry, "kind">): boolean {
  return entry.kind.startsWith("external_agent.") || entry.kind.startsWith("acp.");
}

function agentName(entry: AuditEntry, t: AuditT): string {
  const id = entry.detail.externalAgent?.agentId;
  return id && id !== "custom" ? agentDescriptor(id).name : t("audit.externalAgent.custom");
}

const actionKeys: Record<string, TranslationKey> = {
  execute: "audit.externalAgent.action.execute",
  edit: "audit.externalAgent.action.edit",
  delete: "audit.externalAgent.action.delete",
  move: "audit.externalAgent.action.move",
  read: "audit.externalAgent.action.read",
  search: "audit.externalAgent.action.search",
  fetch: "audit.externalAgent.action.fetch",
};

/** A turn that ended by itself; anything else stopped or failed. */
const finishedCodes = new Set(["end_turn", "stop", "max_tokens", "max_turn_requests"]);
const stoppedCodes = new Set(["aborted", "cancelled", "refusal"]);

/**
 * External agents and editors (ACP) stored a fixed bilingual tag ("External agent started / 外部
 * Agent 开始") or the raw event name ("acp.attach") as the summary; the page names the agent or
 * editor and what happened instead.
 */
export function agentAuditSummary(entry: AuditEntry, t: AuditT): string {
  const detail = entry.detail;
  if (entry.kind.startsWith("acp.")) {
    const name =
      safeAuditText(detail.originLabel ?? detail.acpClient?.name) || t("audit.acp.editor");
    const key: TranslationKey =
      entry.kind === "acp.attach"
        ? "audit.acp.attach"
        : entry.kind === "acp.detach"
          ? "audit.acp.detach"
          : entry.kind === "acp.session.new"
            ? "audit.acp.sessionNew"
            : "audit.acp.sessionAttach";
    return t(key, { name });
  }
  const agent = agentName(entry, t);
  switch (entry.kind) {
    case "external_agent.prewarmed":
      return t("audit.externalAgent.prewarmed");
    case "external_agent.started":
      return t(
        detail.externalAgent?.isolation === "unisolated"
          ? "audit.externalAgent.startedOutside"
          : "audit.externalAgent.started",
        { agent },
      );
    case "external_agent.finished": {
      const code = detail.reasonCode ?? "";
      return t(
        finishedCodes.has(code)
          ? "audit.externalAgent.finished"
          : stoppedCodes.has(code)
            ? "audit.externalAgent.stopped"
            : "audit.externalAgent.failed",
        { agent },
      );
    }
    default: {
      const kind = detail.externalAgent?.actionKind ?? "";
      return t("audit.externalAgent.permission", {
        agent,
        action: t(actionKeys[kind] ?? "audit.externalAgent.action.other"),
      });
    }
  }
}

export function agentAuditResult(entry: AuditEntry, t: AuditT): { text: string; tone: Tone } {
  const detail = entry.detail;
  if (entry.kind === "external_agent.started")
    return detail.externalAgent?.isolation === "unisolated"
      ? { text: t("audit.externalAgent.outside"), tone: "warn" }
      : { text: "", tone: "muted" };
  if (entry.kind === "external_agent.finished") {
    const code = detail.reasonCode ?? "";
    if (finishedCodes.has(code)) return { text: t("activity.done"), tone: "muted" };
    return stoppedCodes.has(code)
      ? { text: t("audit.result.stopped"), tone: "warn" }
      : { text: t("audit.result.failed"), tone: "danger" };
  }
  if (entry.kind === "external_agent.permission") {
    if (detail.decision === "deny") return { text: t("activity.deniedUnknown"), tone: "danger" };
    if (detail.decision === "allow") return { text: t("activity.allowedUnknown"), tone: "muted" };
  }
  return { text: "", tone: "muted" };
}

/** How the agent ran and how much it did; the agent's own reply never reaches the record. */
export function agentAuditFacts(entry: AuditEntry, t: AuditT) {
  const agent = entry.detail.externalAgent;
  const facts: { label: string; value: string }[] = [];
  if (agent?.isolation)
    facts.push({
      label: t("audit.externalAgent.isolation"),
      value: t(
        agent.isolation === "unisolated"
          ? "audit.externalAgent.outside"
          : "audit.externalAgent.inSandbox",
      ),
    });
  if (agent?.steps !== undefined)
    facts.push({ label: t("audit.externalAgent.steps"), value: String(agent.steps) });
  return facts;
}
