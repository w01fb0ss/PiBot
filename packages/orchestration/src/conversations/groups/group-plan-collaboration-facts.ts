import type { GroupPlanProgress } from "@pibot/protocol-base";
import {
  GroupAcceptanceEvidenceRepo,
  type GroupWorkflowRunRecord,
  type GroupWorkflowStepRecord,
} from "@pibot/storage";
import { stepMerged } from "./group-plan-step-workspaces.ts";
import type { GroupService } from "./group-service.ts";
import { pendingStepDecision } from "./group-step-question.ts";
import { screenshotEvidenceCriterion } from "./group-verdict-evidence.ts";
import { stepExecution } from "./group-workflow-execution.ts";
import { progressOf, type WorkflowProgress } from "./group-workflow-progress.ts";
import { workflowOf } from "./group-workflow-snapshot.ts";
import { verdictFailing, verdictResolution } from "./group-workflow-verdicts.ts";

type Facts = NonNullable<GroupPlanProgress["collaboration"]>;
type State = GroupWorkflowStepRecord;

function effectiveDependency(progress: WorkflowProgress, dependency: string, candidate: string) {
  const seen = new Set<string>();
  let step = dependency;
  while (
    !seen.has(step) &&
    verdictFailing(progress, step) &&
    !verdictResolution(progress, step) &&
    progress.verdictFixes[step] !== candidate &&
    progress.verdictRepairs[step]
  ) {
    seen.add(step);
    step = progress.verdictRepairs[step] as string;
  }
  return step;
}

function graph(service: GroupService, record: GroupWorkflowRunRecord, states: readonly State[]) {
  const progress = progressOf(record);
  const open = new Set(
    states
      .filter(
        (state) =>
          state.status !== "skipped" && (state.status !== "passed" || !stepMerged(service, state)),
      )
      .map((state) => state.stepId),
  );
  const successors = new Map<string, string[]>();
  for (const step of workflowOf(record).contract.steps ?? []) {
    if (!open.has(step.id)) continue;
    // An input is a dependency too: the hold that blocks its source blocks this step (heldSteps).
    for (const name of new Set([...step.dependsOn, ...(step.inputs ?? []).map((i) => i.stepId)])) {
      const dependency = effectiveDependency(progress, name, step.id);
      const next = successors.get(dependency) ?? [];
      next.push(step.id);
      successors.set(dependency, next);
    }
  }
  return { open, successors };
}

function longestPath(
  open: ReadonlySet<string>,
  successors: ReadonlyMap<string, readonly string[]>,
) {
  const paths = new Map<string, string[]>();
  const visiting = new Set<string>();
  const visit = (id: string): string[] => {
    if (visiting.has(id)) return [];
    const cached = paths.get(id);
    if (cached) return cached;
    visiting.add(id);
    let longest: string[] = [];
    for (const next of successors.get(id) ?? []) {
      const path = visit(next);
      if (path.length > longest.length) longest = path;
    }
    visiting.delete(id);
    const path = [id, ...longest];
    paths.set(id, path);
    return path;
  };
  let longest: string[] = [];
  for (const id of open) {
    const path = visit(id);
    if (path.length > longest.length) longest = path;
  }
  return longest;
}

function blockedCount(
  roots: readonly string[],
  open: ReadonlySet<string>,
  successors: ReadonlyMap<string, readonly string[]>,
  running: ReadonlySet<string>,
) {
  const counted = new Set(roots.filter((id) => open.has(id)));
  const visited = new Set<string>();
  const pending = [...roots];
  while (pending.length) {
    const root = pending.pop() as string;
    if (visited.has(root)) continue;
    visited.add(root);
    for (const step of successors.get(root) ?? []) {
      if (running.has(step)) continue;
      counted.add(step);
      pending.push(step);
    }
  }
  return counted.size;
}

