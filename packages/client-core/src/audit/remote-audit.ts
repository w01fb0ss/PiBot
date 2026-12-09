import type { TranslationKey } from "@pibot/i18n";
import {
  type AuditEntry,
  endpointCapabilityCatalog,
  type PhoneActionMethod,
} from "@pibot/protocol";
import type { AuditT } from "./facts.ts";

type Tone = "ok" | "warn" | "danger" | "muted";

/** Every phone request that changes something, in words; typed so a new action needs a name. */
const phoneActions: Record<PhoneActionMethod, TranslationKey> = {
  "chat.send": "activity.phone.send",
  "chat.append": "activity.phone.send",
  "chat.abort": "activity.phone.stop",
  "chat.retryFromMessage": "activity.phone.retry",
  "chat.compact": "activity.phone.compact",
  "chat.compact.cancel": "activity.phone.compactCancel",
  "runs.retry": "activity.phone.retry",
  "approvals.resolve": "activity.phone.approval",
  "computer.grant.resolve": "activity.phone.computer",
  "computer.foreground.resolve": "activity.phone.computer",
  "credentials.login.resolve": "activity.phone.login",
  "drafts.resolve": "activity.phone.draft",
  "execution.set": "activity.phone.mode",
  "execution.question.answer": "activity.phone.answer",
  "execution.tasks.cancel": "activity.phone.cancelTask",
  "continuations.resume": "activity.phone.continue",
  "changes.checkpoints.restore": "activity.phone.restore",
  "conversations.yolo.set": "activity.phone.yolo",
  "topics.create": "activity.phone.topic",
  "topics.switch": "activity.phone.switchTopic",
  "topics.workplace.set": "activity.phone.workplace",
  "topics.workplace.update": "activity.phone.workplace",
  "workplaces.pick": "activity.phone.workplace",
  "groups.create": "activity.phone.settings",
  "groups.update": "activity.phone.settings",
  "groups.addMember": "activity.phone.members",
  "groups.removeMember": "activity.phone.members",
  "groups.memory.remove": "activity.phone.memory",
  "groups.execution.set": "activity.phone.mode",
  "groups.topics.create": "activity.phone.topic",
  "groups.topics.switch": "activity.phone.switchTopic",
  "groups.workflow.resolve": "activity.phone.groupPlan",
  "groups.plan.resolve": "activity.phone.groupPlan",
  "groups.plan.choose": "activity.phone.groupPlan",
  "bots.update": "activity.phone.settings",
  "memory.remove": "activity.phone.memory",
  "skills.setEnabled": "activity.phone.skill",
  "routines.setEnabled": "activity.phone.routines",
  "routines.pauseAll": "activity.phone.routines",
  "routines.resumeAll": "activity.phone.routines",
  "routines.runNow": "activity.phone.runNow",
  "routines.preauth.revoke": "activity.phone.routines",
  "routines.rerunBlockedStep": "activity.phone.routines",
  "routines.firstRun.promote": "activity.phone.routines",
  "routines.proposal.resolve": "activity.phone.routines",
  "permissions.set": "activity.phone.settings",
  "grants.revoke": "activity.phone.revoke",
  "connectors.update": "activity.phone.connector",
  "teams.healthRepair": "activity.phone.repair",
  "endpoints.capability.set": "activity.phone.capability",
  "personalTodos.create": "activity.phone.todo",
  "personalTodos.update": "activity.phone.todo",
  "personalTodos.setStatus": "activity.phone.todo",
  "personalTodos.delete": "activity.phone.todo",
  "remote.session.update": "activity.phone.push",
  "remote.browser.view": "activity.phone.browser",
  "remote.browser.takeover": "activity.phone.takeover",
  "remote.browser.navigate": "activity.phone.navigate",
  "remote.browser.stop": "activity.phone.browserStop",
  "remote.share.upload": "activity.phone.share",
  "remote.groupEvidence.export": "activity.phone.evidence",
  "remote.offline.upload": "activity.phone.offlineUpload",
  "offline.runner": "activity.phone.offlineControl",
  "offline.tool": "activity.phone.offlineTool",
  "offline.model_request": "activity.phone.offlineModel",
};

function phoneAction(method: string): TranslationKey | undefined {
  return Object.hasOwn(phoneActions, method)
    ? phoneActions[method as PhoneActionMethod]
    : undefined;
}

/** A device capability's own name from the shared catalog, in the reader's language. */
function capabilityName(id: string | undefined, t: AuditT): string {
  const known = endpointCapabilityCatalog.find((item) => item.id === id);
  if (!known) return t("audit.remote.capabilityUnknown");
  return t("audit.summaryLanguage") === "zh" ? known.name.zh : known.name.en;
}

