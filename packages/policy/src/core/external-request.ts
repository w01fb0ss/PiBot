import { explainPolicyResult } from "./explain.ts";
import type { PolicyRequest, PolicyResult } from "./types.ts";

const ownerOnly = new Set<PolicyRequest["category"]>(["agent_delegation", "memory"]);

// Owner-facing proposals and coordination stay as cards for the owner; everything that reads the
// owner's data or acts on the computer or outward needs a fresh owner answer.
const sensitive = new Set<PolicyRequest["category"]>([
  "background",
  "browser_tabs",
  "computer",
  "image_generation",
  "list_dir",
  "local_network",
  "phone_data",
  "plugin_install",
  "read_ai_config",
  "read_file",
  "read_messages",
  "review",
  "run_command",
  "send_out",
  "video_generation",
  "web",
  "write_file",
]);

export function externalOwnerOnly(request: PolicyRequest): boolean {
  return (
    ownerOnly.has(request.category) ||
    (request.category === "memory_read" && request.groupOnly !== true) ||
    (request.category === "planning" && request.ownerOnly === true)
  );
}

export function externalRequestDecision(
  result: PolicyResult,
  request: PolicyRequest,
): PolicyResult {
  if (result.decision === "deny") return result;
  if (
    result.decision === "allow" &&
    !sensitive.has(request.category) &&
    !(request.category === "connector" && request.operation === "call")
  )
    return result;
  // Retain the original reason for an existing scoped, sensitive or multi-option card.
  const bounded: PolicyResult = {
    ...result,
    decision: "ask",
    reason: result.decision === "allow" ? "external_request_approval" : result.reason,
    canRemember: false,
    canRememberSecrets: false,
  };
  delete bounded.grantScope;
  delete bounded.scriptScope;
  delete bounded.conversationWebDomain;
  delete bounded.taskWebReadAvailable;
  delete bounded.editorSessionShape;
  return explainPolicyResult(bounded, "boundary", "external_request_approval");
}
