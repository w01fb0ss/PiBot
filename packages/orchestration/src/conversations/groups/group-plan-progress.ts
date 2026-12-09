import { lstat } from "node:fs/promises";
import { isAbsolute, relative, sep } from "node:path";
import {
  type GroupPlanProgress,
  GroupPlanProgressSchema,
  GroupRelativePathSchema,
  type KernelMethodParams,
  type KernelMethodResults,
  RpcError,
} from "@pibot/protocol-base";
import {
  type GroupWorkflowRunRecord,
  type GroupWorkflowStepRecord,
  MessagesRepo,
} from "@pibot/storage";
import { planCollaborationFacts } from "./group-plan-collaboration-facts.ts";
import { stepTaskId, workspaceSteps } from "./group-plan-step-workspaces.ts";
import type { GroupService } from "./group-service.ts";
import { stepQueued, stepWaitingForBackground } from "./group-workflow-execution.ts";
import { resolvePlanHold } from "./group-workflow-hold.ts";
import { GroupWorkflowPause } from "./group-workflow-pause.ts";
import { progressOf } from "./group-workflow-progress.ts";
import { workflowOf } from "./group-workflow-snapshot.ts";
import { verdictResolution } from "./group-workflow-verdicts.ts";

const unavailable = () => new RpcError(-32602, "group_plan_progress_unavailable");

/**
 * The plan a card stands for now: a card's DAG id, or the newest replacement of the same budget
 * root when replanning replaced it (each replacement keeps the chain's root).
 */
function current(service: GroupService, groupId: string, workflowRunId: string) {
  const group = service.active(groupId);
  const record = service.workflows.repo.get(workflowRunId);
  if (!record || record.groupId !== group.id || workflowOf(record).source.kind !== "dynamic")
    throw unavailable();
  if (record.status !== "cancelled" || !record.budgetRootRunId) return record;
  return (
    service.workflows.repo.latestPlan(group.id, record.cycleId, record.budgetRootRunId) ?? record
  );
}

/** Where a step's work is: program facts from its task and workspace rows, never file content. */
function workspaceOf(
  service: GroupService,
  state: GroupWorkflowStepRecord,
  own: ReadonlySet<string>,
): GroupPlanProgress["steps"][number]["workspace"] {
  if (!own.has(state.stepId)) return undefined;
  const taskId = stepTaskId(service, state);
  if (!taskId) return undefined;
  const workspace = service.memberWorktrees.workspace(taskId);
  if (!workspace)
    return service.tasks.get(taskId)?.executionMode === "serial" ? "shared" : undefined;
  if (workspace.state === "integrated") return "merged";
  if (workspace.state === "conflict") return "conflict";
  if (workspace.state === "removed") return undefined;
  return state.status === "passed" ? "merging" : "own";
}

/** Each step's workspace state, for the progress card and the program's status lines. */
export function stepWorkspaces(
  service: GroupService,
  record: GroupWorkflowRunRecord,
  states: readonly GroupWorkflowStepRecord[],
) {
  const own = workspaceSteps(record, workflowOf(record), states);
  return new Map(states.map((state) => [state.stepId, workspaceOf(service, state, own)]));
}

function facts(
  service: GroupService,
  record: GroupWorkflowRunRecord,
  includeBackgroundStatus?: true,
  includeCollaborationFacts?: true,
  outputFolder?: GroupPlanProgress["outputFolder"],
): GroupPlanProgress {
  const states = service.workflows.repo.steps(record.id);
  const own = workspaceSteps(record, workflowOf(record), states);
  const merges = progressOf(record).merges ?? {};
  const held = GroupWorkflowPause.held(record);
  const steps = states.map((step) => {
    const workspace = workspaceOf(service, step, own);
    const files = workspace === "conflict" ? merges[step.stepId]?.files : undefined;
    const queued = stepQueued(service, record, step);
    const background = !queued && stepWaitingForBackground(service, record, step);
    return {
      stepId: step.stepId,
      executionRunId: step.executionRunId,
      status: queued
        ? ("ready" as const)
        : background && !includeBackgroundStatus
          ? ("waiting" as const)
          : step.status,
      attempt: step.attempt,
      verdictResolution: verdictResolution(progressOf(record), step.stepId),
      ...(progressOf(record).verdicts[step.stepId]
        ? { verdict: progressOf(record).verdicts[step.stepId] }
        : {}),
      ...(workspace ? { workspace } : {}),
      ...(files?.length ? { conflictFiles: files } : {}),
      ...(step.status === "ready" && held.has(step.stepId) ? { paused: true as const } : {}),
      ...(background && includeBackgroundStatus ? { waitingForBackground: true as const } : {}),
    };
  });
  const ledger = record.budgetRootRunId
    ? service.deps.local.budgets.repo.get(record.budgetRootRunId)
    : undefined;
  const pending = record.budgetRootRunId
    ? service.deps.local.budgets.repo.pendingModelRequests(record.budgetRootRunId)
    : 0;
  const progress = progressOf(record);
  const review = progress.review;
  const uncovered = review?.coverage?.filter((item) => item === null).length ?? 0;
  return GroupPlanProgressSchema.parse({
    workflowRunId: record.id,
    ...(includeCollaborationFacts
      ? { collaboration: planCollaborationFacts(service, record, states) }
      : {}),
    status: record.status,
    stoppedReason: progress.stoppedReason ?? null,
    ...(review
      ? {
          deliveryReview: {
            status: review.unavailable
              ? "unavailable"
              : !review.coverage
                ? "pending"
                : uncovered
                  ? "partial"
                  : "covered",
            covered: (review.coverage?.length ?? 0) - uncovered,
            uncovered,
            ...(review.supplementStepId ? { supplementStepId: review.supplementStepId } : {}),
          },
        }
      : {}),
    steps,
    // Settled steps, as the program's status line counts them (passed or skipped): the card, the
    // bar above the input and the task line under the plan message all read this one number.
    passed: steps.filter((step) => step.status === "passed" || step.status === "skipped").length,
    total: steps.length,
    ...(progress.hold && ["running", "waiting"].includes(record.status)
      ? { choice: { kind: progress.hold.kind, stepIds: progress.hold.stepIds } }
      : {}),
    // Only settled unknown charges hide the total; retain the root ledger while streams run.
    costUsd: ledger && ledger.unknownCostRequests === pending ? ledger.knownCostUsd : null,
    pendingCostRequests: pending,
    budgetUsd: ledger?.limits.costUsd ?? null,
    ...(outputFolder ? { outputFolder } : {}),
  });
}

