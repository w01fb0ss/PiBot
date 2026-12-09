import type { QueueInput, WorkflowRun } from "@pibot/brain/orchestration-kit";
import {
  abortable,
  groupWorkplace,
  prepareWorkflow,
  runModelOverride,
  windowsDisplayPath,
  workflowLimits,
  workflowPriced,
  workspaceFiles,
} from "@pibot/brain/orchestration-kit";
import {
  RpcError,
  RpcErrorCodes,
  SkillContractSchema,
  type WorkflowStep,
} from "@pibot/protocol-base";
import {
  BackgroundCommandsRepo,
  BotsRepo,
  DispatchModelRoutesRepo,
  type GroupWorkflowRunRecord,
  type GroupWorkflowStepRecord,
  MessagesRepo,
  PowerEventsRepo,
  transaction,
} from "@pibot/storage";
import { imageStepGeneration } from "./group-image-step.ts";
import { checkMethodInputs } from "./group-method-inputs.ts";
import { stepMerged, workspaceFolder, workspaceSteps } from "./group-plan-step-workspaces.ts";
import { assertPlanWorkplace } from "./group-plan-workplace.ts";
import type { GroupService } from "./group-service.ts";
import { resumeSummary, resumeSummaryCounts } from "./group-step-resume-summary.ts";
import { changedCodeFiles } from "./group-verification-facts.ts";
import { stepHandoff, stepInstructions } from "./group-workflow-brief.ts";
import { reviewPrompt, reviewRequirements, summaryStep } from "./group-workflow-delivery-review.ts";
import { stepExecution } from "./group-workflow-execution.ts";
import { heldSteps } from "./group-workflow-hold.ts";
import { progressOf } from "./group-workflow-progress.ts";
import type { StoredWorkflow, WorkflowEngine } from "./group-workflow-snapshot.ts";

const DISPATCH_MS = 30_000;
const STEP_CONTEXT_CHARS = 7_000;
const DEPENDENCY_REFERENCES_CHARS = 4_500;
const CAPACITY_RETRIES = 6;
const CAPACITY_RETRY_MS = 250;
// A wrapper's exit status cannot speak for the check inside it.
const REPOSITORY_CHECK = /^pnpm(?: run)? (?:check:changed(?: [A-Za-z0-9][\w./-]{0,127})?|verify)$/u;

/**
 * One run per step attempt. A step the group's pause stopped runs again at the same attempt (a
 * pause is not a fix round), so that rerun is keyed by the run it replaces.
 */
function stepTrigger(
  service: WorkflowEngine["service"],
  workflowRunId: string,
  stepId: string,
  state: GroupWorkflowStepRecord,
) {
  const key = `group-workflow:${workflowRunId}:${stepId}:${state.attempt}`;
  return state.executionRunId && service.runs.trigger(key) ? `${key}:${state.executionRunId}` : key;
}

const cleanSummary = (value: string) =>
  [...value].map((character) => (character.charCodeAt(0) < 32 ? " " : character)).join("");

/** Admits one ready step as a task + queued run; bounded capacity retries, explicit blocks. */
export class GroupWorkflowDispatcher {
  private readonly capacityRetries = new Map<string, number>();
  private readonly retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly unsubscribeAvailable: () => void;

  constructor(private readonly engine: WorkflowEngine) {
    this.unsubscribeAvailable = engine.service.deps.chat.queue.onAvailable(() => {
      const ids = new Set(
        [...this.retryTimers.keys()].map((key) => key.slice(0, key.indexOf(":"))),
      );
      for (const id of ids) this.wakeRetries(id);
    });
  }

