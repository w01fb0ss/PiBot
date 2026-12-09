import type { AuditKind } from "./audit.ts";

/**
 * Phone requests that change something on the computer. Every other phone request a phone made
 * only read (or was a sync / reconnect handshake), and older versions recorded those by the
 * thousand; on the records page they read as 「手机：远控操作」 over and over.
 */
export const phoneActionMethods = [
  "chat.send",
  "chat.append",
  "chat.abort",
  "chat.retryFromMessage",
  "chat.compact",
  "chat.compact.cancel",
  "runs.retry",
  "approvals.resolve",
  "computer.grant.resolve",
  "computer.foreground.resolve",
  "credentials.login.resolve",
  "drafts.resolve",
  "execution.set",
  "execution.question.answer",
  "execution.tasks.cancel",
  "continuations.resume",
  "changes.checkpoints.restore",
  "conversations.yolo.set",
  "topics.create",
  "topics.switch",
  "topics.workplace.set",
  "topics.workplace.update",
  "workplaces.pick",
  "groups.create",
  "groups.update",
  "groups.addMember",
  "groups.removeMember",
  "groups.memory.remove",
  "groups.execution.set",
  "groups.topics.create",
  "groups.topics.switch",
  "groups.workflow.resolve",
  "groups.plan.resolve",
  "groups.plan.choose",
  "bots.update",
  "memory.remove",
  "skills.setEnabled",
  "routines.setEnabled",
  "routines.pauseAll",
  "routines.resumeAll",
  "routines.runNow",
  "routines.preauth.revoke",
  "routines.rerunBlockedStep",
  "routines.firstRun.promote",
  "routines.proposal.resolve",
  "permissions.set",
  "grants.revoke",
  "connectors.update",
  "teams.healthRepair",
  "endpoints.capability.set",
  "personalTodos.create",
  "personalTodos.update",
  "personalTodos.setStatus",
  "personalTodos.delete",
  "remote.session.update",
  "remote.browser.view",
  "remote.browser.takeover",
  "remote.browser.navigate",
  "remote.browser.stop",
  "remote.share.upload",
  "remote.groupEvidence.export",
  "remote.offline.upload",
  "offline.runner",
  "offline.tool",
  "offline.model_request",
] as const;
export type PhoneActionMethod = (typeof phoneActionMethods)[number];

/**
 * One condition on a stored record. `is` / `not` name detail fields by dot path; a missing or
 * non-text field reads as "" so the client and SQL agree on it.
 */
export interface QuietAuditRule {
  kind: AuditKind;
  is?: Readonly<Record<string, readonly string[]>>;
  not?: Readonly<Record<string, readonly string[]>>;
}

/**
 * Records the activity page keeps behind 「显示内部事件」: plumbing that says nothing a person
 * needs (an editor reconnecting every few minutes, a runner authorisation renewed thousands of
 * times a week, the phone's background reads). They are still written and still listed with the
 * switch on; only the default view leaves them out. The list and the per-category counts read
 * this one table, so a category's number always matches what it lists.
 */
export const quietAuditRules: readonly QuietAuditRule[] = [
  { kind: "acp.attach" },
  { kind: "acp.detach" },
  { kind: "acp.session.attach" },
  { kind: "acp.session.new" },
  { kind: "external_agent.prewarmed" },
  // The finished row reports the turn; a start only matters when the agent ran outside the sandbox.
  { kind: "external_agent.started", not: { "externalAgent.isolation": ["unisolated"] } },
  // Asks Pi Bot answered by doing the work itself (a bridge tool, a command or write it ran for
  // the agent): that work has its own approval and command records, so this one only repeats it.
  {
    kind: "external_agent.permission",
    is: {
      reasonCode: [
        "pibot_bridge_gated",
        "pibot_ran_for_agent",
        "pibot_run_refused",
        "pibot_wrote_for_agent",
        "pibot_write_refused",
      ],
    },
  },
  // Allowed asks Pi Bot's own gate decided (a policy allow, YOLO, allow-this-round or a card):
  // each wrote its own approval record naming the file or command, so this generic line only
  // repeats it. Refusals stay visible, and so do allows decided elsewhere without an approval
  // record of their own (a blocked command Pi Bot reran for the agent). A new allow path in
  // permission-bridge.ts that writes no approval record must add its reason code here.
  {
    kind: "external_agent.permission",
    is: { decision: ["allow"] },
    not: { reasonCode: ["pibot_reran_blocked_command", "no_action"] },
  },
  { kind: "command.logs.prune" },
  // The Bot looking up which of its own tools to load: nothing ran, nothing was read or sent, and
  // filed under the command kind it read as a command (「运行命令 · 查找工具」).
  { kind: "exec.finished", is: { toolName: ["tool_discover"] } },
  // Schema bookkeeping at startup: nothing a person can act on, and nothing they did.
  { kind: "group.workflow.migrated" },
  { kind: "group.workflow.recovered" },
  { kind: "group.reference.purged" },
  { kind: "remote.changed", is: { actor: ["automatic"], target: ["remote.runnerControl"] } },
  {
    kind: "remote.changed",
    is: { actor: ["automatic"], target: ["remote.offline"], reasonCode: ["model_synced"] },
  },
  {
    kind: "remote.changed",
    is: {
      reasonCode: [
        "endpoint_first_seen",
        "endpoint_attributes_changed",
        "endpoint_capability_unknown",
      ],
    },
  },
  // Each phone action writes "started" and then its outcome; the outcome row tells the story.
  { kind: "remote.request", is: { reasonCode: ["started"] } },
  // A refusal at the gate stays visible whatever was asked.
  { kind: "remote.request", not: { target: phoneActionMethods, reasonCode: ["refused"] } },
];

function field(detail: unknown, path: string): string {
  let value: unknown = detail;
  for (const key of path.split(".")) {
    value =
      value && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined;
  }
  return typeof value === "string" ? value : "";
}

export function isQuietAudit(entry: { kind: string; detail: unknown }): boolean {
  return quietAuditRules.some(
    (rule) =>
      rule.kind === entry.kind &&
      Object.entries(rule.is ?? {}).every(([path, values]) =>
        values.includes(field(entry.detail, path)),
      ) &&
      Object.entries(rule.not ?? {}).every(
        ([path, values]) => !values.includes(field(entry.detail, path)),
      ),
  );
}
