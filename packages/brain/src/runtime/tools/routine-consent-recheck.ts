import { commandNetwork } from "@pibot/policy";
import type { PreparedTool, ToolRunContext } from "../../core/local-types.ts";
import type { LocalService } from "../../local-service.ts";
import { routineBoundReadOperationHash } from "../unattended/operation.ts";
import { approvedUnchanged } from "./local-prepare.ts";

function domains(values: readonly string[]) {
  return JSON.stringify([...new Set(values)].sort());
}

/** Predict the policy fields changed only by this card's approved domain scopes. This snapshot
 * is used exclusively to compare rechecks or to bind a parked checkpoint, never dispatched. */
export function predictRoutineCommandConsent(
  local: LocalService,
  context: ToolRunContext,
  original: PreparedTool,
  isolated: boolean,
) {
  const { result } = original;
  if (
    !context.routineRunId ||
    !isolated ||
    original.call.tool !== "run_command" ||
    result.decision !== "ask" ||
    result.reason !== "command_network_confirmation" ||
    result.risk !== "normal" ||
    result.analysis?.readonly !== true ||
    result.analysis.incomplete !== false ||
    !result.analysis.network ||
    !result.analysis.domains.length ||
    result.commandNetwork !== undefined
  )
    return undefined;
  const before = local.unattendedAuthorization.allowedDomains(context);
  const granted = local.unattendedAuthorization
    .operations(original, isolated)
    .all.flatMap(({ category, scope }) =>
      category === "web" && scope.kind === "domain" ? [scope.domain] : [],
    );
  if (!granted.length) return undefined;
  const expectedDomains = [...before, ...granted];
  const network = commandNetwork({
    boundary: original.boundary,
    settings: original.settings,
    routineAllowedDomains: expectedDomains,
  });
  if (!result.analysis.domains.every((domain) => network.domains.includes(domain)))
    return undefined;
  const facts = result.facts.filter(
    (fact) => fact.kind !== "warning" || fact.value !== "command_network_confirmation",
  );
  const operationHash = routineBoundReadOperationHash({
    ...original,
    result: {
      ...result,
      decision: "allow",
      reason: "readonly_command",
      facts,
      commandNetwork: network,
    },
  });
  if (!operationHash) return undefined;
  return {
    operationHash,
    domainsCurrent: () =>
      domains(local.unattendedAuthorization.allowedDomains(context)) === domains(expectedDomains),
  };
}

/** A public read-only command's confirmation can become a bounded automatic read when the person
 * saves its domain grant on that very card. Account for exactly that consent without accepting
 * any other fingerprint changes or changing the prepared command sent to execution. */
export function routineConsentRecheck(
  local: LocalService,
  context: ToolRunContext,
  original: PreparedTool,
  isolated: boolean,
) {
  const { result } = original;
  const expected =
    context.routineSource === "routine"
      ? predictRoutineCommandConsent(local, context, original, isolated)
      : undefined;
  let remembered = false;
  return {
    remembered() {
      remembered = true;
    },
    unchanged(current: PreparedTool, approvedOriginal: PreparedTool, approved: string) {
      if (approvedUnchanged(current, approvedOriginal, approved)) return true;
      if (approvedOriginal !== original) return false;
      const next = current.result;
      if (!remembered || !expected) return false;
      if (
        !expected.domainsCurrent() ||
        routineBoundReadOperationHash(current) !== expected.operationHash
      )
        return false;
      // Only these two derived policy fields are different after the exact domain consent. The
      // dispatch keeps the fresh bounded network, and all other fingerprint checks remain intact.
      return approvedUnchanged(
        {
          ...current,
          result: { ...next, facts: result.facts, commandNetwork: result.commandNetwork },
        },
        original,
        approved,
      );
    },
  };
}
