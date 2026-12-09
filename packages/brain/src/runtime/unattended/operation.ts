import { createHash } from "node:crypto";
import type { LocalToolCall } from "@pibot/agent";
import {
  mustAskNow,
  nonRememberableReason,
  preauthorizableOperation,
  routineCommandPreauthDomains,
} from "@pibot/policy";
import type { RoutineNonRememberableReason, RoutinePreauthInput } from "@pibot/protocol-base";
import type { PreparedTool } from "../../core/local-types.ts";
import { toolPermissionCategory } from "../../core/tool-category.ts";
import type { LocalService } from "../../local-service.ts";

export function operationCategory(local: LocalService, call: LocalToolCall) {
  return toolPermissionCategory(call.tool, local.deps.capabilityTools) ?? call.tool;
}

/** "Ask every time" is answered by the person, never by a stored routine consent. */
export function connectionAsksNow(prepared: Pick<PreparedTool, "result" | "connectorPolicy">) {
  return mustAskNow(prepared.connectorPolicy) || mustAskNow(prepared.result);
}

/**
 * The operation a pre-authorization could cover for this prepared tool, or undefined when it can
 * never be pre-authorized (deny, danger, no scope, …). Pure policy: no unattended-run state.
 */
export function preauthOperation(local: LocalService, prepared: PreparedTool, isolated: boolean) {
  return preauthOperations(local, prepared, isolated).primary;
}

/**
 * Computes the primary narrowed pre-authorization scope, any additional domain scopes implied by a
 * sandboxed command's public network targets, and why the operation cannot be remembered if ineligible.
 */
export function preauthOperations(
  local: LocalService,
  prepared: PreparedTool,
  isolated: boolean,
): {
  primary?: RoutinePreauthInput;
  all: RoutinePreauthInput[];
  nonRememberable?: RoutineNonRememberableReason;
} {
  const { result } = prepared;
  const category = operationCategory(local, prepared.call);
  const platform = prepared.boundary?.location?.platform ?? local.deps.platform;
  const domainExtras = routineCommandPreauthDomains(
    category,
    result,
    prepared.boundary,
    platform,
    isolated,
  );
  if (
    connectionAsksNow(prepared) &&
    !(
      !mustAskNow(prepared.connectorPolicy) &&
      result.reason === "command_network_confirmation" &&
      domainExtras.length > 0
    )
  ) {
    return {
      all: [],
      nonRememberable:
        nonRememberableReason(category, result, prepared.boundary, platform, isolated) ??
        "must_ask",
    };
  }
  const normalizedResult =
    result.grantScope?.kind === "web_read"
      ? {
          ...result,
          ...(result.domain
            ? { grantScope: { kind: "domain" as const, domain: result.domain } }
            : { grantScope: undefined, canRemember: false }),
        }
      : result;
  const primary =
    preauthorizableOperation(category, normalizedResult, prepared.boundary, platform, isolated) ??
    domainExtras[0];
  if (!primary) {
    return {
      all: [],
      nonRememberable: nonRememberableReason(
        category,
        normalizedResult,
        prepared.boundary,
        platform,
        isolated,
      ),
    };
  }
  const seen = new Set<string>([JSON.stringify(primary)]);
  const all: RoutinePreauthInput[] = [primary];
  for (const extra of domainExtras) {
    const key = JSON.stringify(extra);
    if (!seen.has(key)) {
      seen.add(key);
      all.push(extra);
    }
  }
  return { primary, all };
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, canonical(item)]),
    );
  return value;
}
// Persist only a versioned digest, not content. A reentry's new tool_call ID is not consent identity.
export function routineOperationHash(prepared: PreparedTool) {
  const { result } = prepared;
  return createHash("sha256")
    .update(
      JSON.stringify([
        "routine-approval-facts-v2",
        prepared.call.tool,
        canonical(prepared.call.input),
        prepared.cwd,
        canonical({
          path: result.path,
          analysis: result.analysis,
          command: result.command,
          url: result.url,
          domain: result.domain,
          risk: result.risk,
          facts: result.facts,
          scope: result.grantScope,
          searchRecipient: prepared.searchRecipient,
          sendPaths: prepared.sendPaths,
          messageScope: prepared.messageScope,
          connector: prepared.connector,
          capabilityPolicyBinding: prepared.capabilityPolicyBinding,
          // A parked human answer binds the exact memory text, even for category-only edits.
          // The reason can change when a resumed run reloads its context; consent cannot.
          memory: prepared.memorySafety && {
            digest: prepared.memorySafety.digest,
            scope: prepared.memorySafety.scope,
          },
          roots: prepared.roots,
          // Absent (and so not hashed) unless the call opens folders outside the workplace.
          outsideWriteRoots: result.outsideWriteRoots,
        }),
      ]),
    )
    .digest("hex");
}

/** A parked public-command approval may acquire exactly its own remembered domain scope.
 * Bind the expected bounded network to the existing operation digest, so a later reentry
 * still cannot rely on this approval if any part of its preparation or allowlist changes. */
export function routineBoundReadOperationHash(prepared: PreparedTool): string | undefined {
  const { result } = prepared;
  if (
    prepared.call.tool !== "run_command" ||
    result.decision !== "allow" ||
    !["readonly_command", "sandboxed_command"].includes(result.reason) ||
    result.risk !== "normal" ||
    result.analysis?.readonly !== true ||
    result.analysis.incomplete ||
    !result.analysis.network ||
    !result.analysis.domains.length ||
    result.commandNetwork?.allowAll !== false ||
    !result.analysis.domains.every((domain) => result.commandNetwork?.domains.includes(domain))
  )
    return undefined;
  return createHash("sha256")
    .update(
      JSON.stringify([
        "routine-approved-bounded-read-v1",
        routineOperationHash(prepared),
        [...new Set(result.commandNetwork.domains)].sort(),
      ]),
    )
    .digest("hex");
}

export function routineOperationMatches(prepared: PreparedTool, hash: string) {
  return (
    routineOperationHash(prepared) === hash || routineBoundReadOperationHash(prepared) === hash
  );
}