  async dispatch(
    record: GroupWorkflowRunRecord,
    workflow: StoredWorkflow,
    definition: WorkflowStep,
    state: GroupWorkflowStepRecord,
  ) {
    const { service } = this.engine;
    try {
      assertPlanWorkplace(service, record.id);
      await this.dispatchReady(record, workflow, definition, state);
      this.clearRetry(record.id, definition.id);
    } catch (error) {
      if (
        this.engine.closed ||
        service.signal.aborted ||
        !service.interactive ||
        service.pausedFor(record.groupId)
      )
        return;
      if (error instanceof RpcError && error.code === RpcErrorCodes.busy) {
        this.retryDispatch(record, definition, state);
        return;
      }
      this.engine.block(
        record,
        definition,
        state,
        error instanceof RpcError && error.message === "no_model"
          ? "model_unavailable"
          : error instanceof RpcError && error.message.startsWith("group_plan_method_input")
            ? "precheck_failed"
            : error instanceof DOMException && error.name === "TimeoutError"
              ? "dispatch_timeout"
              : "dispatch_error",
      );
    }
  }

  private dependencies(
    record: GroupWorkflowRunRecord,
    workflow: StoredWorkflow,
    definition: WorkflowStep,
  ) {
    const { service, repo } = this.engine;
    const all = new Map(repo.steps(record.id).map((item) => [item.stepId, item]));
    const dependencies = definition.dependsOn.map((dependency) => {
      const previous = all.get(dependency);
      if (previous?.status === "skipped")
        return { id: dependency, status: "skipped", artifacts: [], summary: "" };
      const deliverables = previous?.deliverables ?? [];
      return {
        id: dependency,
        status: previous?.status ?? "missing",
        artifacts: deliverables.flatMap((item) =>
          item && typeof item === "object" && "path" in item && typeof item.path === "string"
            ? [item.path]
            : [],
        ),
        summary: cleanSummary(
          service.deps.redactor.redact(
            deliverables
              .flatMap((item) =>
                item &&
                typeof item === "object" &&
                "summary" in item &&
                typeof item.summary === "string"
                  ? [item.summary]
                  : [],
              )
              .join(" "),
          ),
        )
          .trim()
          .slice(0, 80),
      };
    });
    // Plan references are explicit: retain both the producing step and deliverable identity.
    const inputs = (definition.inputs ?? []).map((reference) => {
      const previous = workflow.contract.steps?.find((step) => step.id === reference.stepId);
      const deliverable = previous?.deliverables.find(
        (item) => item.id === reference.deliverableId,
      );
      if (!deliverable || !definition.dependsOn.includes(reference.stepId))
        throw new RpcError(-32602, "group_plan_input_invalid");
      return { ...reference, path: deliverable.path };
    });
    const afterRunId = definition.dependsOn
      .map((dependency) => all.get(dependency)?.executionRunId)
      .filter((value): value is string => !!value)
      .at(-1);
    return { dependencies, inputs, afterRunId, steps: all };
  }

  private recordedChecks(
    record: GroupWorkflowRunRecord,
    dependencies: readonly string[],
    states: ReadonlyMap<string, GroupWorkflowStepRecord>,
  ) {
    const { service } = this.engine;
    const commands = new BackgroundCommandsRepo(service.deps.db);
    const checks = [];
    for (const stepId of dependencies) {
      const state = states.get(stepId);
      if (state?.status !== "passed" || !state.executionRunId) continue;
      const run = service.runs.get(state.executionRunId);
      if (run?.groupId !== record.groupId || !run.taskId || !run.finishedAt) continue;
      // The terminal turn may be a continuation. Earlier commands in its task thread count,
      // including on a carried-over step, but commands in other tasks do not.
      for (const command of commands.list(run.botId, 15, run.conversationId)) {
        const text = command.command.trim();
        if (
          !REPOSITORY_CHECK.test(text) ||
          command.groupId !== record.groupId ||
          command.status !== "exited" ||
          command.exitCode === null ||
          !command.endedAt ||
          command.endedAt > run.finishedAt ||
          service.runs.get(command.runId)?.taskId !== run.taskId
        )
          continue;
        checks.push({
          stepId,
          command: text,
          exitCode: command.exitCode,
          endedAt: command.endedAt,
        });
        break;
      }
    }
    return checks.sort((left, right) => right.endedAt.localeCompare(left.endedAt)).slice(0, 4);
  }

