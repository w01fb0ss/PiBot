import { randomUUID } from "node:crypto";
import { realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { connectorPreauthIssue, routineSelectionFor } from "@pibot/brain/kit";
import { containsPath, isPublicRoutineDomain, preauthInvalidReason } from "@pibot/policy";
import {
  type Approval,
  type Routine,
  type RoutineAutoApproveState,
  type RoutineFirstRunSummary,
  type RoutineNonRememberableReason,
  type RoutinePermissionsSummary,
  type RoutinePreauth,
  type RoutinePreauthInput,
  RoutinePreauthInputSchema,
  RpcError,
  RpcErrorCodes,
  type WorkspaceSnapshot,
} from "@pibot/protocol";
import { AppBlocklistRepo, BotsRepo, transaction } from "@pibot/storage";
import {
  RoutinePreauthRepo,
  RoutineSecretGrantsRepo,
  routinePreauthKey,
} from "../../store/index.ts";
import type { RoutineService } from "../service.ts";
import { paidImageMatchesBot } from "../validation/validation.ts";
import {
  buildAutoApproveConfirmation,
  describePreauthOperation,
  nonRememberableReasonText,
  ROUTINE_HARD_LIMITS,
} from "./summary.ts";

const PRIVILEGE_PROGRAMS = /^(sudo|su|doas|shutdown|reboot|halt|poweroff)$/i;

async function routineTargetContext(s: RoutineService, routine: Routine, signal: AbortSignal) {
  const local = s.deps.local;
  const selection = routineSelectionFor(local, {
    botId: routine.botId,
    workplace: routine.workplace,
    triggers: routine.triggers,
  });
  let boundary: WorkspaceSnapshot | undefined;
  try {
    boundary = (await local.workplaces.context(routine.botId, signal, selection)).boundary;
  } catch {
    signal.throwIfAborted();
  }
  const location = boundary?.location;
  const platform = location?.platform ?? local.deps.platform;
  let isolation: Approval["isolation"];
  try {
    isolation = await local.targetFor(location).isolationStatus(signal);
  } catch {
    signal.throwIfAborted();
    isolation = { available: false, reason: "isolation_unknown" };
  }
  return { boundary, platform, isolation };
}

export async function getAutoApprove(
  s: RoutineService,
  id: string,
  signal: AbortSignal,
): Promise<RoutineAutoApproveState> {
  const routine = s.require(id);
  const { platform, isolation } = await routineTargetContext(s, routine, signal);
  const { requiresWindowsWarning, confirmation } = buildAutoApproveConfirmation(
    platform,
    isolation,
  );
  return {
    routineId: routine.id,
    enabled: routine.autoApprove === true,
    enabledAt: routine.autoApproveAt ?? null,
    windowsAcknowledged: routine.autoApproveWindowsAck === true,
    platform,
    isolation,
    requiresWindowsWarning,
    confirmation,
  };
}

export async function setAutoApprove(
  s: RoutineService,
  input: {
    id: string;
    enabled: boolean;
    confirmed?: boolean;
    windowsWarningAcknowledged?: boolean;
  },
  signal: AbortSignal,
): Promise<RoutineAutoApproveState> {
  return s.withMutation(input.id, async () => {
    const routine = s.require(input.id);
    const { platform, isolation } = await routineTargetContext(s, routine, signal);
    const { requiresWindowsWarning } = buildAutoApproveConfirmation(platform, isolation);
    if (input.enabled) {
      if (input.confirmed !== true)
        throw new RpcError(
          RpcErrorCodes.invalidParams,
          "routine_auto_approve_confirmation_required",
        );
      if (requiresWindowsWarning && input.windowsWarningAcknowledged !== true)
        throw new RpcError(
          RpcErrorCodes.invalidParams,
          "routine_auto_approve_windows_warning_required",
        );
    }
    const now = new Date().toISOString();
    const windowsAck =
      input.enabled && requiresWindowsWarning && input.windowsWarningAcknowledged === true;
    transaction(s.deps.db, () => {
      const updated = s.repo.setAutoApprove(routine.id, input.enabled, windowsAck, now);
      s.audit("routine.auto_approve.changed", updated, {
        actor: "user",
        autoApprove: input.enabled,
        reasonCode: input.enabled
          ? windowsAck
            ? "routine_auto_approve_on_windows"
            : "routine_auto_approve_on"
          : "routine_auto_approve_off",
      });
    });
    s.changed(routine.id);
    return getAutoApprove(s, routine.id, signal);
  });
}

export async function getPermissionsSummary(
  s: RoutineService,
  id: string,
  signal: AbortSignal,
): Promise<RoutinePermissionsSummary> {
  const routine = s.require(id);
  const [annotated, autoApprove] = await Promise.all([
    s.authorization.annotate(routine, signal),
    getAutoApprove(s, id, signal),
  ]);
  return {
    routineId: routine.id,
    autoApprove,
    preauth: annotated.preauth,
    nonRememberable: [...ROUTINE_HARD_LIMITS],
    secretGrants: new RoutineSecretGrantsRepo(s.deps.db).active(routine.id),
  };
}

function expandPreauthOperations(operation: RoutinePreauthInput): RoutinePreauthInput[] {
  // Store per-app computer pre-authorizations individually so each app can be revoked per entry.
  if (operation.category === "computer" && operation.scope.kind === "apps") {
    return [...new Set(operation.scope.apps)].map((appId) => ({
      category: "computer" as const,
      scope: { kind: "apps" as const, apps: [appId] },
    }));
  }
  return [operation];
}

async function checkPreauthCandidate(
  s: RoutineService,
  routine: Routine,
  operation: RoutinePreauthInput,
  boundary: WorkspaceSnapshot | undefined,
  platform: "darwin" | "win32" | "linux",
  isolated: boolean,
): Promise<RoutineNonRememberableReason | undefined> {
  const local = s.deps.local;
  const settings = local.permissions.effective(routine.botId);
  if (settings.levels[operation.category] === "never") return "policy_denied";
  if (
    operation.scope.kind === "programs" &&
    operation.scope.programs.some((program) => PRIVILEGE_PROGRAMS.test(program))
  )
    return "privilege_escalation";
  if (operation.scope.kind === "apps") {
    if (new AppBlocklistRepo(s.deps.db).blockedAmong(operation.scope.apps).size)
      return "policy_denied";
    return undefined;
  }
  if (operation.scope.kind === "domain" || operation.scope.kind === "submit") {
    if (!isPublicRoutineDomain(operation.scope.domain)) return "policy_denied";
    return undefined;
  }
  if (operation.scope.kind === "login") {
    return local.credentials.hasSite(routine.botId, operation.scope.site)
      ? undefined
      : "policy_denied";
  }
  if (operation.scope.kind === "connector" || operation.scope.kind === "send_target") {
    return connectorPreauthIssue(local, routine.botId, operation) ? "policy_denied" : undefined;
  }
  if (operation.scope.kind === "paid_image") {
    const bot = new BotsRepo(s.deps.db).get(routine.botId);
    return paidImageMatchesBot(bot, operation.scope) ? undefined : "policy_denied";
  }
  if (
    operation.scope.kind === "secret" ||
    operation.scope.kind === "connector_tool" ||
    operation.scope.kind === "web_read" ||
    operation.scope.kind === "private_origin"
  )
    return "unsupported_scope";
  if (boundary?.conflict !== "none") return "workspace_unavailable";
  const root = operation.scope.kind === "folder" ? operation.scope.path : operation.scope.root;
  try {
    const canonical = await realpath(root);
    if (canonical !== resolve(root)) return "workspace_unavailable";
    if (operation.category === "write_file" || operation.category === "run_command") {
      if (
        !boundary.writeRoots.some((r) => containsPath(r, canonical, platform)) ||
        boundary.denyWriteRoots.some((r) => containsPath(r, canonical, platform))
      )
        return "workspace_unavailable";
    }
  } catch {
    return "workspace_unavailable";
  }
  const synthetic: RoutinePreauth = {
    id: randomUUID(),
    routineId: routine.id,
    operation,
    createdAt: new Date().toISOString(),
    revokedAt: null,
    workspaceSnapshot: boundary,
  };
  const invalid = preauthInvalidReason(synthetic, settings, boundary, platform, isolated);
  if (invalid === "isolation") return "isolation_unavailable";
  if (invalid === "workspace") return "workspace_unavailable";
  if (invalid === "permission") return "policy_denied";
  return undefined;
}

export async function addRoutinePreauth(
  s: RoutineService,
  routineId: string,
  rawOperation: RoutinePreauthInput,
  signal: AbortSignal,
): Promise<RoutinePreauth[]> {
  const operation = RoutinePreauthInputSchema.parse(rawOperation);
  return s.withMutation(routineId, async () => {
    const routine = s.require(routineId);
    const { boundary, platform, isolation } = await routineTargetContext(s, routine, signal);
    const expanded = expandPreauthOperations(operation);
    for (const item of expanded) {
      const reason = await checkPreauthCandidate(
        s,
        routine,
        item,
        boundary,
        platform,
        isolation.available,
      );
      if (reason) throw new RpcError(RpcErrorCodes.invalidParams, `routine_preauth_${reason}`);
    }
    const repo = new RoutinePreauthRepo(s.deps.db);
    const added = transaction(s.deps.db, () => {
      const records: RoutinePreauth[] = [];
      for (const item of expanded) {
        const snapshot =
          item.scope.kind === "apps" ||
          item.scope.kind === "domain" ||
          item.scope.kind === "submit" ||
          item.scope.kind === "login" ||
          item.scope.kind === "connector" ||
          item.scope.kind === "send_target" ||
          item.scope.kind === "paid_image"
            ? null
            : (boundary ?? null);
        const record = repo.add(routine.id, item, snapshot);
        s.audit("routine.preauth.allowed", routine, {
          preauthId: record.id,
          actor: "user",
          reasonCode: "explicit_consent",
        });
        records.push(record);
      }
      return records;
    });
    s.changed(routine.id);
    return s.authorization.annotations(added, routine.botId, signal);
  });
}

export async function rerunBlockedStep(
  s: RoutineService,
  input: { routineRunId: string; stepId: string; preauthorize?: boolean },
  signal: AbortSignal,
): Promise<{ runId: string; preauthorized: boolean }> {
  const origin = s.runs.get(input.routineRunId);
  if (!origin?.routineId || origin.reason === "trial")
    throw new RpcError(RpcErrorCodes.invalidParams, "routine_blocked_step_unavailable");
  const routine = s.require(origin.routineId);
  const step = (origin.blockedSteps ?? []).find((item) => item.id === input.stepId);
  if (step?.status !== "blocked")
    throw new RpcError(RpcErrorCodes.invalidParams, "routine_blocked_step_unavailable");
  if (!(await s.authorizationReady(routine)))
    throw new RpcError(
      RpcErrorCodes.routineReauthorizationRequired,
      "routine_preauth_reauthorization_required",
    );
  if (s.runs.hasActive(routine.id)) throw new RpcError(-32011, "busy");
  const preauthorize = input.preauthorize === true;
  if (preauthorize) {
    if (!step.canPreauthorize || !step.preauthorizeScope)
      throw new RpcError(RpcErrorCodes.invalidParams, "Routine cannot be preauthorized");
    const { boundary, platform, isolation } = await routineTargetContext(s, routine, signal);
    const expanded = expandPreauthOperations(step.preauthorizeScope);
    for (const item of expanded) {
      const reason = await checkPreauthCandidate(
        s,
        routine,
        item,
        boundary,
        platform,
        isolation.available,
      );
      if (reason) throw new RpcError(RpcErrorCodes.invalidParams, `routine_preauth_${reason}`);
    }
    const repo = new RoutinePreauthRepo(s.deps.db);
    transaction(s.deps.db, () => {
      for (const item of expanded) {
        const snapshot =
          item.scope.kind === "apps" ||
          item.scope.kind === "domain" ||
          item.scope.kind === "submit" ||
          item.scope.kind === "login" ||
          item.scope.kind === "connector" ||
          item.scope.kind === "send_target" ||
          item.scope.kind === "paid_image"
            ? null
            : (boundary ?? null);
        const record = repo.add(routine.id, item, snapshot);
        s.audit("routine.preauth.allowed", routine, {
          preauthId: record.id,
          routineRunId: origin.id,
          approvalId: step.approvalId,
          blockedStepId: step.id,
          actor: "user",
          reasonCode: "blocked_step_rerun_preauth",
        });
      }
    });
  }
  const next = transaction(s.deps.db, () => {
    const enqueued = s.runs.enqueue(
      {
        routineId: routine.id,
        botId: routine.botId,
        triggerId: null,
        reason: "manual",
        scheduledFor: origin.scheduledFor,
        dedupeKey: `rerun:${step.id}:${randomUUID()}`,
        rerunOf: origin.id,
        rerunStepId: step.id,
      },
      s.timing.queueWaitMs,
    );
    s.runs.updateBlockedStep(origin.id, step.id, {
      status: "rerunning",
      rerunRoutineRunId: enqueued.id,
      resolvedAt: null,
    });
    s.audit("routine.step.rerun", routine, {
      routineRunId: origin.id,
      target: enqueued.id,
      approvalId: step.approvalId,
      blockedStepId: step.id,
      actor: "user",
      remember: preauthorize,
      reasonCode: preauthorize ? "blocked_step_rerun_preauth" : "blocked_step_rerun_once",
    });
    return enqueued;
  });
  // Register single-use allowance bound to the exact blocked step's operation hash.
  s.authorization.registerRerunAllowance(next.id, step.operationHash);
  s.changed(routine.id);
  await s.publish(next, s.repo.require(routine.id));
  return { runId: next.id, preauthorized: preauthorize };
}

export async function firstRunSummary(
  s: RoutineService,
  query: { routineRunId: string } | { routineId: string },
  signal: AbortSignal,
): Promise<RoutineFirstRunSummary | null> {
  const run =
    "routineRunId" in query ? s.runs.get(query.routineRunId) : s.runs.firstRun(query.routineId);
  if (!run?.routineId || !run.isFirstRun) return null;
  const routine = s.repo.get(run.routineId);
  if (!routine || routine.deletedAt) return null;
  const { boundary, platform, isolation } = await routineTargetContext(s, routine, signal);
  const heldKeys = new Set(routine.preauth.map((entry) => routinePreauthKey(entry.operation)));
  const eligible: RoutineFirstRunSummary["eligible"] = [];
  const nonRememberable: RoutineFirstRunSummary["nonRememberable"] = [];
  const seenNonRememberable = new Set<string>();
  const addNonRememberable = (
    category: RoutineFirstRunSummary["nonRememberable"][number]["category"],
    reason: RoutineNonRememberableReason,
    summary: { zh: string; en: string },
  ) => {
    const key = JSON.stringify([category, reason, summary.en]);
    if (seenNonRememberable.has(key) || nonRememberable.length >= 100) return;
    seenNonRememberable.add(key);
    nonRememberable.push({
      category,
      reason,
      summary,
      reasonText: nonRememberableReasonText(reason),
    });
  };
  for (const op of run.allowedOps) {
    const summary = describePreauthOperation(op, s.deps.redactor);
    const reason = await checkPreauthCandidate(
      s,
      routine,
      op,
      boundary,
      platform,
      isolation.available,
    );
    if (reason) {
      addNonRememberable(op.category, reason, summary);
    } else {
      eligible.push({
        operation: op,
        summary,
        alreadyAuthorized: heldKeys.has(routinePreauthKey(op)),
      });
    }
  }
  for (const blocked of run.nonRememberableOps ?? []) {
    addNonRememberable(blocked.category, blocked.reason, blocked.summary);
  }
  return {
    routineId: routine.id,
    routineRunId: run.id,
    runStatus: run.status,
    promotedAt: run.trialPromotedAt ?? null,
    eligible,
    nonRememberable,
  };
}

export async function promoteFirstRun(
  s: RoutineService,
  input: {
    routineRunId: string;
    operations?: RoutinePreauthInput[];
    dismiss?: boolean;
  },
  signal: AbortSignal,
): Promise<{
  routine: Routine;
  promoted: RoutinePreauth[];
  filteredOut: RoutineFirstRunSummary["nonRememberable"];
}> {
  const run = s.runs.get(input.routineRunId);
  if (
    !run?.routineId ||
    !run.isFirstRun ||
    ["scheduled", "running", "waiting"].includes(run.status)
  )
    throw new RpcError(RpcErrorCodes.invalidParams, "routine_first_run_unavailable");
  return s.withMutation(run.routineId, async () => {
    const routine = s.require(run.routineId as string);
    const freshRun = s.runs.require(run.id);
    if (freshRun.trialPromotedAt && !input.dismiss)
      throw new RpcError(RpcErrorCodes.invalidParams, "routine_first_run_already_promoted");
    const now = new Date().toISOString();
    if (input.dismiss) {
      transaction(s.deps.db, () => {
        s.runs.markTrialPromoted(freshRun.id, now);
        s.repo.markTrialCompleted(routine.id, now);
        s.audit("routine.first_run.promoted", routine, {
          routineRunId: freshRun.id,
          actor: "user",
          reasonCode: "first_run_dismissed",
          itemCount: 0,
        });
      });
      s.changed(routine.id);
      return {
        routine: await s.authorization.annotate(s.repo.require(routine.id), signal),
        promoted: [],
        filteredOut: [],
      };
    }
    const { boundary, platform, isolation } = await routineTargetContext(s, routine, signal);
    // Only operations actually observed during the first run may be promoted (never arbitrary input).
    const observedByKey = new Map(
      freshRun.allowedOps.map((op) => [routinePreauthKey(op), op] as const),
    );
    const requested = input.operations
      ? input.operations
          .map((op) => observedByKey.get(routinePreauthKey(op)))
          .filter((op): op is RoutinePreauthInput => op !== undefined)
      : freshRun.allowedOps;
    const validOps: RoutinePreauthInput[] = [];
    const filteredOut: RoutineFirstRunSummary["nonRememberable"] = [];
    const seenFiltered = new Set<string>();
    const addFiltered = (
      category: RoutineFirstRunSummary["nonRememberable"][number]["category"],
      reason: RoutineNonRememberableReason,
      summary: { zh: string; en: string },
    ) => {
      const key = JSON.stringify([category, reason, summary.en]);
      if (seenFiltered.has(key) || filteredOut.length >= 100) return;
      seenFiltered.add(key);
      filteredOut.push({
        category,
        reason,
        summary,
        reasonText: nonRememberableReasonText(reason),
      });
    };
    for (const op of requested) {
      const expanded = expandPreauthOperations(op);
      for (const item of expanded) {
        const reason = await checkPreauthCandidate(
          s,
          routine,
          item,
          boundary,
          platform,
          isolation.available,
        );
        if (reason)
          addFiltered(item.category, reason, describePreauthOperation(item, s.deps.redactor));
        else validOps.push(item);
      }
    }
    for (const blocked of freshRun.nonRememberableOps ?? []) {
      addFiltered(blocked.category, blocked.reason, blocked.summary);
    }
    const repo = new RoutinePreauthRepo(s.deps.db);
    const added = transaction(s.deps.db, () => {
      const records: RoutinePreauth[] = [];
      for (const item of validOps) {
        const snapshot =
          item.scope.kind === "apps" ||
          item.scope.kind === "domain" ||
          item.scope.kind === "submit" ||
          item.scope.kind === "login" ||
          item.scope.kind === "connector" ||
          item.scope.kind === "send_target" ||
          item.scope.kind === "paid_image"
            ? null
            : (boundary ?? null);
        const record = repo.add(routine.id, item, snapshot);
        s.audit("routine.preauth.allowed", routine, {
          preauthId: record.id,
          routineRunId: freshRun.id,
          actor: "user",
          reasonCode: "first_run_trial_promoted",
        });
        records.push(record);
      }
      s.runs.markTrialPromoted(freshRun.id, now);
      s.repo.markTrialCompleted(routine.id, now);
      s.audit("routine.first_run.promoted", routine, {
        routineRunId: freshRun.id,
        actor: "user",
        reasonCode: "first_run_trial_promoted",
        itemCount: records.length,
      });
      return records;
    });
    s.changed(routine.id);
    const [annotatedRoutine, annotatedPromoted] = await Promise.all([
      s.authorization.annotate(s.repo.require(routine.id), signal),
      s.authorization.annotations(added, routine.botId, signal),
    ]);
    return {
      routine: annotatedRoutine,
      promoted: annotatedPromoted,
      filteredOut,
    };
  });
}
