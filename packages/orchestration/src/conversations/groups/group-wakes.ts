import type { QueueInput } from "@pibot/brain/orchestration-kit";
import { collaborationAuditFields, continuationKey } from "@pibot/brain/orchestration-kit";
import { type Group, interruptedRun, RpcError, type Run } from "@pibot/protocol-base";
import {
  BotsRepo,
  type GroupEvent,
  GroupEventsRepo,
  MessagesRepo,
  transaction,
} from "@pibot/storage";
import { continueGroup } from "./group-continuation.ts";
import {
  completionText,
  eventLaunchJson,
  groupEventRecoveryText,
  type LaunchSource,
  republishGroupEvent,
} from "./group-event-launch.ts";
import { sendBack, stopUnmet } from "./group-handoff-actions.ts";
import { handoffUnmet, lightweightHandoff } from "./group-handoff-check.ts";
import type { GroupService } from "./group-service.ts";

const deferred = new Set([
  "stopping",
  "client_offline",
  "paused",
  "group_changing",
  "queue_full",
  "checking",
  "limit",
  "workspace_integration_pending",
  "source_pending",
]);

/** Consume committed facts in order, retaining any admitted run until its durable outcome. */
export class GroupWakes {
  private closed = false;
  private readonly shutdown = new AbortController();
  private timer?: ReturnType<typeof setTimeout>;
  private interval?: ReturnType<typeof setInterval>;
  private cursor = 0;
  private scan?: Promise<void>;
  private scanRequested = false;
  private readonly blocked = new Set<string>();
  private readonly events: GroupEventsRepo;
  constructor(private readonly service: GroupService) {
    this.events = new GroupEventsRepo(service.deps.db);
  }

  pendingCompletion(taskId: string) {
    return !!this.events.get("completion", taskId);
  }

  enqueue(taskId: string): { reason: string } {
    if (!this.pendingCompletion(taskId)) return { reason: "not_completed" };
    this.schedule();
    return { reason: "pending" };
  }

  record(groupId: string, cycleId: string, kind: GroupEvent["kind"], factId: string) {
    this.events.record(groupId, cycleId, kind, factId);
  }

  admit(
    groupId: string,
    cycleId: string,
    kind: GroupEvent["kind"],
    factId: string,
    input: QueueInput,
    source?: LaunchSource,
  ) {
    this.record(groupId, cycleId, kind, factId);
    const event = this.events.get(kind, factId);
    if (!event || event.groupId !== groupId || event.cycleId !== cycleId)
      throw new Error("Group event identity changed");
    return this.insert(event.seq, input, source);
  }

  recordApproval(approvalId: string, run: Run) {
    if (!run.groupId || !run.cycleId || !this.service.deps.db.isTransaction)
      throw new Error("Group approval decision requires a transaction and cycle");
    this.events.record(run.groupId, run.cycleId, "decision", approvalId);
    const event = this.events.get("decision", approvalId);
    if (
      !event ||
      !this.events.link(event.seq, run.id, eventLaunchJson({ userInitiated: true }, { approvalId }))
    )
      throw new Error("Group approval decision already linked");
  }

