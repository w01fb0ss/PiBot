// Maintainers 2026-12-04: a verdict counts only while the files it checked are unchanged.
import { createHash } from "node:crypto";
import {
  deliveryFile,
  groupWorkplace,
  type WorkspaceFileAccess,
  workspaceFiles,
} from "@pibot/brain/orchestration-kit";
import type { WorkflowStep, WorkspaceSnapshot } from "@pibot/protocol-base";
import {
  type GroupWorkflowRunRecord,
  type GroupWorkflowStepRecord,
  type HandoffRecord,
  transaction,
} from "@pibot/storage";
import { handoffPaths } from "./group-handoff-check.ts";
import { stepMerged } from "./group-plan-step-workspaces.ts";
import type { GroupService } from "./group-service.ts";
import { progressOf, type WorkflowProgress } from "./group-workflow-progress.ts";
import { workflowOf } from "./group-workflow-snapshot.ts";

/** Bounds both the ledger and the reads behind one verdict. */
const MAX_FILES = 24;
/** A larger file is compared by size only: hashing it on every plan transition is not worth it. */
const MAX_BYTES = 8 * 1024 * 1024;
const CHECK_MS = 15_000;

type Paths = WorkspaceFileAccess["paths"];

/** Workspace-relative with `/`; a file outside the workspace root is not ours to watch. */
function relativeTo(paths: Paths, root: string, absolute: string) {
  const relative = paths.relative(root, absolute);
  if (
    !relative ||
    paths.isAbsolute(relative) ||
    relative === ".." ||
    relative.startsWith(`..${paths.sep}`)
  )
    return undefined;
  const value = relative.split(/[\\/]/).join("/");
  return value.length <= 500 ? value : undefined;
}

/**
 * Line endings alone are not a change: a Git checkout with autocrlf may rewrite them between the
 * member's workspace and the group folder, and that must not throw away a valid verdict.
 */
function withoutCarriageReturns(data: Buffer) {
  if (!data.includes(13)) return data;
  const out = Buffer.allocUnsafe(data.length);
  let size = 0;
  for (let index = 0; index < data.length; index++) {
    const byte = data[index] as number;
    if (byte === 13 && data[index + 1] === 10) continue;
    out[size++] = byte;
  }
  return out.subarray(0, size);
}

async function digest(
  access: WorkspaceFileAccess,
  root: string,
  file: string,
  signal: AbortSignal,
) {
  try {
    const read = await deliveryFile(
      root,
      access.paths.join(...file.split("/")),
      signal,
      MAX_BYTES,
      access,
    );
    if (!read) return "missing";
    if (!read.data) return `large:${read.size}`;
    return createHash("sha256").update(withoutCarriageReturns(read.data)).digest("hex");
  } catch (error) {
    signal.throwIfAborted();
    const code = (error as { code?: unknown } | null)?.code;
    return code === "ENOENT" || code === "ENOTDIR" ? "missing" : "unreadable";
  }
}

/** The same canonical spelling at record and recheck time, or every file would look moved. */
async function canonicalRoot(access: WorkspaceFileAccess, root: string, signal: AbortSignal) {
  try {
    return await access.canonical(root, signal);
  } catch {
    // An unreadable root reads every file as missing below, which is the honest answer.
    signal.throwIfAborted();
    return root;
  }
}

/**
 * What a verifier step checked: the files its criteria name (its report) and the artifacts it
 * reviewed — the declared outputs of its inputs (or of its dependencies when it names no inputs)
 * plus the files those upstream runs changed. Declared paths are folder-relative; changed files
 * are already workspace-relative.
 */
function checkedTargets(
  service: GroupService,
  plan: GroupWorkflowRunRecord,
  definition: WorkflowStep,
) {
  const steps = new Map(workflowOf(plan).contract.steps?.map((step) => [step.id, step]));
  const states = new Map(service.workflows.repo.steps(plan.id).map((step) => [step.stepId, step]));
  const declared: string[] = [];
  for (const criterion of definition.acceptance) {
    const file = definition.deliverables.find((item) => item.id === criterion.deliverable);
    if (file) declared.push(file.path);
  }
  const inputs = definition.inputs?.length
    ? definition.inputs
    : definition.dependsOn.flatMap((stepId) =>
        (steps.get(stepId)?.deliverables ?? []).map((file) => ({
          stepId,
          deliverableId: file.id,
        })),
      );
  for (const input of inputs) {
    const file = steps
      .get(input.stepId)
      ?.deliverables.find((item) => item.id === input.deliverableId);
    if (file) declared.push(file.path);
  }
  const changed: string[] = [];
  for (const stepId of new Set([...inputs.map((input) => input.stepId), ...definition.dependsOn])) {
    const taskId = states.get(stepId)?.taskId;
    const result = taskId ? service.handoffs.repo.get(taskId)?.result : undefined;
    changed.push(...(result?.artifacts ?? []));
  }
  return { declared: [...new Set(declared)], changed: [...new Set(changed)] };
}