function attempts(service: GroupService, record: GroupWorkflowRunRecord, state: State) {
  const definition = workflowOf(record).contract.steps?.find(({ id }) => id === state.stepId);
  if (!definition?.acceptance.length) return [];
  const repo = new GroupAcceptanceEvidenceRepo(service.deps.db);
  return service.handoffs.repo
    .forWorkflowStep(record.id, state.stepId)
    .flatMap((taskId) => {
      const origin = service.cycles.origin(taskId);
      const result = service.handoffs.repo.get(taskId)?.result;
      if (!origin?.finishedRunId || !result) return [];
      const runId = origin.finishedRunId;
      const run = service.runs.get(runId);
      const scope =
        run?.groupId === record.groupId && run.taskId === taskId
          ? { botId: run.botId, conversationId: run.conversationId }
          : undefined;
      const links = repo.forAttempt(taskId, runId);
      return [
        {
          runId,
          ...(scope ? { scope } : {}),
          criteria: definition.acceptance.map((criterion) => {
            const checked = result.items.find((item) => item.id === criterion.id);
            const evidenceIds = links
              .filter((item) => item.criterionId === criterion.id)
              .map((item) => item.evidenceId);
            const status =
              !checked ||
              checked.status === "manual" ||
              ((checked.check === "verdict" || screenshotEvidenceCriterion(criterion)) &&
                checked.status === "pass" &&
                !evidenceIds.length)
                ? ("unverified" as const)
                : (checked.verdict?.verdict ?? checked.status);
            const programCheck =
              checked &&
              checked.check !== "manual" &&
              checked.check !== "verdict" &&
              checked.status !== "manual"
                ? {
                    check: checked.check,
                    status: checked.status,
                    relativeFile: checked.deliverable,
                    reason: checked.reason,
                  }
                : undefined;
            return {
              id: criterion.id,
              ...(criterion.text
                ? { label: service.deps.redactor.redact(criterion.text).slice(0, 300) }
                : {}),
              status,
              evidenceIds,
              ...(programCheck ? { programCheck } : {}),
            };
          }),
        },
      ];
    })
    .slice(-2);
}

export function planCollaborationFacts(
  service: GroupService,
  record: GroupWorkflowRunRecord,
  states: readonly State[],
): Facts {
  const { open, successors } = graph(service, record, states);
  const progress = progressOf(record);
  const running = new Set(
    states.filter((step) => step.status === "running").map((step) => step.stepId),
  );
  const decisions: Facts["decisions"] = [];
  if (record.status === "running" || record.status === "waiting") {
    for (const state of states) {
      if (!running.has(state.stepId)) continue;
      const run = stepExecution(service, record, state)?.run;
      const blockedSteps = blockedCount([state.stepId], open, successors, running);
      const asked = pendingStepDecision(service, run);
      if (asked) decisions.push({ ...asked, stepId: state.stepId, blockedSteps });
      if (run?.status !== "running" && run?.status !== "waiting") continue;
      for (const decision of service.deps.local.approvals.repo.pendingDecisionsForRun(run.id))
        decisions.push({
          ...decision,
          stepId: state.stepId,
          blockedSteps,
          action: { kind: "approval", botId: run.botId, conversationId: run.conversationId },
        });
    }
    const hold = progress.hold;
    // These explicit choices change whether the remaining scope must include a repair/recheck.
    const group = service.groups.get(record.groupId);
    const plan = hold && group && service.plans.repo.forCycle(group.conversationId, record.cycleId);
    if (hold && plan)
      decisions.push({
        id: plan.message.id,
        category: "scope",
        action: { kind: "plan_choice" },
        blockedSteps: blockedCount(hold.stepIds, open, successors, running),
      });
  }
  return {
    round:
      1 +
      Math.max(
        progress.replans,
        ...states.map((state) => state.attempt),
        Object.keys(progress.verdictRepairs).length ? 1 : 0,
      ),
    decisions: decisions
      .sort((a, b) => b.blockedSteps - a.blockedSteps || a.id.localeCompare(b.id))
      .slice(0, 100),
    criticalPath: ["running", "waiting"].includes(record.status)
      ? longestPath(open, successors)
      : [],
    acceptance: states.flatMap((state) => {
      const completed = attempts(service, record, state);
      return completed.length ? [{ stepId: state.stepId, attempts: completed }] : [];
    }),
  };
}