  insert(seq: number, input: QueueInput, source: LaunchSource = { text: input.text }) {
    if (!this.service.deps.db.isTransaction)
      throw new Error("Group event admission requires a transaction");
    const run = this.service.deps.chat.queue.insert(input);
    const linked = this.events.link(seq, run.id, eventLaunchJson(input, source));
    if (!linked) throw new Error("Group event already linked");
    return run;
  }
  start() {
    if (this.interval || this.closed) return;
    this.interval = setInterval(() => this.schedule(), 5_000);
    this.interval.unref();
    this.schedule();
  }
  schedule() {
    if (this.closed || !this.interval || !this.service.interactive || this.timer) return;
    if (this.scan) {
      this.scanRequested = true;
      return;
    }
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.scan = this.flush().finally(() => {
        this.scan = undefined;
        if (this.cursor || this.scanRequested) {
          this.scanRequested = false;
          this.schedule();
        }
      });
    }, 0);
    this.timer.unref();
  }
  private async flush() {
    if (this.closed || !this.service.interactive) return;
    try {
      const page = this.events.page(this.cursor);
      const groups = new Map<string, GroupEvent[]>();
      for (const event of page) {
        const batch = groups.get(event.groupId);
        if (batch) batch.push(event);
        else groups.set(event.groupId, [event]);
      }
      await Promise.all([...groups.values()].map((batch) => this.consumeGroup(batch)));
      this.cursor = page.length === 50 ? (page.at(-1)?.seq ?? 0) : 0;
      if (!this.cursor) this.blocked.clear();
    } catch {
      this.cursor = 0;
      this.blocked.clear();
      this.service.deps.logger.warn("Group event scan deferred");
    }
  }

  private async consumeGroup(events: GroupEvent[]) {
    for (const event of events) {
      if (this.closed || !this.service.interactive) return;
      try {
        await this.consume(event);
      } catch (error) {
        if (!this.closed && !this.service.signal.aborted) {
          this.blocked.add(event.groupId);
          if (!(error instanceof RpcError && [-32001, -32011].includes(error.code)))
            this.service.deps.logger.warn(
              JSON.stringify({
                module: "group",
                event: "group_event_deferred",
                seq: event.seq,
                code: error instanceof RpcError ? error.code : "internal",
              }),
            );
        }
      }
    }
  }

  private async consume(event: GroupEvent) {
    const { service } = this;
    const group = service.groups.get(event.groupId);
    const run = event.runId ? service.runs.get(event.runId) : undefined;
    // A terminal failure can land after this page was read. The run's database trigger keeps
    // its event lineage out of work scans and the ordinary run controls expose recovery.
    if (run && (run.status === "error" || interruptedRun(run))) return;
    if (!group || group.archivedAt || service.cycles.get(event.groupId).cycleId !== event.cycleId) {
      if (run?.status === "queued" && !service.deps.chat.queue.owns(run.id))
        service.deps.chat.queue.abandon(run, { groupId: event.groupId }, "group_cycle_stale");
      this.events.remove(event.seq);
      return;
    }
    if (this.events.interruptedBefore(event)) this.blocked.add(group.id);
    if (event.runId) {
      if (!run || !["queued", "running", "waiting", "stopping"].includes(run.status)) {
        // The run row retains any interruption and the ordinary explicit recovery action.
        this.events.remove(event.seq);
        return;
      }
      if (run.status !== "queued" || service.deps.chat.queue.owns(run.id)) {
        if (event.kind !== "request") this.blocked.add(group.id);
        return;
      }
      // An admitted request or user answer may unblock an older waiting receipt.
      if (service.pausedFor(group.id) || service.changing(group.id)) {
        this.blocked.add(group.id);
        return;
      }
      if (this.blocked.has(group.id) && event.kind !== "request" && event.kind !== "decision")
        return;
      await republishGroupEvent(service, event, run, group, this.shutdown.signal);
      if (event.kind !== "request") this.blocked.add(group.id);
      return;
    }
    if (this.blocked.has(group.id)) return;
    if (service.pausedFor(group.id) || service.changing(group.id)) {
      this.blocked.add(group.id);
      return;
    }
    if (event.kind === "acceptance" || event.kind === "decision") {
      // Receipt settlement or the decision transaction already owns any plan state change.
      // The existing scheduler consumes the resulting durable step state.
      const plan = service.workflows.repo.activePlan(group.id, event.cycleId);
      if (plan) service.workflows.schedule(plan.id);
      this.events.remove(event.seq);
      return;
    }
    const reply = event.kind === "reply" ? service.runs.get(event.factId) : undefined;
    const outcome =
      event.kind === "completion"
        ? this.enqueueCompletion(event.factId, event.seq)
        : reply
          ? continueGroup(service, reply, event.seq)
          : { reason: "not_completed" };
    const current = this.events.get(event.kind, event.factId);
    if (current?.runId) {
      this.blocked.add(group.id);
      return;
    }
    if (outcome.reason && deferred.has(outcome.reason)) {
      // A linked request or decision can still pass this predecessor when it needs the answer.
      this.blocked.add(group.id);
    } else {
      this.events.remove(event.seq);
    }
  }

  recoveryText(run: Run) {
    const event = this.events.forRun(run.id);
    return event ? groupEventRecoveryText(this.service, event, run) : undefined;
  }

  private enqueueCompletion(taskId: string, seq: number): { runId?: string; reason?: string } {
    if (this.closed || !this.service.interactive) return { reason: "stopping" };
    const { service } = this;
    const task = service.tasks.get(taskId),
      origin = service.cycles.origin(taskId);
    if (task?.status !== "done" || !origin?.finishedRunId) return { reason: "not_completed" };
    if (service.memberWorktrees.blocksWake(task.id))
      return { reason: "workspace_integration_pending" };
    const finished = service.runs.get(origin.finishedRunId);
    const key = continuationKey(
      "task-done",
      finished ? service.deps.local.tasks.budgetRoot(finished) : origin.finishedRunId,
      task.id,
    );
    if (origin.wakeClaimed) return { runId: service.runs.trigger(key)?.id };
    if (service.changing(task.groupId)) return { reason: "group_changing" };
    let group: Group;
    try {
      group = service.active(task.groupId);
    } catch (error) {
      if (error instanceof RpcError) return { reason: "group_unavailable" };
      throw error;
    }
    if (service.cycles.get(group.id).cycleId !== origin.cycleId) return { reason: "stale" };
    if (group.paused) return { reason: "paused" };
    // A hand-off is judged by the program before the coordinator is woken.
    if (service.workflows.repo.byTask(task.id)) {
      if (finished && ["queued", "running", "waiting", "stopping"].includes(finished.status))
        return { reason: "source_pending" };
      if (finished?.status !== "done") return { reason: "source_stopped" };
    }
    const gate = service.handoffs.gate(task, origin.finishedRunId);
    if (gate.kind === "wait") return { reason: "checking" };
    if (gate.kind !== "plain" && service.workflows.handleGate(task.id, gate, origin.finishedRunId))
      return { reason: "workflow_scheduled" };
    if (service.cycles.get(group.id).limited) return { reason: "limit" };
    const facts = { ...origin, finishedRunId: origin.finishedRunId };
    if (gate.kind === "return") return sendBack(service, task, gate.record, facts, seq);
    if (gate.kind === "stop") return stopUnmet(service, task, gate.record, facts);
    try {
      service.deps.chat.queue.capacity([group.coordinatorBotId]);
    } catch (error) {
      if (error instanceof RpcError && error.code === -32011) return { reason: "queue_full" };
      throw error;
    }
    const bot = new BotsRepo(service.deps.db).get(group.coordinatorBotId);
    if (!bot || bot.archivedAt) return { reason: "coordinator_unavailable" };
    const source = new MessagesRepo(service.deps.db).get(origin.sourceMessageId);
    if (
      source?.role === "user" &&
      (source.mentions?.length ?? 0) > 1 &&
      source.mentions?.includes(bot.id) &&
      service.runs.userReply(group.id, source.id, bot.id)
    ) {
      transaction(service.deps.db, () => service.cycles.claimWake(task.id));
      return { reason: "already_answering" };
    }
    const name = new BotsRepo(service.deps.db).get(task.assigneeBotId)?.name ?? task.assigneeBotId;
    const parent = task.source?.parentTaskId
      ? service.tasks.get(task.source.parentTaskId)
      : undefined;
    const input: QueueInput = {
      ...(parent?.status === "open" &&
      parent.groupId === group.id &&
      parent.assigneeBotId === group.coordinatorBotId
        ? { taskId: parent.id }
        : {}),
      bot,
      conversationId: group.conversationId,
      groupId: group.id,
      userMessageId: origin.sourceMessageId,
      cycleId: origin.cycleId,
      automatic: true,
      kind: "wake",
      origin: {
        origin: "bot",
        originBotId: task.assigneeBotId,
        ...(name ? { originLabel: name } : {}),
      },
      parentRunId: origin.finishedRunId,
      triggerKey: key,
      // The coordinator's sign-off run continues its workflow (body, folder, delivery check).
      ...(gate.kind === "wake" && gate.workflow ? { workflow: gate.workflow } : {}),
      text: completionText(service, task, finished, gate.kind === "wake" ? gate.text : ""),
    };
    const result = transaction(service.deps.db, () =>
      service.auto(
        group.id,
        origin.cycleId,
        () => {
          service.deps.chat.queue.capacity([bot.id]);
          const record = this.insert(seq, input, {
            completionTaskId: task.id,
            signOff: gate.kind === "wake",
          });
          // If enqueue fails, both the round and claim roll back. No claim on paused/full/stale.
          if (!service.cycles.claimWake(task.id))
            throw new Error("Completion wake already claimed");
          // The sign-off run is found again by its id when it assigns the next stage.
          if (gate.kind === "wake") {
            const result = gate.record.result;
            const state =
              lightweightHandoff(gate.record) &&
              (!result ||
                result.unavailable ||
                handoffUnmet(result) ||
                !!gate.record.spec.condition)
                ? "unmet"
                : "met";
            service.handoffs.repo.setState(task.id, state, record.id);
          }
          service.deps.local.approvals.audit.append({
            botId: task.assigneeBotId,
            runId: origin.finishedRunId,
            kind: "collaboration.queued",
            summary: "Group completion wake queued / 群任务完成唤醒已排队",
            detail: {
              ...collaborationAuditFields({
                action: "completion_wake",
                botName: new BotsRepo(service.deps.db).get(task.assigneeBotId)?.name,
                targetBotName: bot.name,
                taskTitle: task.title,
                redactor: service.deps.redactor,
              }),
              groupId: group.id,
              taskId: task.id,
              targetBotId: bot.id,
              childRunId: record.id,
            },
          });
          return record;
        },
        gate.kind === "wake" ? "handoff" : "free",
      ),
    );
    if (!result.value) return { reason: result.reason };
    service.deps.chat.queue.publish(result.value, input);
    if (gate.kind === "wake") {
      service.handoffs.settled(task.id);
      const current = service.tasks.get(task.id);
      if (current) service.taskChanged(current);
    }
    return { runId: result.value.id };
  }
  async stop() {
    this.closed = true;
    this.shutdown.abort();
    clearTimeout(this.timer);
    clearInterval(this.interval);
    await this.scan;
  }
}