async function hashTargets(
  access: WorkspaceFileAccess,
  root: string,
  readRoot: string,
  folder: string,
  targets: ReturnType<typeof checkedTargets>,
  signal: AbortSignal,
) {
  const paths = access.paths;
  const files: Record<string, string> = {};
  const full = () => Object.keys(files).length >= MAX_FILES;
  for (const path of targets.declared) {
    if (full()) break;
    // The member may have written the folder-relative path or the same path from the primary
    // folder down; the checker accepts both, so the first spelling that exists is the one checked.
    const candidates = handoffPaths(folder, path, paths).flatMap(
      (candidate) => relativeTo(paths, root, candidate) ?? [],
    );
    let chosen = candidates[0];
    let value = "missing";
    for (const candidate of candidates) {
      const found = await digest(access, readRoot, candidate, signal);
      if (found === "missing") continue;
      chosen = candidate;
      value = found;
      break;
    }
    if (chosen && !(chosen in files)) files[chosen] = value;
  }
  for (const path of targets.changed) {
    if (full()) break;
    const file = paths.isAbsolute(path)
      ? relativeTo(paths, root, path)
      : relativeTo(paths, root, paths.join(root, ...path.split(/[\\/]/)));
    if (!file || file in files) continue;
    // A changed file the verifier's workspace does not have (an ignored build output, say) was
    // not checked, and the group folder's copy must not later read as a change to it.
    const value = await digest(access, readRoot, file, signal);
    if (value !== "missing") files[file] = value;
  }
  return files;
}

/**
 * Called when a verifier run's report has been checked, before its verdict settles: the digests
 * are taken in the workspace the verifier judged (its own one, if isolated), so a change made
 * after this point — by a parallel step, a repair or anyone else — shows up on recheck.
 */
export async function recordVerdictFiles(
  service: GroupService,
  taskId: string,
  runId: string,
  prepared: {
    record: HandoffRecord;
    sources: { access?: WorkspaceFileAccess };
    exportScope?: { boundary: WorkspaceSnapshot; planId: string; stepId: string };
  },
  parent: AbortSignal,
): Promise<Record<string, string> | undefined> {
  const scope = prepared.exportScope;
  const folder = prepared.record.baseFolder;
  if (!scope || !folder) return;
  const plan = service.workflows.repo.get(scope.planId);
  if (!plan || !["running", "waiting"].includes(plan.status)) return;
  const workflow = workflowOf(plan);
  if (workflow.source.kind !== "dynamic") return;
  const definition = workflow.contract.steps?.find((step) => step.id === scope.stepId);
  if (!definition?.acceptance.some((item) => item.check === "verdict")) return;
  const signal = AbortSignal.any([parent, AbortSignal.timeout(CHECK_MS)]);
  const access = prepared.sources.access ?? workspaceFiles(service.deps.local, scope.boundary);
  const root = service.memberWorktrees.isolated(taskId)?.root ?? scope.boundary.primaryPath;
  // Paths are made relative in the folder's own spelling and read under the canonical root.
  const files = await hashTargets(
    access,
    root,
    await canonicalRoot(access, root, signal),
    folder,
    checkedTargets(service, plan, definition),
    signal,
  );
  transaction(service.deps.db, () => {
    const latest = service.workflows.repo.get(plan.id);
    if (!latest || !["running", "waiting"].includes(latest.status)) return;
    const ledger = progressOf(latest);
    service.workflows.progress.save(latest, {
      ...ledger,
      verdictFiles: { ...ledger.verdictFiles, [scope.stepId]: { runId, files } },
    });
  });
  return files;
}

/** The PASS a dependent (or the plan's end) relies on along a step's repair/recheck chain. */
function reliedPass(progress: WorkflowProgress, start: string) {
  const seen = new Set<string>();
  let id: string | undefined = start;
  while (id && !seen.has(id)) {
    seen.add(id);
    if (progress.verdictSkips[id] || progress.verdictAccepts?.[id]) return undefined;
    if (progress.verdicts[id]?.verdict === "pass" && !progress.verdictStale?.[id]) return id;
    id = progress.verdictRepairs[id];
  }
  return undefined;
}

/**
 * Only checked when something is about to rely on a verdict: a waiting step whose dependencies
 * have all passed and merged, or the plan's end. A verdict not merged yet is not in the group
 * folder, so it waits for a later pass (dependents and the end wait for merges anyway).
 */
