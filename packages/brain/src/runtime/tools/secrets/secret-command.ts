import type { PolicyResult, SecretUsePolicyInput } from "@pibot/policy";
import { secretUsePolicy } from "@pibot/policy";
import type { ToolRunContext } from "../../../core/local-types.ts";
import type { LocalService } from "../../../local-service.ts";
import type { SecretUse } from "../../credentials/port.ts";

/** Command consent and secret consent share a card; remember never persists command authority. */
export function secretCommandPolicy(
  local: LocalService,
  context: ToolRunContext,
  result: PolicyResult,
  uses: SecretUse[],
  yolo: boolean,
  source: SecretUsePolicyInput["source"],
): PolicyResult {
  if (!uses.length || result.decision === "deny") return result;
  // Assignment is enforced for both sources: a secret given only to other Bots refuses the call.
  local.userSecrets.assertUses(uses, context.botId);
  const grants = source === "command" ? local.grants(context.botId, context) : [];
  const granted = uses.every((use) =>
    grants.some(
      (grant) =>
        grant.botId === context.botId &&
        grant.category === "run_command" &&
        grant.scope.kind === "secret" &&
        grant.scope.name === use.name &&
        !grant.revokedAt,
    ),
  );
  // Only a scheduled run of a real routine: a trial's consent is never authority, and the
  // routine's grants never reach its chats or another routine.
  const routineGrants =
    source === "command" && context.routineRunId && context.routineSource === "routine"
      ? local.unattendedAuthorization.secretGrants(context)
      : [];
  const routineGranted =
    routineGrants.length > 0 &&
    uses.every((use) =>
      routineGrants.some((grant) => grant.name === use.name && grant.revision === use.revision),
    );
  return secretUsePolicy(result, {
    source,
    uses,
    granted,
    routineGranted,
    yolo,
    rememberable: !context.routineRunId && result.risk !== "danger",
  });
}