  private recordedFiles(
    record: GroupWorkflowRunRecord,
    dependencies: readonly string[],
    states: ReadonlyMap<string, GroupWorkflowStepRecord>,
    root: string,
    paths: ReturnType<typeof workspaceFiles>["paths"],
  ) {
    const { service } = this.engine;
    const changes = service.deps.local.workspaceServices?.changes.turn.repo;
    if (!changes) return [];
    return dependencies.slice(0, 4).flatMap((stepId) => {
      const step = states.get(stepId);
      const run = step?.executionRunId ? service.runs.get(step.executionRunId) : undefined;
      if (step?.status !== "passed" || run?.groupId !== record.groupId || !run.taskId) return [];
      const isolated = service.memberWorktrees.isolated(run.taskId);
      const files = new Set(
        service.runs
          .taskRunIds(run.taskId, 3)
          .flatMap((runId) =>
            changedCodeFiles(changes.summarize(runId), paths, root, isolated).filter(
              (file) =>
                file.length <= 160 &&
                !/[\p{Cc}\p{Cf}]/u.test(file) &&
                file.split("/").every((part) => !part.startsWith(".") && part !== "node_modules"),
            ),
          ),
      );
      return files.size ? [{ stepId, files: [...files].slice(0, 8) }] : [];
    });
  }

