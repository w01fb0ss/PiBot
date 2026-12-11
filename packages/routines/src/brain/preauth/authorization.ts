import type { LocalToolCall } from "@pibot/agent";
import type {
  LocalService,
  PreparedTool,
  ToolRunContext,
  UnattendedAuthorization,
} from "@pibot/brain/kit";
import {
  auditText,
  auditToolFields,
  connectorPreauthIssue,
  preauthOperation,
  preauthOperations,
  routineOperationHash,
  routineOperationMatches,
} from "@pibot/brain/kit";
import {
  containsPath,
  createPolicyTrace,
  isPublicRoutineDomain,
  matchesRoutinePreauth,
  type PolicyResult,
  pinnedScriptFile,
  preauthInvalidReason,
  ROUTINE_AUTO_APPROVE_REASON,
  recordPolicyStep,
  SECRET_ROUTINE_GRANT_MATCHED,
  scriptPinnedScope,
} from "@pibot/policy";
import type {
  Approval,
  Routine,
  RoutineBlockedStep,
  RoutineNonRememberableOp,
  RoutinePreauth,
  RoutineRun,
} from "@pibot/protocol";
import { RpcError } from "@pibot/protocol";
import { AppBlocklistRepo, ApprovalsRepo, BotsRepo } from "@pibot/storage";
import {
  RoutinePreauthRepo,
  RoutineRunsRepo,
  RoutineSecretGrantsRepo,
  RoutinesRepo,
  routinePreauthKey,
} from "../../store/index.ts";
import { annotateRoutinePreauth } from "./annotations.ts";
import { withoutTemporaryRoots } from "./temporary-roots.ts";