const changedTitles: Record<string, (code: string) => TranslationKey> = {
  "remote.push": (code) =>
    code === "token_unregistered" ? "audit.remote.push.unregistered" : "audit.remote.push.sent",
  "remote.runnerControl": (code) =>
    code === "issued" ? "audit.remote.runnerControl.issued" : "audit.remote.runnerControl.revoked",
  "remote.runnerControl.set": (code) =>
    code === "enabled"
      ? "audit.remote.runnerControl.enabled"
      : "audit.remote.runnerControl.disabled",
  "remote.offline": (code) =>
    (
      ({
        key_sent: "audit.remote.offline.keySent",
        key_cleared: "audit.remote.offline.keyCleared",
        model_synced: "audit.remote.offline.modelSynced",
        bot_offline_on: "audit.remote.offline.botOn",
        bot_offline_off: "audit.remote.offline.botOff",
      }) as Record<string, TranslationKey>
    )[code] ?? "audit.remote.offline.other",
  "devices.pairStart": () => "audit.remote.paired",
  "devices.rename": () => "audit.remote.renamed",
  "devices.revoke": (code) =>
    code === "completed" || code === "delivered"
      ? "audit.remote.revokeDone"
      : code === "delivery_pending" || code === "relay_revocation_pending"
        ? "audit.remote.revokePending"
        : code === "remove_anyway_requested" || code === "removed_without_peer_confirmation"
          ? "audit.remote.revokeForced"
          : code === "runner_revoked"
            ? "audit.remote.runnerRevoked"
            : "audit.remote.revoked",
  "devices.runnerPair": (code) =>
    code === "paired" ? "activity.runner.paired" : "activity.runner.refused",
  "remote.settings.set": (code) => (code === "enabled" ? "audit.remote.on" : "audit.remote.off"),
  "remote.stun.set": (code) =>
    code === "auto" ? "audit.remote.stunAuto" : "audit.remote.stunFixed",
  "remote.stun.measure": () => "audit.remote.stunMeasure",
};

export function remoteAuditSummary(entry: AuditEntry, t: AuditT): string {
  const detail = entry.detail;
  const method = detail.target ?? "";
  const code = detail.reasonCode ?? "";
  if (detail.offlineRunner) return t("activity.phone.offlineControl");
  if (entry.kind === "remote.changed") {
    // Device capability records (the endpoint registry) name the capability, not a method.
    if (code.startsWith("endpoint_")) {
      const name = capabilityName(code === "endpoint_capability_unknown" ? undefined : method, t);
      return t(
        code === "endpoint_user_on"
          ? "audit.remote.capabilityOn"
          : code === "endpoint_off"
            ? "audit.remote.capabilityOff"
            : "audit.remote.capabilitySeen",
        { name },
      );
    }
    const title = changedTitles[method];
    if (title) return t(title(code));
    const action = phoneAction(method);
    return action ? t("activity.remote.action", { action: t(action) }) : t("audit.remote.other");
  }
  // A resume the computer could not serve (it restarted, or the gap left its buffer) is how
  // reconnecting works: the phone reloads its screens. Read as a refusal, it looked like a
  // security block (phone test 2026-11-16). A request refused at the gate still says refused.
  if (method === "events.resume" && code === "failed") return t("activity.phone.resumeReload");
  const action = phoneAction(method);
  return t(code === "refused" ? "activity.phone.refused" : "activity.phone.action", {
    action: action ? t(action) : t("activity.phone.other"),
  });
}

export function remoteAuditResult(entry: AuditEntry, t: AuditT): { text: string; tone: Tone } {
  const code = entry.detail.reasonCode ?? "";
  const method = entry.detail.target ?? "";
  if (code === "refused") return { text: t("activity.deniedUnknown"), tone: "danger" };
  if (code === "failed" || code === "drain_failed")
    return method === "events.resume"
      ? { text: "", tone: "muted" }
      : { text: t("audit.result.failed"), tone: "danger" };
  if (code === "started") return { text: t("activity.running"), tone: "muted" };
  if (code === "permission_widened") return { text: t("audit.remote.widened"), tone: "warn" };
  if (code === "unlock_required") return { text: t("audit.remote.unlockRequired"), tone: "danger" };
  if (entry.kind === "remote.request")
    return code === "sent"
      ? { text: t("audit.result.sent"), tone: "warn" }
      : { text: t("activity.done"), tone: "muted" };
  if (method === "remote.push" && code === "sent")
    return { text: t("audit.result.sent"), tone: "muted" };
  if (method === "remote.offline" && code === "key_sent")
    return { text: t("audit.result.sent"), tone: "warn" };
  if (code === "delivery_pending" || code === "relay_revocation_pending")
    return { text: t("audit.remote.waiting"), tone: "warn" };
  if (method === "devices.runnerPair" && code === "paired")
    return { text: t("activity.done"), tone: "ok" };
  return { text: "", tone: "muted" };
}