  private async dispatchReady(
    record: GroupWorkflowRunRecord,
    workflow: StoredWorkflow,
    definition: WorkflowStep,
    state: GroupWorkflowStepRecord,
  ) {
    const { service, repo } = this.engine;
    // Maintainers 2026-11-20: a paused group starts no step; ready steps wait for continue. Without this
    // the queue guard refused the automatic run and the step was blocked as a dispatch error.
    if (!service.interactive || service.pausedFor(record.groupId)) return;
    const states = repo.steps(record.id);
    const ledger = progressOf(repo.get(record.id) ?? record);
    const isSummary = summaryStep(record, workflow, states) === definition.id;
    const isSupplement = ledger.review?.supplementStepId === definition.id;
    if (
      isSummary &&
      states.some(
        (item) =>
          item.stepId !== definition.id &&
          (!["passed", "skipped"].includes(item.status) || !stepMerged(service, item)),
      )
    )
      return;
    const signal = AbortSignal.any([
      service.signal,
      this.engine.shutdownSignal,
      AbortSignal.timeout(DISPATCH_MS),
    ]);
    const root = repo.get(record.id)?.budgetRootRunId;
    const budget = root ? service.deps.local.budgets.repo.get(root) : undefined;
    if (
      budget &&
      (service.deps.local.budgets.repo.reason(budget) ||
        budget.requests >= budget.limits.modelRequests)
    )
      return this.engine.block(record, definition, state, "budget_exhausted");
    const group = service.active(record.groupId, state.ownerBotId);
    const frozenGroup = workflow.workplace ? { ...group, ...workflow.workplace } : group;
    const place = await groupWorkplace(service.deps.local, state.ownerBotId, frozenGroup, signal);
    const access = workspaceFiles(service.deps.local, place.boundary);
    if (workflow.source.kind === "dynamic" && workflow.delivery) {
      const inputs = await checkMethodInputs(
        workflow,
        workflow.delivery.workspaceRoot,
        signal,
        access.paths.join(workflow.folder, "inputs"),
        access,
        service.deps.logger,
      );
      workflow = { ...workflow, inputs };
    }
    const bot = new BotsRepo(service.deps.db).get(state.ownerBotId);
    if (!bot || bot.archivedAt)
      return this.engine.block(record, definition, state, "owner_unavailable");
    const imageGeneration =
      bot.category === "image"
        ? await imageStepGeneration(workflow, definition, access, signal)
        : undefined;
    if (typeof imageGeneration === "string")
      return this.engine.block(record, definition, state, imageGeneration);
    service.deps.chat.queue.capacity([bot.id]);
    const previousTaskId =
      state.taskId ??
      (state.executionRunId ? service.runs.get(state.executionRunId)?.taskId : undefined);
    const previousTask = previousTaskId ? service.tasks.get(previousTaskId) : undefined;
    const sameOwner = previousTask?.assigneeBotId === bot.id;
    const routes = new DispatchModelRoutesRepo(service.deps.db);
    const approved = workflow.piDispatchId
      ? routes.get(group.conversationId, `step:${definition.id}`)
      : undefined;
    const route =
      sameOwner && previousTask
        ? routes.get(previousTask.threadConversationId, `task:${previousTask.id}`)
        : approved?.botId === bot.id && workflow.piDispatchId === approved.dispatchId
          ? approved
          : undefined;
    const modelScope = {
      groupId: group.id,
      conversationId:
        sameOwner && previousTask ? previousTask.threadConversationId : group.conversationId,
      taskId: sameOwner ? previousTaskId : undefined,
    };
    // Pi steps select or recover their model in the running step, where a provider change can
    // wait for approval in Pi's chat. A user-selected override still follows normal admission.
    const useDispatchModel =
      workflow.piDispatchId &&
      service.deps.local.models?.dispatchModels &&
      bot.kind !== "agent" &&
      bot.category !== "image" &&
      (route || !runModelOverride(service.deps.db, bot, modelScope));
    // An image member's pictures are priced and confirmed on its own paid-generation card; a
    // token price for the plan budget does not apply to it.
    if (!useDispatchModel && bot.category !== "image") {
      const selected = await service.model(bot.id, signal, undefined, modelScope);
      if (
        workflow.contract.budget?.costUsd !== undefined &&
        !(await workflowPriced(
          service.deps,
          selected.effective ?? bot,
          workflow,
          signal,
          !!selected.override,
        ))
      )
        return this.engine.block(record, definition, state, "model_price_unknown");
    }
    const { dependencies, inputs, afterRunId, steps } = this.dependencies(
      record,
      workflow,
      definition,
    );
    const upstreamChecks = definition.dependsOn.length
      ? this.recordedChecks(record, definition.dependsOn, steps)
      : [];
    const upstreamFiles = definition.acceptance.some((item) => item.check === "verdict")
      ? this.recordedFiles(record, definition.dependsOn, steps, place.cwd, access.paths)
      : [];
    let memberWorkflow: WorkflowRun | undefined;
    if (typeof definition.task !== "string") {
      const skills = service.deps.local.skills;
      const skill = skills
        ? await abortable(skills.workflowSkill(bot.id, definition.task.skillId, group.id), signal)
        : undefined;
      if (!skill) return this.engine.block(record, definition, state, "skill_unavailable");
      const memberContract = skill.document.contract
        ? SkillContractSchema.parse(JSON.parse(skill.document.contract))
        : undefined;
      if (!memberContract || memberContract.steps?.length)
        return this.engine.block(record, definition, state, "skill_unavailable");
      const allowed = new Set(memberContract.inputs.map((item) => item.name));
      const prepared = await prepareWorkflow(
        skill,
        {
          params: {},
          inputs: Object.fromEntries(
            workflow.inputs
              .filter((item) => allowed.has(item.name))
              .map((item) => [item.name, item.value]),
          ),
        },
        signal,
        access,
        service.deps.logger,
      );
      if (!prepared.ok) return this.engine.block(record, definition, state, "precheck_failed");
      memberWorkflow = { ...prepared.workflow, folder: workflow.folder };
    }
    const spec = stepHandoff(definition, record.id);
    if (workflow.delivery)
      spec.deliveryLocation = {
        workspaceRoot: workflow.delivery.workspaceRoot,
        location: access.location,
        workspaceRevision: access.revision,
        originals: workflow.delivery.rewrites
          .filter((item) => item.stepId === definition.id)
          .map((item) => ({ path: item.to, original: item.from })),
      };
    if (memberWorkflow)
      spec.workflow = {
        skillId: memberWorkflow.skillId,
        name: memberWorkflow.name,
        version: memberWorkflow.version,
      };
    const ownFolder = workspaceSteps(record, workflow, states).has(definition.id)
      ? workspaceFolder(workflow, definition)
      : undefined;
    const stepFolder = ownFolder ?? workflow.folder;
    const displayFolder =
      service.deps.local.deps.platform === "win32" && place.boundary.location?.target === "local"
        ? windowsDisplayPath(stepFolder, place.displayFolders ?? place.value.folders)
        : stepFolder;
    // Output files are seeded into the same hidden folder in isolated workspaces. Use
    // the member's view of that folder, not the primary checkout's absolute path.
    const outputPath = (file: string) =>
      access.paths.isAbsolute(file) ? file : access.paths.join(displayFolder, file);
    const locatedDependencies = dependencies.map((dependency) => {
      const declared = new Set(
        workflow.contract.steps
          ?.find((step) => step.id === dependency.id)
          ?.deliverables.map((file) => file.path),
      );
      return {
        ...dependency,
        // Observed project changes are already relative to their workspace, not the output folder.
        artifacts: dependency.artifacts.map((file) =>
          declared.has(file) ? outputPath(file) : file,
        ),
      };
    });
    const locatedInputs = inputs.map((input) => ({ ...input, path: outputPath(input.path) }));
    const requiredContext = locatedDependencies.map(
      ({ summary: _summary, ...dependency }) => dependency,
    );
    if (JSON.stringify(requiredContext).length > DEPENDENCY_REFERENCES_CHARS)
      return this.engine.block(record, definition, state, "dependency_context_too_large");
    const contextText = JSON.stringify({
      dependencies: locatedDependencies,
      inputs: locatedInputs,
    });
    if (contextText.length > STEP_CONTEXT_CHARS)
      return this.engine.block(record, definition, state, "dependency_context_too_large");
    // A pause or interrupted retry can retain its worktree. Ordinary repair retries start fresh.
    const marker = ledger.resumed?.[definition.id];
    const continued =
      !!marker &&
      sameOwner &&
      marker.runId === state.executionRunId &&
      marker.attempt === state.attempt;
    if (marker?.reason === "wake" && !continued)
      return this.engine.block(record, definition, state, "sleep_uncertain");
    const interruption = continued ? marker.reason : undefined;
    const narrower = !!ledger.contextFull?.[definition.id];
    const contextRun =
      narrower && sameOwner && state.executionRunId
        ? (stepExecution(service, record, { ...state, taskId: previousTaskId ?? null })?.run ??
          service.runs.get(state.executionRunId))
        : undefined;
    const contextResume =
      contextRun?.finishedAt && contextRun.taskId === previousTaskId
        ? { runId: contextRun.id }
        : undefined;
    const keep =
      (continued || contextResume) && previousTaskId
        ? await service.memberWorktrees.keepStep(previousTaskId, bot.id, signal)
        : undefined;
    const kept = keep?.state === "kept" && ownFolder ? keep : undefined;
    const lost = keep?.state === "lost" || (keep?.state === "kept" && !ownFolder);
    if (
      ((contextResume || interruption) && lost) ||
      (interruption === "wake" && ownFolder && !kept)
    )
      return this.engine.block(record, definition, state, "group_workspace_changed");
    // Read while the previous task still owns the worktree and its records.
    const summarySource = continued ? marker : contextResume;
    const summary = summarySource
      ? await this.resumeSummary(
          summarySource,
          place.cwd,
          previousTaskId,
          continued && !kept,
          access,
          signal,
        )
      : undefined;
    // Retest 2026-11-21: the command the pause cut off was journaled "unknown", and the plan shares
    // one journal root, so the rerun's identical command was refused as possibly-already-run and
    // the step looped asking the user. The person stopped it; its brief says so. Only commands,
    // so a rerun re-runs them under the same policy and approvals.
    if (continued && marker && !interruption) settleStoppedCommands(service, marker.runId);
    // A redone step starts from the latest merged base; its earlier workspace is never merged
    // (a kept one is the new task's from the transaction below).
    if (previousTaskId) {
      if (!kept) void this.discard(previousTaskId);
      // Maintainers 2026-11-20: the replaced task must not stay 待接续 beside the new one
      // after a continue or retry. Only an open task with nothing running is closed.
      const previous = service.tasks.get(previousTaskId);
      if (previous?.status === "open" && !service.runs.hasActiveForTask(previous.id, "")) {
        const closed = service.tasks.finish(previous.id, previous.assigneeBotId, "cancelled");
        service.cycles.claimWake(previous.id);
        service.taskChanged(closed);
      }
    }
    let review = isSupplement
      ? state.ownerBotId === record.coordinatorBotId && state.ownerBotId === group.coordinatorBotId
        ? ledger.review
        : undefined
      : isSummary
        ? reviewRequirements(service, workflow, record, definition.id)
        : undefined;
    const brief = (text?: string) =>
      stepInstructions(
        { ...workflow, folder: displayFolder },
        definition,
        spec,
        service.deps.chat.currentLanguage(),
        contextText,
        previousTaskId ? service.handoffs.repo.get(previousTaskId) : undefined,
        (value) => service.deps.redactor.redact(value),
        text,
        !!ownFolder,
        continued || contextResume
          ? { lost, interruption, ...(summary ? { summary } : {}) }
          : undefined,
        narrower,
        upstreamChecks.length ? JSON.stringify(upstreamChecks) : undefined,
        upstreamFiles.length ? JSON.stringify(upstreamFiles) : undefined,
      );
    const reviewText =
      review && reviewPrompt(service, review, workflow.contract.steps ?? [], states);
    let instructions = brief(reviewText);
    if (!instructions && reviewText && review) {
      // Still execute the existing summary, but never pass a partial review prompt as complete.
      if (isSupplement) return this.engine.progress.stop(record, "supplement_context_too_large");
      review = { ...review, unavailable: "input_too_large" };
      instructions = brief();
    }
    if (!instructions) return this.engine.block(record, definition, state, "step_input_too_large");
    const taskInstructions = instructions;
    const task = transaction(service.deps.db, () => {
      assertPlanWorkplace(service, record.id);
      signal.throwIfAborted();
      service.active(record.groupId, bot.id, group.conversationId);
      const active = repo.get(record.id);
      if (!active || !["running", "waiting"].includes(active.status)) return undefined;
      if (workflow.source.kind === "dynamic") {
        // A pending replan owns the graph; user dispositions clear it first.
        if (progressOf(active).requested) return undefined;
        const limit = this.engine.progress.hardLimit(active, true);
        if (limit) {
          this.engine.progress.stop(active, limit);
          return undefined;
        }
      }
      const latest = repo.steps(record.id).find((item) => item.stepId === state.stepId);
      // Only the held steps and their downstream wait for the plan's choice card.
      if (
        workflow.source.kind === "dynamic" &&
        heldSteps(workflow.contract.steps, progressOf(active).hold).has(definition.id)
      )
        return undefined;
      if (latest?.status !== "ready" || !service.interactive || service.pausedFor(record.groupId))
        return undefined;
      if (interruption === "wake") {
        const saved = progressOf(active).resumed?.[definition.id];
        if (
          saved?.reason !== "wake" ||
          saved.runId !== latest.executionRunId ||
          saved.attempt !== latest.attempt ||
          latest.ownerBotId !== bot.id ||
          new PowerEventsRepo(service.deps.db).contextBefore(new Date().toISOString()).state ===
            "suspended"
        )
          return undefined;
      }
      if (review && isSummary) this.engine.progress.save(active, { ...progressOf(active), review });
      if (marker) {
        // Whatever run this dispatch starts consumes the continue; a later one starts fresh.
        const current = progressOf(repo.get(record.id) ?? active);
        const { [definition.id]: _consumed, ...rest } = current.resumed ?? {};
        this.engine.progress.save(active, {
          ...current,
          resumed: Object.keys(rest).length ? rest : undefined,
        });
      }
      if (narrower) {
        // This attempt carries the narrower brief; a later attempt starts plain.
        const current = progressOf(repo.get(record.id) ?? active);
        const { [definition.id]: _consumed, ...rest } = current.contextFull ?? {};
        this.engine.progress.save(active, {
          ...current,
          contextFull: Object.keys(rest).length ? rest : undefined,
        });
      }
      const created = service.tasks.create({
        groupId: group.id,
        assigneeBotId: bot.id,
        title: definition.title,
        instructions: taskInstructions,
        createdByBotId: group.coordinatorBotId,
        // The member's prepare decides the actual workspace (or takes turns, with the reason).
        executionMode: ownFolder ? "parallel" : "serial",
      });
      // A retry dispatch creates a fresh task row for the same step and assignee.
      const saved =
        sameOwner && previousTaskId ? service.tasks.get(previousTaskId)?.modelOverride : undefined;
      const currentRoute =
        sameOwner && previousTask
          ? routes.get(previousTask.threadConversationId, `task:${previousTask.id}`)
          : route;
      if (currentRoute) {
        service.tasks.setTaskModel(created.id, currentRoute.model);
        routes.set(created.threadConversationId, `task:${created.id}`, currentRoute);
      } else if (saved) service.tasks.setTaskModel(created.id, saved);
      service.cycles.bind(created.id, record.cycleId, record.sourceMessageId, record.id);
      const bound = service.tasks.bindUserSource(created.id, record.sourceMessageId);
      // The kept workspace belongs to the new task from here; if it changed since the check,
      // nothing is created and the dispatch retries (its check then starts the step fresh).
      if (
        kept &&
        previousTaskId &&
        !service.memberWorktrees.adoptStep(previousTaskId, created.id, kept)
      )
        throw new RpcError(RpcErrorCodes.busy, "group_workspace_changed");
      service.handoffs.repo.create({
        taskId: created.id,
        spec,
        pipeline: null,
        baseFolder: workflow.folder,
      });
      const message = new MessagesRepo(service.deps.db).create({
        conversationId: created.threadConversationId,
        botId: group.coordinatorBotId,
        role: "assistant",
        content: taskInstructions,
        status: "done",
      });
      const coordinatorName = new BotsRepo(service.deps.db).get(group.coordinatorBotId)?.name;
      const input: QueueInput = {
        bot,
        conversationId: created.threadConversationId,
        groupId: group.id,
        threadId: created.threadConversationId,
        taskId: created.id,
        userMessageId: message.id,
        cycleId: record.cycleId,
        automatic: true,
        kind: "group_task",
        origin: {
          origin: "bot",
          originBotId: group.coordinatorBotId,
          ...(coordinatorName ? { originLabel: coordinatorName } : {}),
        },
        ancestry: [group.coordinatorBotId],
        triggerKey: stepTrigger(service, record.id, definition.id, latest),
        ...(repo.get(record.id)?.budgetRootRunId
          ? { budgetRootRunId: repo.get(record.id)?.budgetRootRunId as string }
          : {}),
        budgetWorkflow: workflow,
        enforceBudgetCost: true,
        ...(afterRunId ? { afterRunId } : {}),
        ...(memberWorkflow ? { workflow: memberWorkflow } : {}),
        ...(imageGeneration ? { imageGeneration } : {}),
        text: taskInstructions,
      };
      const queued = service.deps.chat.queue.insert(input);
      const root = repo.setBudgetRoot(record.id, queued.id);
      if (!root) throw new RpcError(RpcErrorCodes.internal, "group_budget_root_missing");
      // Initialize before publishing any member: whichever queued member starts first cannot
      // replace the user-confirmed whole-plan cap with its own conversation/skill limits.
      service.deps.local.budgets.repo.ensure(
        root,
        workflowLimits(
          service.deps.local.execution.get({
            botId: record.initiatorBotId,
            conversationId: group.conversationId,
          }).limits,
          workflow,
          true,
        ),
      );
      repo.updateStep(record.id, definition.id, {
        status: "running",
        taskId: created.id,
        executionRunId: queued.id,
      });
      this.engine.audit(
        record,
        "group.workflow.step_dispatched",
        "Group workflow step dispatched / 群工作流步骤已派发",
        {
          actor: "system",
          stepId: definition.id,
          attempt: state.attempt,
          taskId: bound.id,
          childRunId: queued.id,
          targetBotId: bot.id,
        },
      );
      return { task: bound, queued, input };
    });
    if (!task) return;
    service.deps.chat.queue.publish(task.queued, task.input);
    service.taskChanged(task.task);
    this.engine.announce(record);
    if (continued || contextResume)
      service.deps.logger.info(
        JSON.stringify({
          module: "group-workflow",
          event: "step_continued",
          workflowRunId: record.id,
          stepId: definition.id,
          workspace: kept ? "kept" : lost ? "lost" : "none",
        }),
      );
    if (summary)
      service.deps.logger.info(
        JSON.stringify({
          module: "group-workflow",
          event: "step_resume_summary",
          workflowRunId: record.id,
          stepId: definition.id,
          ...resumeSummaryCounts(summary),
        }),
      );
    // Only needed by the step's merge, long after its run started.
    if (kept && previousTaskId)
      await service.memberWorktrees.adoptedStep(previousTaskId, task.task.id);
  }

