import { SECRET_ROUTINE_GRANT_MATCHED } from "../secrets/secret-use.ts";
import {
  BOT_SEND_CONFIRMATION_REASON,
  GIT_CONFIGURATION_CONFIRMATION_REASON,
  GIT_HOOK_CONFIRMATION_REASON,
  GIT_HOOKS_PATH_CONFIRMATION_REASON,
  LANGUAGE_PACK_CONFIRM,
  OUTSIDE_WRITE_REASON,
  PRIVATE_NETWORK_REASON,
  SETTINGS_SECURITY_CONFIRM,
  WINDOWS_FILE_READ_CONFIRMATION,
  WINDOWS_ORDINARY_COMMAND,
  WINDOWS_REQUIRES_APPROVAL,
} from "./confirmation-reasons.ts";
import {
  CONNECTION_CONFIRMATION_REASON,
  REVEAL_CONFIRMATION_REASON,
  yoloMustAsk,
} from "./connection-confirmation.ts";
import { CONNECTOR_NETWORK_CONFIRMATION } from "./connector-network.ts";
import { createPolicyTrace } from "./explain.ts";
import { GIT_ENTRY_CONFIRMATION_REASON } from "./git-entry-policy.ts";
import {
  LISTED_OUTSIDE_SANDBOX_REASON,
  LOCAL_SERVICE_REASON,
  OUTSIDE_SANDBOX_REASON,
} from "./outside-sandbox.ts";
import { ACP_CREATE_CONFIRM, PI_REPAIR_CONFIRM } from "./pi-manager.ts";
import type { PolicyResult } from "./types.ts";

/** Reason code when a routine's per-routine auto-approve toggle allowed an in-sandbox operation. */
export const ROUTINE_AUTO_APPROVE_REASON = "routine_auto_approve";
/** Trace step explaining why a hard limit stayed on an approval card despite routine auto-approve. */
export const ROUTINE_AUTO_APPROVE_NOT_COVERED = "routine_auto_approve_not_covered";
/** Ask reason when a routine accesses a public domain not yet in the global or routine allowlist. */
export const ROUTINE_DOMAIN_APPROVAL_REASON = "routine_domain_approval";

const HARD_LIMIT_ASK_REASONS = new Set<string>([
  OUTSIDE_SANDBOX_REASON,
  LISTED_OUTSIDE_SANDBOX_REASON,
  LOCAL_SERVICE_REASON,
  "system_service_once",
  OUTSIDE_WRITE_REASON,
  "user_send_confirmation",
  BOT_SEND_CONFIRMATION_REASON,
  "paid_generation_confirmation",
  "video_generation_confirmation",
  SETTINGS_SECURITY_CONFIRM,
  LANGUAGE_PACK_CONFIRM,
  PI_REPAIR_CONFIRM,
  ACP_CREATE_CONFIRM,
  "browser_sensitive_confirmation",
  "browser_secret_confirmation",
  "read_ai_config_once",
  CONNECTION_CONFIRMATION_REASON,
  CONNECTOR_NETWORK_CONFIRMATION,
  PRIVATE_NETWORK_REASON,
  GIT_CONFIGURATION_CONFIRMATION_REASON,
  GIT_HOOKS_PATH_CONFIRMATION_REASON,
  GIT_HOOK_CONFIRMATION_REASON,
  GIT_ENTRY_CONFIRMATION_REASON,
  REVEAL_CONFIRMATION_REASON,
  "memory_after_untrusted",
  "memory_sensitive",
  "project_notes_confirmation",
  "knowledge_write_confirmation",
  "external_agent_request",
  WINDOWS_REQUIRES_APPROVAL,
  WINDOWS_FILE_READ_CONFIRMATION,
]);

export interface RoutineAutoApproveOptions {
  /** Whether command isolation (sandbox) is active for this execution target. */
  isolated: boolean;
  /** Whether the user explicitly acknowledged Windows' lack of command isolation for this routine. */
  windowsAcknowledged?: boolean;
  /** Whether the call is a shell command (`run_command` / `write_stdin`). */
  isCommand?: boolean;
}

/**
 * Per-routine auto-approve gate. Runs strictly inside `packages/policy` with zero bypasses:
 * - Every `deny` result (sudo/privilege escalation, protected paths, Pi Bot self data / secrets /
 *   other Bots, cloud metadata, local network, blocked apps, `permission_never`) stays `deny`.
 * - Hard limits (`danger`, strict sandbox / outside-sandbox, outside-workspace writes, user sends,
 *   paid generation, secrets (unless the routine's own token grants cover every use), computer
 *   use, memory, settings security, git hooks/config, always-ask connectors) ALWAYS remain `ask`
 *   and never auto-approve.
 * - Commands require an active sandbox (`isolated: true`), except ordinary Windows commands when
 *   the user explicitly acknowledged the Windows no-sandbox warning for this routine.
 */
export function applyRoutineAutoApprove(
  result: PolicyResult,
  enabled: boolean | undefined,
  options: RoutineAutoApproveOptions,
): PolicyResult {
  if (!enabled || result.decision !== "ask") return result;

  const isCommand =
    options.isCommand === true || result.category === "run_command" || result.command !== undefined;
  const isWindowsOrdinary =
    result.reason === "windows_unisolated" || result.reason === WINDOWS_ORDINARY_COMMAND;

  const blockedByHardLimit =
    result.risk === "danger" ||
    (result.category as string | undefined) === "computer" ||
    (result.category as string | undefined) === "memory" ||
    // Tokens stay a hard limit unless every one matched this routine's own token grant; a Bot's
    // chat grant never stands in for the routine.
    ((result.secretUses?.length ?? 0) > 0 &&
      !result.explanation.some((step) => step.code === SECRET_ROUTINE_GRANT_MATCHED)) ||
    HARD_LIMIT_ASK_REASONS.has(result.reason) ||
    // Never looser than a conversation's YOLO: whatever YOLO keeps asking, this keeps asking
    // too, including reasons added after this list was written.
    (yoloMustAsk(result) && !isWindowsOrdinary) ||
    (isWindowsOrdinary && options.windowsAcknowledged !== true) ||
    (isCommand && !isWindowsOrdinary && !options.isolated);

  const trace = createPolicyTrace(result.explanation);
  if (blockedByHardLimit) {
    if (!trace.steps.some((step) => step.code === ROUTINE_AUTO_APPROVE_NOT_COVERED))
      trace.step("yolo", ROUTINE_AUTO_APPROVE_NOT_COVERED, "ask");
    return { ...result, explanation: trace.steps };
  }

  trace.step("yolo", ROUTINE_AUTO_APPROVE_REASON, "allow");
  const allowed: PolicyResult = {
    ...result,
    decision: "allow",
    reason: ROUTINE_AUTO_APPROVE_REASON,
    canRemember: false,
    explanation: trace.steps,
  };
  if (result.category === "read_ai_config") delete allowed.grantScope;
  return allowed;
}