function candidates(
  service: GroupService,
  states: readonly GroupWorkflowStepRecord[],
  definitions: ReadonlyMap<string, WorkflowStep>,
  progress: WorkflowProgress,
) {
  const byId = new Map(states.map((state) => [state.stepId, state]));
  const settled = (state: GroupWorkflowStepRecord | undefined) =>
    !!state && ["passed", "skipped"].includes(state.status) && stepMerged(service, state);
  const relied = new Set<string>();
  if (states.every((state) => settled(state)))
    for (const id of Object.keys(progress.verdicts)) {
      const pass = reliedPass(progress, id);
      if (pass) relied.add(pass);
    }
  else
    for (const state of states) {
      if (state.status !== "waiting") continue;
      const dependencies = definitions.get(state.stepId)?.dependsOn ?? [];
      if (!dependencies.every((id) => settled(byId.get(id)))) continue;
      for (const id of dependencies) {
        const pass = reliedPass(progress, id);
        if (pass) relied.add(pass);
      }
    }
  return [...relied].flatMap((id) => {
    const state = byId.get(id);
    const recorded = progress.verdictFiles?.[id];
    return state?.status === "passed" &&
      recorded &&
      recorded.runId === state.executionRunId &&
      stepMerged(service, state)
      ? [{ state, recorded }]
      : [];
  });
}

/**
 * Recomputes the digests of PASS verdicts about to be relied on, in the group folder. A changed
 * or missing file marks that verdict stale; the scheduler's existing repair path then has the
 * same verifier recheck it (counted against the replan limit, so the person only decides when
 * that is used up). Returns whether any verdict went stale.
 */
export async function markStaleVerdicts(
  service: GroupService,
  record: GroupWorkflowRunRecord,
  parent: AbortSignal,
): Promise<boolean> {
  const workflow = workflowOf(record);
  if (workflow.source.kind !== "dynamic") return false;
  const progress = progressOf(record);
  // Runs under a hold too: independent steps still start then, and a stale PASS must make its
  // dependents wait; the recheck itself is planned once the hold is answered.
  if (progress.requested || progress.stoppedReason) return false;
  const definitions = new Map(workflow.contract.steps?.map((step) => [step.id, step]));
  const due = candidates(service, service.workflows.repo.steps(record.id), definitions, progress);
  if (!due.length) return false;
  const signal = AbortSignal.any([parent, AbortSignal.timeout(CHECK_MS)]);
  const stale: { stepId: string; runId: string; files: string[] }[] = [];
  try {
    const group = service.groups.get(record.groupId);
    if (!group) return false;
    const frozen = workflow.workplace ? { ...group, ...workflow.workplace } : group;
    for (const { state, recorded } of due) {
      const { boundary } = await groupWorkplace(
        service.deps.local,
        state.ownerBotId,
        frozen,
        signal,
      );
      const access = workspaceFiles(service.deps.local, boundary);
      const root = await canonicalRoot(access, boundary.primaryPath, signal);
      const changed: string[] = [];
      for (const [file, before] of Object.entries(recorded.files))
        if ((await digest(access, root, file, signal)) !== before) changed.push(file);
      if (changed.length)
        stale.push({ stepId: state.stepId, runId: recorded.runId, files: changed });
    }
  } catch (error) {
    parent.throwIfAborted();
    // An unavailable workplace is not evidence of a change; the next pass checks again, and
    // the plan's own checks still stop it when the folder is really gone.
    service.deps.logger.warn(
      JSON.stringify({
        module: "group-workflow",
        event: "verdict_freshness_unavailable",
        workflowRunId: record.id,
        error: error instanceof DOMException ? error.name : "unavailable",
      }),
    );
    return false;
  }
  if (!stale.length) return false;
  return transaction(service.deps.db, () => {
    const latest = service.workflows.repo.get(record.id);
    if (!latest || !["running", "waiting"].includes(latest.status)) return false;
    const ledger = progressOf(latest);
    const marked = stale.filter(
      (item) =>
        ledger.verdictFiles?.[item.stepId]?.runId === item.runId &&
        !ledger.verdictStale?.[item.stepId],
    );
    if (!marked.length) return false;
    service.workflows.progress.save(latest, {
      ...ledger,
      verdictStale: {
        ...ledger.verdictStale,
        ...Object.fromEntries(marked.map((item) => [item.stepId, { files: item.files }])),
      },
    });
    for (const item of marked)
      service.workflows.audit(
        latest,
        "group.workflow.disposition",
        "Verdict evidence was stale; recheck scheduled / 证据已过期，安排重新核对",
        {
          actor: "system",
          reasonCode: "verdict_evidence_stale",
          stepId: item.stepId,
          fileCount: item.files.length,
        },
      );
    return true;
  });
}