  /** Auxiliary context: a failure leaves the rerun's brief without it, never the step blocked. */
  private async resumeSummary(
    marker: { runId: string; pausedAt?: string; continuedAt?: string },
    cwd: string,
    previousTaskId: string | null | undefined,
    shared: boolean,
    access: ReturnType<typeof workspaceFiles>,
    signal: AbortSignal,
  ) {
    const { service } = this.engine;
    try {
      const isolated = previousTaskId
        ? service.memberWorktrees.isolated(previousTaskId)
        : undefined;
      return await resumeSummary(
        service,
        {
          runId: marker.runId,
          ...(marker.pausedAt ? { pausedAt: marker.pausedAt } : {}),
          ...(marker.continuedAt ? { continuedAt: marker.continuedAt } : {}),
          cwd,
          ...(isolated?.primary === cwd ? { isolated } : {}),
          paths: access.paths,
          scanShared: shared && !access.remote,
        },
        signal,
      );
    } catch (error) {
      if (signal.aborted) throw error;
      service.deps.logger.warn(
        JSON.stringify({
          module: "group-workflow",
          event: "step_resume_summary_failed",
          code: error instanceof RpcError ? error.message : "internal",
        }),
      );
      return undefined;
    }
  }

  private async discard(taskId: string) {
    const { service } = this.engine;
    try {
      await service.memberWorktrees.discardStep(taskId, service.signal);
    } catch {
      // The periodic sweep retries; a leftover workspace never blocks the new attempt.
    }
  }