function insideFolder(root: string, target: string) {
  const rel = relative(root, target);
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return undefined;
  return rel.split(sep).join("/").replaceAll("\\", "/");
}

/**
 * Resolves a plan's output folder back to a group folder + relative path and checks whether it
 * already exists on disk (never creates directories; missing is normal before step 1 delivers).
 */
async function planOutputFolder(
  service: GroupService,
  record: GroupWorkflowRunRecord,
  signal: AbortSignal,
): Promise<GroupPlanProgress["outputFolder"]> {
  const folder = workflowOf(record).folder;
  const group = service.groups.get(record.groupId);
  if (!group) return undefined;
  let match: { folderId: string; path: string; remote?: boolean } | undefined;
  for (const item of group.folders ?? []) {
    const rel = insideFolder(item.path, folder);
    if (rel !== undefined) {
      match = { folderId: item.id, path: rel, remote: !!item.location };
      break;
    }
  }
  if (!match) {
    const home = await service.deps.local.workplaces.groupHome(group.id, signal);
    const rel = insideFolder(home, folder);
    if (rel !== undefined) match = { folderId: "home", path: rel };
  }
  if (!match || match.remote || !GroupRelativePathSchema.safeParse(match.path).success)
    return undefined;
  let exists = false;
  try {
    const info = await lstat(folder);
    exists = info.isDirectory() && !info.isSymbolicLink();
  } catch (error) {
    if (signal.aborted) throw error;
    // Missing or unreadable folder is expected before the first step creates it.
    exists = false;
  }
  return { folderId: match.folderId, path: match.path, exists };
}

/** Program facts only (states, attempts, ledger totals); no step text or file content. */
export function planProgress(
  service: GroupService,
  params: KernelMethodParams["groups.plan.progress"],
): GroupPlanProgress {
  return facts(
    service,
    current(service, params.groupId, params.workflowRunId),
    params.includeBackgroundStatus,
    params.includeCollaborationFacts,
  );
}

/** RPC entry point that also resolves local output-folder revealability when requested. */
export async function planProgressForRpc(
  service: GroupService,
  params: KernelMethodParams["groups.plan.progress"],
  signal: AbortSignal,
): Promise<GroupPlanProgress> {
  const record = current(service, params.groupId, params.workflowRunId);
  const outputFolder = params.includeOutputFolder
    ? await planOutputFolder(service, record, signal)
    : undefined;
  return facts(
    service,
    record,
    params.includeBackgroundStatus,
    params.includeCollaborationFacts,
    outputFolder,
  );
}

/**
 * The user's stop: the existing hard stop with a fixed reason and the user as actor. It fails
 * the plan, aborts running step runs, the pending replan and the source run, and keeps passed
 * deliverables and cost. An already ended plan is left as it is, so repeats are harmless.
 */
export function stopPlan(
  service: GroupService,
  params: KernelMethodParams["groups.plan.stop"],
): GroupPlanProgress {
  const record = current(service, params.groupId, params.workflowRunId);
  if (record.status === "running" || record.status === "waiting")
    service.workflows.progress.stop(record, "user_stopped", "user");
  return facts(service, service.workflows.repo.get(record.id) ?? record);
}

/** The user's answer to the plan's waiting choice; the program does the rest, no model call. */
export function choosePlan(
  service: GroupService,
  params: KernelMethodParams["groups.plan.choose"],
): KernelMethodResults["groups.plan.choose"] {
  const record = current(service, params.groupId, params.workflowRunId);
  resolvePlanHold(service, record, params.choice);
  const result = facts(service, service.workflows.repo.get(record.id) ?? record);
  return params.choice === "new_plan"
    ? { ...result, newPlanGoal: planGoal(service, record) }
    : result;
}

/**
 * The user's request that started the plan chain (its budget root is the coordinator run that
 * answered it), else the plan's name. Read from stored records only, no model call.
 */
function planGoal(service: GroupService, record: GroupWorkflowRunRecord) {
  const root = record.budgetRootRunId ? service.runs.get(record.budgetRootRunId) : undefined;
  const source = root?.userMessageId
    ? new MessagesRepo(service.deps.db).get(root.userMessageId)
    : undefined;
  const request = source?.role === "user" ? source.content.trim() : "";
  return (request || workflowOf(record).name).slice(0, 8_000);
}
