import type { LocalToolCall } from "@pibot/agent";
import type { PolicyResult } from "@pibot/policy";
import type { Approval, RoutineBlockedStep, RoutineNonRememberableOp } from "@pibot/protocol-base";
import { RpcError } from "@pibot/protocol-base";
import type { UnattendedAuthorization } from "../../core/capability.ts";
import type { PreparedTool, ToolRunContext } from "../../core/local-types.ts";
import type { LocalService } from "../../local-service.ts";
import { connectionAsksNow, preauthOperation, preauthOperations } from "./operation.ts";

/**
 * The kernel's side of unattended-run pre-authorization. The data and matching belong to the
 * capability that owns unattended runs; this facade asks it and fails closed without one: a
 * context that claims an unattended run but has no owner never matches, never resumes, and
 * cannot record consent.
 */
export class UnattendedAuthorizationPort implements UnattendedAuthorization {
  constructor(private readonly local: LocalService) {}
  private owner(context: ToolRunContext) {
    if (!context.routineRunId) return undefined;
    const owner = this.local.unattended;
    if (!owner) throw new RpcError(-32602, "Routine owner unavailable");
    return owner.authorization;
  }
  /** Pure policy: what a pre-authorization could cover, independent of any run. */
  operation(prepared: PreparedTool, isolated: boolean) {
    return preauthOperation(this.local, prepared, isolated);
  }
  /** Pure policy: primary + extra scopes, or why this operation cannot be remembered. */
  operations(prepared: PreparedTool, isolated: boolean) {
    return preauthOperations(this.local, prepared, isolated);
  }
  record(context: ToolRunContext) {
    return this.owner(context)?.record(context);
  }
  allowedDomains(context: ToolRunContext): string[] {
    if (!context.routineRunId || !this.local.unattended) return [];
    return this.local.unattended.authorization.allowedDomains?.(context) ?? [];
  }
  secretGrants(context: ToolRunContext): Array<{ name: string; revision: number }> {
    if (!context.routineRunId || !this.local.unattended) return [];
    return this.local.unattended.authorization.secretGrants?.(context) ?? [];
  }
  autoApprove(context: ToolRunContext): { enabled: boolean; windowsAcknowledged: boolean } {
    if (!context.routineRunId || !this.local.unattended)
      return { enabled: false, windowsAcknowledged: false };
    return (
      this.local.unattended.authorization.autoApprove?.(context) ?? {
        enabled: false,
        windowsAcknowledged: false,
      }
    );
  }
  auditAutoApprove(
    context: ToolRunContext,
    call: Pick<LocalToolCall, "id" | "tool" | "input">,
    result: PolicyResult,
  ) {
    if (!context.routineRunId || !this.local.unattended) return;
    this.local.unattended.authorization.auditAutoApprove?.(context, call, result);
  }
  rerunAllowance(context: ToolRunContext, prepared: PreparedTool): boolean | undefined {
    if (!context.routineRunId || !this.local.unattended) return undefined;
    return this.local.unattended.authorization.rerunAllowance?.(context, prepared);
  }
  recordBlockedStep(
    context: ToolRunContext,
    step: Omit<RoutineBlockedStep, "id" | "status" | "rerunRoutineRunId" | "resolvedAt">,
  ) {
    if (!context.routineRunId || !this.local.unattended) return;
    this.local.unattended.authorization.recordBlockedStep?.(context, step);
  }
  recordNonRememberable(context: ToolRunContext, op: RoutineNonRememberableOp) {
    if (!context.routineRunId || !this.local.unattended) return;
    this.local.unattended.authorization.recordNonRememberable?.(context, op);
  }
  rememberComputer(context: ToolRunContext, appIds: string[], approvalId: string) {
    const owner = this.owner(context);
    if (!owner?.rememberComputer) throw new RpcError(-32602, "Routine owner unavailable");
    owner.rememberComputer(context, appIds, approvalId);
  }
  allowedComputer(context: ToolRunContext, appIds: string[]) {
    if (!context.routineRunId || !this.local.unattended) return;
    this.local.unattended.authorization.allowedComputer?.(context, appIds);
  }
  match(context: ToolRunContext, prepared: PreparedTool, isolated: boolean) {
    // The same must-ask decision as `operation`, so a record saved before the mode changed
    // cannot answer for it either.
    if (!context.routineRunId || !this.local.unattended || connectionAsksNow(prepared))
      return undefined;
    return this.local.unattended.authorization.match(context, prepared, isolated);
  }
  remember(context: ToolRunContext, prepared: PreparedTool, approval: Approval, isolated: boolean) {
    const owner = this.owner(context);
    if (!owner) throw new RpcError(-32602, "Routine owner unavailable");
    owner.remember(context, prepared, approval, isolated);
  }
  rememberInRun(
    context: ToolRunContext,
    prepared: PreparedTool,
    approval: Approval,
    isolated: boolean,
  ) {
    const owner = this.owner(context);
    if (!owner) throw new RpcError(-32602, "Routine owner unavailable");
    owner.rememberInRun(context, prepared, approval, isolated);
  }
  allowed(context: ToolRunContext, prepared: PreparedTool, isolated: boolean) {
    if (!context.routineRunId || !this.local.unattended) return;
    this.local.unattended.authorization.allowed(context, prepared, isolated);
  }
  resumed(context: ToolRunContext, prepared: PreparedTool, isolated: boolean) {
    if (!context.routineRunId) return undefined;
    // Without the owner a parked decision cannot be verified, so it is never honoured.
    if (!this.local.unattended) return false;
    return this.local.unattended.authorization.resumed(context, prepared, isolated);
  }
  audit(
    context: ToolRunContext,
    kind: "routine.preauth.allowed",
    detail: {
      preauthId?: string;
      approvalId?: string;
      reasonCode?: string;
      policySteps?: string[];
    } = {},
  ) {
    if (!context.routineRunId || !this.local.unattended) return;
    this.local.unattended.authorization.audit(context, kind, detail);
  }
}