  private retryDispatch(
    record: GroupWorkflowRunRecord,
    definition: WorkflowStep,
    state: GroupWorkflowStepRecord,
  ) {
    const key = `${record.id}:${definition.id}`;
    const attempt = (this.capacityRetries.get(key) ?? 0) + 1;
    this.capacityRetries.set(key, attempt);
    if (attempt > CAPACITY_RETRIES) {
      this.clearRetry(record.id, definition.id);
      this.engine.block(record, definition, state, "queue_capacity");
      return;
    }
    if (this.retryTimers.has(key)) return;
    const timer = setTimeout(
      () => {
        this.retryTimers.delete(key);
        this.engine.schedule(record.id);
      },
      Math.min(5_000, CAPACITY_RETRY_MS * 2 ** (attempt - 1)),
    );
    timer.unref();
    this.retryTimers.set(key, timer);
  }

  private clearRetry(workflowRunId: string, stepId: string) {
    const key = `${workflowRunId}:${stepId}`;
    const timer = this.retryTimers.get(key);
    if (timer) clearTimeout(timer);
    this.retryTimers.delete(key);
    this.capacityRetries.delete(key);
  }

  private wakeRetries(workflowRunId: string) {
    for (const [key, timer] of this.retryTimers) {
      if (!key.startsWith(`${workflowRunId}:`)) continue;
      clearTimeout(timer);
      this.retryTimers.delete(key);
    }
    this.engine.schedule(workflowRunId);
  }

  stop() {
    this.unsubscribeAvailable();
    for (const timer of this.retryTimers.values()) clearTimeout(timer);
    this.retryTimers.clear();
    this.capacityRetries.clear();
  }
}

const STOPPED_COMMANDS = new Set(["run_command", "write_stdin"]);
export function settleStoppedCommands(service: GroupService, runId: string) {
  const repo = service.deps.local.toolJournal.repo;
  for (const entry of repo.uncertain(runId))
    if (STOPPED_COMMANDS.has(entry.tool))
      repo.finish(entry.id, "failed", { digest: null, summary: "stopped by the group pause" });
}