/** Routines own unattended runs, so they answer the kernel's pre-authorization questions. */
export class RoutineAuthorization implements UnattendedAuthorization {
  /** Single-use exact operation-hash allowances for "Allow and rerun this step". */
  private readonly rerunAllowances = new Map<
    string,
    { operationHash: string; consumed: boolean }
  >();
  constructor(readonly local: LocalService) {}
  registerRerunAllowance(routineRunId: string, operationHash: string) {
    this.rerunAllowances.set(routineRunId, { operationHash, consumed: false });
  }
  clearRerunAllowance(routineRunId: string) {
    this.rerunAllowances.delete(routineRunId);
  }
  private temporaryPaths(routineRunId: string) {
    return this.local.unattended?.temporaryPaths?.(routineRunId) ?? [];
  }
  /**
   * The enabled routine behind this call, for consent read while policy prepares it. Policy
   * preparation also runs for a parked run's card when the person answers it; that run holds no
   * live execution, so only the stored record must still belong to this call.
   */
  private consentRoutine(context: ToolRunContext) {
    if (!context.routineRunId) return undefined;
    const r = this.storedRecord(context);
    if (!r?.routineId || r.reason === "trial") return undefined;
    const routine = new RoutinesRepo(this.local.deps.db).get(r.routineId);
    if (
      !routine ||
      routine.authorizationError ||
      routine.deletedAt ||
      !routine.enabled ||
      routine.botId !== r.botId
    )
      return undefined;
    return { r, routine };
  }
  allowedDomains(context: ToolRunContext): string[] {
    const found = this.consentRoutine(context);
    if (!found) return [];
    const { r, routine } = found;
    const settings = this.local.permissions.effective(r.botId);
    if (settings.levels.web === "never") return [];
    const domains = new Set<string>();
    for (const entry of routine.preauth) {
      if (entry.revokedAt) continue;
      if (
        entry.operation.category === "web" &&
        (entry.operation.scope.kind === "domain" || entry.operation.scope.kind === "submit") &&
        isPublicRoutineDomain(entry.operation.scope.domain)
      ) {
        domains.add(entry.operation.scope.domain);
      }
    }
    return [...domains];
  }
  secretGrants(context: ToolRunContext): Array<{ name: string; revision: number }> {
    if (context.routineSource !== "routine") return [];
    const found = this.consentRoutine(context);
    if (!found) return [];
    return new RoutineSecretGrantsRepo(this.local.deps.db)
      .active(found.routine.id)
      .map(({ name, revision }) => ({ name, revision }));
  }
  autoApprove(context: ToolRunContext): { enabled: boolean; windowsAcknowledged: boolean } {
    if (!context.routineRunId) return { enabled: false, windowsAcknowledged: false };
    const r = this.record(context);
    if (!r?.routineId || r.reason === "trial")
      return { enabled: false, windowsAcknowledged: false };
    const routine = new RoutinesRepo(this.local.deps.db).get(r.routineId);
    if (
      !routine ||
      routine.authorizationError ||
      routine.deletedAt ||
      !routine.enabled ||
      routine.botId !== r.botId
    )
      return { enabled: false, windowsAcknowledged: false };
    return {
      enabled: routine.autoApprove === true,
      windowsAcknowledged: routine.autoApproveWindowsAck === true,
    };
  }
  auditAutoApprove(
    context: ToolRunContext,
    call: Pick<LocalToolCall, "id" | "tool" | "input">,
    result: PolicyResult,
  ) {
    const r = this.record(context);
    if (!r) return;
    const { redactor } = this.local.deps;
    this.local.approvals.audit.append({
      botId: r.botId,
      runId: r.runId,
      kind: "routine.auto_approve.allowed",
      summary: "Allowed by routine auto-approve / 因例行任务自动批准放行",
      detail: {
        ...auditToolFields(call, redactor, result, this.local.deps.capabilityTools),
        botName: auditText(new BotsRepo(this.local.deps.db).get(r.botId)?.name ?? "Bot", redactor),
        ...(r.routineId ? { routineId: r.routineId } : {}),
        routineRunId: r.id,
        toolCallId: call.id,
        decision: "allow",
        remember: false,
        autoApprove: true,
        actor: "automatic",
        source: "routine",
        reasonCode: ROUTINE_AUTO_APPROVE_REASON,
        risk: result.risk,
        policySteps: result.explanation.map((step) => step.code),
      },
    });
  }
  rerunAllowance(context: ToolRunContext, prepared: PreparedTool): boolean | undefined {
    if (!context.routineRunId || prepared.result.decision === "deny") return undefined;
    const entry = this.rerunAllowances.get(context.routineRunId);
    if (!entry || entry.consumed) return undefined;
    if (routineOperationHash(prepared) !== entry.operationHash) return undefined;
    entry.consumed = true;
    const r = this.record(context);
    if (r) {
      this.local.approvals.audit.append({
        botId: r.botId,
        runId: r.runId,
        kind: "routine.step.rerun",
        summary: "Blocked step rerun allowed / 已允许补跑被拦步骤",
        detail: {
          ...(r.routineId ? { routineId: r.routineId } : {}),
          routineRunId: r.id,
          ...(r.rerunStepId ? { blockedStepId: r.rerunStepId } : {}),
          decision: "allow",
          actor: "user",
          source: "routine",
          reasonCode: "routine_blocked_step_rerun",
          policySteps: prepared.result.explanation.map((step) => step.code),
        },
      });
    }
    return true;
  }
  recordBlockedStep(
    context: ToolRunContext,
    step: Omit<RoutineBlockedStep, "id" | "status" | "rerunRoutineRunId" | "resolvedAt">,
  ) {
    if (!context.routineRunId) return;
    const r = new RoutineRunsRepo(this.local.deps.db).get(context.routineRunId);
    if (!r) return;
    const saved = new RoutineRunsRepo(this.local.deps.db).recordBlockedStep(r.id, step);
    if (!saved) return;
    this.local.approvals.audit.append({
      botId: r.botId,
      runId: r.runId,
      kind: "routine.step.blocked",
      summary:
        "Routine step skipped after unanswered approval / 审批未响应，已跳过该步骤并继续其余工作",
      detail: {
        ...(r.routineId ? { routineId: r.routineId } : {}),
        routineRunId: r.id,
        blockedStepId: saved.id,
        approvalId: saved.approvalId,
        toolCallId: saved.toolCallId,
        category: saved.category,
        actor: "automatic",
        source: r.reason === "trial" ? "trial" : "routine",
        reasonCode: "approval_expired",
      },
    });
    this.local.deps.peer.emit("routines.changed", r.routineId ? { id: r.routineId } : {});
  }
  recordNonRememberable(context: ToolRunContext, op: RoutineNonRememberableOp) {
    if (!context.routineRunId) return;
    new RoutineRunsRepo(this.local.deps.db).recordNonRememberable(context.routineRunId, op);
  }
  rememberComputer(context: ToolRunContext, appIds: string[], approvalId: string) {
    const r = this.record(context);
    if (!r?.routineId || r.reason === "trial" || !appIds.length)
      throw new RpcError(-32602, "Routine consent unavailable");
    const settings = this.local.permissions.effective(r.botId);
    if (settings.levels.computer === "never")
      throw new RpcError(-32602, "Preauthorization exceeds permission ceiling");
    if (new AppBlocklistRepo(this.local.deps.db).blockedAmong(appIds).size)
      throw new RpcError(-32602, "Preauthorization includes a blocked app");
    const repo = new RoutinePreauthRepo(this.local.deps.db);
    // Store one pre-authorization entry per app so every app can be revoked individually on the routine.
    const unique = [...new Set(appIds)];
    for (const appId of unique) {
      const added = repo.add(
        r.routineId,
        { category: "computer", scope: { kind: "apps", apps: [appId] } },
        null,
      );
      this.consentAudit(r, "routine.preauth.allowed", added.id, approvalId);
    }
  }
  allowedComputer(context: ToolRunContext, appIds: string[]) {
    const r = this.record(context);
    if (!r || (r.reason !== "trial" && !r.isFirstRun) || !r.ownerToken || !appIds.length) return;
    const runs = new RoutineRunsRepo(this.local.deps.db);
    for (const appId of [...new Set(appIds)]) {
      const latest = runs.require(r.id);
      if (latest.allowedOps.length >= 200) break;
      runs.recordAllowed(r.id, r.ownerToken, {
        category: "computer",
        scope: { kind: "apps", apps: [appId] },
      });
    }
  }
  /** The run's stored record when it still belongs to this call; no live execution required. */
  private storedRecord(context: ToolRunContext) {
    if (!context.routineRunId) return undefined;
    const r = new RoutineRunsRepo(this.local.deps.db).get(context.routineRunId);
    if (
      !r ||
      r.runId !== context.runId ||
      r.botId !== context.botId ||
      r.conversationId !== context.conversationId ||
      !["running", "waiting"].includes(r.status)
    )
      return undefined;
    return r;
  }
  record(context: ToolRunContext) {
    if (!context.routineRunId) return undefined;
    const r = new RoutineRunsRepo(this.local.deps.db).require(context.routineRunId);
    const identity = this.local.unattended?.identity(r.id);
    if (
      !identity ||
      identity.runId !== context.runId ||
      r.runId !== context.runId ||
      r.botId !== context.botId ||
      r.conversationId !== context.conversationId ||
      !["running", "waiting"].includes(r.status)
    )
      throw new RpcError(-32602, "Routine execution identity changed");
    return r;
  }
  operation(prepared: PreparedTool, isolated: boolean) {
    return preauthOperation(this.local, prepared, isolated);
  }
  match(context: ToolRunContext, prepared: PreparedTool, isolated: boolean) {
    const r = this.record(context),
      op = this.operation(prepared, isolated);
    // Trial consent is learned from the real gate; its editable draft is never authority.
    if (!r?.routineId || r.reason === "trial" || !op || !prepared.boundary) return undefined;
    // A website or folder consent never answers for a token: only this routine's own grant for
    // the same token value does, and policy records that match on the call.
    if (
      prepared.result.secretUses?.length &&
      !prepared.result.explanation.some((step) => step.code === SECRET_ROUTINE_GRANT_MATCHED)
    ) {
      if (prepared.result.decision === "ask")
        recordPolicyStep(prepared.result, "grant", "routine_preauth_not_matched", "info");
      return undefined;
    }
    const routine = new RoutinesRepo(this.local.deps.db).get(r.routineId);
    if (
      !routine ||
      routine.authorizationError ||
      routine.deletedAt ||
      !routine.enabled ||
      routine.botId !== r.botId
    )
      return undefined;
    const boundary = withoutTemporaryRoots(prepared.boundary, this.temporaryPaths(r.id));
    const platform = boundary.location?.platform ?? this.local.deps.platform;
    const wanted =
      op.scope.kind === "workplace"
        ? { ...op, scope: { ...op.scope, root: prepared.result.path?.path ?? op.scope.root } }
        : op.scope.kind === "programs"
          ? { ...op, scope: { ...op.scope, root: prepared.cwd } }
          : op;
    const matched = routine.preauth.find((p) => {
      // Only retain one candidate's small trace; a long preauth list must not inflate cards.
      const trace = createPolicyTrace(prepared.result.explanation);
      const matches =
        !connectorPreauthIssue(this.local, context.botId, p.operation) &&
        !preauthInvalidReason(
          p,
          prepared.settings,
          boundary,
          platform,
          isolated,
          trace,
          prepared.result.explanation.findLast((step) => step.axis === "level")?.source,
        ) &&
        matchesRoutinePreauth(p.operation, wanted, platform, trace) &&
        (p.operation.scope.kind !== "programs" ||
          [
            ...(prepared.result.analysis?.reads ?? []),
            ...(prepared.result.analysis?.writes ?? []),
          ].every(
            (path) =>
              p.operation.scope.kind === "programs" &&
              containsPath(p.operation.scope.root, path, platform),
          ));
      // Only a pending ask is decided by preauthorization; an allow/deny keeps its own chain.
      if (matches && prepared.result.decision === "ask") prepared.result.explanation = trace.steps;
      return matches;
    });
    if (!matched && prepared.result.decision === "ask")
      recordPolicyStep(prepared.result, "grant", "routine_preauth_not_matched", "info");
    return matched;
  }
  remember(context: ToolRunContext, prepared: PreparedTool, approval: Approval, isolated: boolean) {
    const r = this.record(context);
    if (!r) throw new RpcError(-32602, "Routine owner unavailable");
    this.consent(r, prepared, approval, isolated);
  }
  /**
   * "always allow" on a card asked in the middle of a tool step (a Bot browser
   * site or form submission, a download, the file behind open_file). Those cards never park the
   * run, so there is no wait checkpoint; the run must still be this routine's live execution.
   */
  rememberInRun(
    context: ToolRunContext,
    prepared: PreparedTool,
    approval: Approval,
    isolated: boolean,
  ) {
    const r = this.record(context);
    if (!r) throw new RpcError(-32602, "Routine owner unavailable");
    this.consent(r, prepared, approval, isolated, true);
  }
  consent(
    r: RoutineRun,
    prepared: PreparedTool,
    approval: Approval,
    isolated: boolean,
    inRun = false,
  ) {
    const current = new RoutineRunsRepo(this.local.deps.db).require(r.id);
    const ops = preauthOperations(this.local, prepared, isolated).all;
    const op = ops[0];
    // A card that asked only for its tokens keeps those and nothing else (the card offered the
    // choice only when no other question would follow once the tokens are this routine's).
    const tokensOnly =
      !op && !!prepared.result.secretUses?.length && prepared.result.risk !== "danger";
    if (
      !r?.routineId ||
      r.reason === "trial" ||
      (!op && !tokensOnly) ||
      !approval.canPreauthorize ||
      approval.status !== "pending" ||
      new ApprovalsRepo(this.local.deps.db).get(approval.id)?.status !== "pending" ||
      approval.routineRunId !== r.id ||
      approval.botId !== r.botId ||
      approval.runId !== r.runId ||
      current.ownerToken !== r.ownerToken ||
      (inRun
        ? !["running", "waiting"].includes(current.status)
        : current.status !== "waiting" ||
          current.waitCheckpoint?.approvalId !== approval.id ||
          JSON.stringify(current.waitCheckpoint) !== JSON.stringify(r.waitCheckpoint))
    )
      throw new RpcError(-32602, "Routine consent unavailable");
    if (tokensOnly) {
      this.rememberSecrets(r, prepared, approval);
      return;
    }
    if (!prepared.boundary) throw new RpcError(-32602, "Routine consent unavailable");
    const repo = new RoutinePreauthRepo(this.local.deps.db);
    const boundary = withoutTemporaryRoots(prepared.boundary, this.temporaryPaths(r.id));
    const platform = boundary.location?.platform ?? this.local.deps.platform;
    for (const entryOp of ops) {
      // An explicit user approval can replace an invalid scope; ordinary form edits cannot.
      const records = repo.list({ routineId: r.routineId }, { limit: 200 });
      const existing = records.find(
        (p) => routinePreauthKey(p.operation) === routinePreauthKey(entryOp),
      );
      if (
        existing &&
        preauthInvalidReason(existing, prepared.settings, boundary, platform, isolated)
      ) {
        repo.revoke(existing.id);
        this.consentAudit(r, "routine.preauth.revoked", existing.id, approval.id);
      }
      // Consent for an earlier text of the same script file in the same folder can never
      // match again (its digest is gone); the person's new consent replaces it.
      for (const old of records)
        if (old.id !== existing?.id && supersededScript(old.operation, entryOp, platform)) {
          repo.revoke(old.id);
          this.consentAudit(r, "routine.preauth.revoked", old.id, approval.id);
        }
      const added = repo.add(r.routineId, entryOp, boundary);
      this.consentAudit(r, "routine.preauth.allowed", added.id, approval.id);
    }
    this.rememberSecrets(r, prepared, approval);
  }
  /**
   * The tokens the card named, by value revision, so this routine may use them again without
   * asking until a value changes. Runs inside the caller's consent transaction.
   */
  private rememberSecrets(r: RoutineRun, prepared: PreparedTool, approval: Approval) {
    const uses = prepared.result.secretUses ?? [];
    const shown = approval.secretUses ?? [];
    if (!uses.length && !shown.length) return;
    const key = (list: readonly { name: string; revision: number }[]) =>
      JSON.stringify(list.map(({ name, revision }) => [name, revision]).sort());
    // The person consented to the tokens on the card; anything else is not that consent.
    if (!r.routineId || r.reason === "trial" || key(uses) !== key(shown))
      throw new RpcError(-32602, "Routine consent unavailable");
    // Still assigned to this Bot and still the value the card was about.
    this.local.userSecrets.assertUses(uses, r.botId);
    const grants = new RoutineSecretGrantsRepo(this.local.deps.db);
    for (const use of uses) {
      const { grant, created, replaced } = grants.save(r.routineId, use);
      if (replaced) this.secretGrantAudit(r, "routine.preauth.revoked", replaced, approval.id);
      if (created) this.secretGrantAudit(r, "routine.preauth.allowed", grant, approval.id);
    }
  }
  private secretGrantAudit(
    r: RoutineRun,
    kind: "routine.preauth.allowed" | "routine.preauth.revoked",
    grant: { id: string; name: string; revision: number },
    approvalId: string,
  ) {
    this.local.approvals.audit.append({
      botId: r.botId,
      runId: r.runId,
      kind,
      summary: "Routine access token consent / 例行任务访问令牌同意",
      detail: {
        ...(r.routineId ? { routineId: r.routineId } : {}),
        routineRunId: r.id,
        grantId: grant.id,
        category: "run_command",
        // The token's name and value revision only; the value never reaches the audit log.
        secretNames: [grant.name],
        revision: grant.revision,
        approvalId,
        source: "routine",
        actor: "user",
        reasonCode: "explicit_consent",
      },
    });
  }
  private consentAudit(
    r: RoutineRun,
    kind: "routine.preauth.allowed" | "routine.preauth.revoked",
    preauthId: string,
    approvalId: string,
  ) {
    this.local.approvals.audit.append({
      botId: r.botId,
      runId: r.runId,
      kind,
      summary: "Routine consent / 例行任务同意",
      detail: {
        ...(r.routineId ? { routineId: r.routineId } : {}),
        routineRunId: r.id,
        preauthId,
        approvalId,
        source: "routine",
        actor: "user",
        reasonCode: "explicit_consent",
      },
    });
  }
  allowed(context: ToolRunContext, prepared: PreparedTool, isolated: boolean) {
    const r = this.record(context);
    if (!r || (r.reason !== "trial" && !r.isFirstRun) || !r.ownerToken) return;
    const ops = preauthOperations(this.local, prepared, isolated).all;
    if (!ops.length) return;
    const runs = new RoutineRunsRepo(this.local.deps.db);
    for (const op of ops) {
      const latest = runs.require(r.id);
      if (latest.allowedOps.length >= 200) break;
      runs.recordAllowed(r.id, r.ownerToken, op);
    }
  }
  resumed(context: ToolRunContext, prepared: PreparedTool, isolated: boolean) {
    if (!context.routineRunId) return undefined;
    const held = new RoutineRunsRepo(this.local.deps.db).require(context.routineRunId);
    if (
      held?.decisionConsumedAt &&
      held.waitCheckpoint &&
      routineOperationMatches(prepared, held.waitCheckpoint.operationHash)
    ) {
      const status = new ApprovalsRepo(this.local.deps.db).get(
        held.waitCheckpoint.approvalId,
      )?.status;
      if (status === "denied" || status === "expired") return false;
    }
    const decision = context.routineResume;
    // Fresh tool IDs are allowed; changed targets, risk, recipients or scope are not the old consent.
    if (!decision || !routineOperationMatches(prepared, decision.operationHash)) return undefined;
    if (decision.status !== "allowed") return false;
    if (decision.consumed) return undefined;
    decision.consumed = true;
    const r = this.record(context),
      c = r?.waitCheckpoint;
    if (
      !c ||
      c.operationHash !== decision.operationHash ||
      !r?.decisionConsumedAt ||
      !c.drain ||
      r.attempt <= c.attempt ||
      JSON.stringify(c.workspaceSnapshot) !== JSON.stringify(prepared.boundary) ||
      JSON.stringify(c.permissionSnapshot.effective) !== JSON.stringify(prepared.settings)
    )
      return false;
    if (
      JSON.stringify(c.permissionSnapshot.botOverrides) !==
        JSON.stringify(this.local.permissions.overrides(context.botId)) ||
      c.permissionSnapshot.isolationAvailable !== isolated
    )
      return false;
    return true;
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
    const r = this.record(context);
    if (!r) return;
    this.local.approvals.audit.append({
      botId: r.botId,
      runId: r.runId,
      kind,
      summary: "Allowed by routine preauthorization / 因例行任务预授权放行",
      detail: {
        ...detail,
        routineRunId: r.id,
        ...(r.routineId ? { routineId: r.routineId } : {}),
        source: r.reason === "trial" ? "trial" : "routine",
        actor: "system",
      },
    });
  }
  async annotate(routine: Routine, signal?: AbortSignal): Promise<Routine> {
    const value = await this.annotations(routine.preauth, routine.botId, signal);
    return this.annotated(routine, value);
  }
  private annotated(routine: Routine, preauth: RoutinePreauth[]): Routine {
    return {
      ...routine,
      preauth,
      ...(preauth.some((record) => record.invalidReason === "validation")
        ? { authorizationError: "routine_preauth_reauthorization_required" as const }
        : {}),
    };
  }
  annotations(records: RoutinePreauth[], botId?: string, signal?: AbortSignal) {
    return annotateRoutinePreauth(this.local, records, botId, undefined, signal);
  }
  async annotatePage(routines: Routine[], signal?: AbortSignal): Promise<Routine[]> {
    // Each routine owns its budget and Bot cache; never share permission context across RPCs.
    const bots = new Map(routines.map((routine) => [routine.id, routine.botId]));
    const records = await annotateRoutinePreauth(
      this.local,
      routines.flatMap((routine) => routine.preauth),
      undefined,
      bots,
      signal,
    );
    let offset = 0;
    return routines.map((routine) => {
      const preauth = records.slice(offset, offset + routine.preauth.length);
      offset += routine.preauth.length;
      return this.annotated(routine, preauth);
    });
  }
}

function supersededScript(
  old: RoutinePreauth["operation"],
  next: RoutinePreauth["operation"],
  platform: Parameters<typeof containsPath>[2],
) {
  if (old.scope.kind !== "programs" || next.scope.kind !== "programs") return false;
  const file = pinnedScriptFile(next.scope.programs);
  return (
    old.category === next.category &&
    !!file &&
    scriptPinnedScope(old.scope.programs) &&
    scriptPinnedScope(next.scope.programs) &&
    pinnedScriptFile(old.scope.programs) === file &&
    (old.scope.target ?? "local") === (next.scope.target ?? "local") &&
    containsPath(old.scope.root, next.scope.root, platform) &&
    containsPath(next.scope.root, old.scope.root, platform) &&
    routinePreauthKey(old) !== routinePreauthKey(next)
  );
}
