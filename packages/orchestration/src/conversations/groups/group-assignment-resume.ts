import type { QueueInput } from "@pibot/brain/orchestration-kit";
import { collaborationAuditFields } from "@pibot/brain/orchestration-kit";
import type { Group, GroupTask, Run } from "@pibot/protocol-base";
import { BotsRepo, transaction } from "@pibot/storage";
import { handoffBrief } from "./group-handoff-text.ts";
import type { GroupService } from "./group-service.ts";
import { settleStoppedCommands } from "./group-workflow-dispatch.ts";
import { groupWorkflowBriefPrompts } from "./prompts/group-workflow-brief.ts";

export interface ResumedAssignment {
  taskId: string;
  runId: string;
  title: string;
}

function pausedByGroup(service: GroupService, run: Run): boolean {
  return (
    run.status === "aborted" &&
    (service.runs.stopCause(run.id)?.code === "group_paused" || run.stopReason === "group_paused")
  );
}

function listOpenTasks(service: GroupService, groupId: string): GroupTask[] {
  const tasks: GroupTask[] = [];
  let before: string | undefined;
  for (;;) {
    const page = service.tasks.list(groupId, { before, limit: 200 }, "open");
    tasks.push(...page);
    if (page.length < 200) break;
    before = page.at(-1)?.id;
  }
  // `list` returns newest first; reverse so resume queues and announces in assignment order.
  return tasks.reverse();
}

/**
 * Re-queues open lightweight `assign_task` assignments in the current cycle whose latest member
 * run was cancelled by the group pause (`group_paused`). Reuses the same task, assignee and
 * thread without spending an extra automatic round or touching `group_plan` workflow steps.
 */
export function resumePausedAssignments(service: GroupService, group: Group): ResumedAssignment[] {
  if (!service.interactive || service.signal.aborted || service.changing(group.id)) return [];
  const current = service.groups.get(group.id);
  if (!current || current.archivedAt || current.paused) return [];
  const cycle = service.cycles.get(group.id);
  if (!cycle.cycleId || cycle.limited) return [];
  const cycleId = cycle.cycleId;
  const bots = new BotsRepo(service.deps.db);
  const language = service.deps.chat.currentLanguage();
  const coordinatorName = bots.get(current.coordinatorBotId)?.name;
  const resumed: ResumedAssignment[] = [];

  for (const task of listOpenTasks(service, group.id)) {
    // Group plan steps have their own resume path in GroupWorkflowPause.
    if (service.workflows.repo.byTask(task.id)) continue;
    const handoff = service.handoffs.repo.get(task.id);
    if (handoff?.spec.workflowStep) continue;
    if (service.completion.blocks(task.id)) continue;

    const origin = service.cycles.origin(task.id);
    if (!origin || origin.cycleId !== cycleId || origin.wakeClaimed || origin.finishedRunId)
      continue;

    const latest = service.runs.latestForTask(task.id, group.id, task.assigneeBotId);
    if (
      !latest?.automatic ||
      latest.cycleId !== cycleId ||
      latest.conversationId !== task.threadConversationId ||
      !pausedByGroup(service, latest) ||
      service.runs.hasActiveForTask(task.id, latest.id)
    )
      continue;

    if (!current.members.some((member) => member.botId === task.assigneeBotId)) continue;
    const assignee = bots.get(task.assigneeBotId);
    if (!assignee || assignee.archivedAt) continue;
    if (
      assignee.kind === "agent" &&
      service.deps.local.externalAgentProvider?.stepReadiness?.(assignee.id) !== "ok"
    )
      continue;

    // Keyed to the exact paused run so duplicate/rapid resumes never double-queue, while a later
    // pause of the resumed run gets a fresh key on the next resume.
    const triggerKey = `group-assignment-resume:${task.id}:${latest.id}`;
    if (service.runs.trigger(triggerKey)) continue;

    try {
      service.deps.chat.queue.capacity([assignee.id]);
    } catch {
      // A full queue for this member leaves the task paused; the user can continue again later.
      continue;
    }

    const brief = handoff ? handoffBrief(handoff.spec, handoff.baseFolder, language) : "";
    const text = service.deps.redactor.redact(
      [task.instructions, brief, groupWorkflowBriefPrompts.resumed].filter(Boolean).join("\n\n"),
    );
    const input: QueueInput = {
      bot: assignee,
      conversationId: task.threadConversationId,
      groupId: current.id,
      threadId: task.threadConversationId,
      taskId: task.id,
      userMessageId: latest.userMessageId ?? undefined,
      cycleId,
      automatic: true,
      kind: "group_task",
      origin: {
        origin: "bot",
        originBotId: current.coordinatorBotId,
        ...(coordinatorName ? { originLabel: coordinatorName } : {}),
      },
      parentRunId: latest.parentRunId ?? undefined,
      ancestry: latest.ancestry,
      triggerKey,
      text,
    };

    const queued = transaction(service.deps.db, () => {
      const liveGroup = service.groups.get(group.id);
      const liveCycle = service.cycles.get(group.id);
      const liveTask = service.tasks.get(task.id);
      const liveOrigin = service.cycles.origin(task.id);
      if (
        !liveGroup ||
        liveGroup.archivedAt ||
        liveGroup.paused ||
        liveCycle.cycleId !== cycleId ||
        liveCycle.limited ||
        liveTask?.status !== "open" ||
        !liveOrigin ||
        liveOrigin.cycleId !== cycleId ||
        liveOrigin.wakeClaimed ||
        liveOrigin.finishedRunId ||
        service.workflows.repo.byTask(task.id) ||
        service.handoffs.repo.get(task.id)?.spec.workflowStep ||
        service.runs.trigger(triggerKey) ||
        service.runs.hasActiveForTask(task.id, latest.id)
      )
        return undefined;
      const currentLatest = service.runs.latestForTask(task.id, group.id, task.assigneeBotId);
      if (
        !currentLatest ||
        currentLatest.id !== latest.id ||
        !pausedByGroup(service, currentLatest)
      )
        return undefined;
      try {
        service.deps.chat.queue.capacity([assignee.id]);
      } catch {
        // Same as above, re-checked inside the transaction: the task simply stays paused.
        return undefined;
      }
      // Clear commands left uncertain when the pause stopped the previous run so the resumed turn
      // can re-run them under normal policy instead of hitting a duplicate-command refusal.
      settleStoppedCommands(service, latest.id);
      // Do not consume another automatic round: the original assign_task dispatch already counted one.
      const record = service.deps.chat.queue.insert(input);
      service.deps.local.approvals.audit.append({
        botId: current.coordinatorBotId,
        runId: record.id,
        kind: "collaboration.queued",
        summary: "Group assignment resumed after pause / 群继续，成员任务接着做",
        detail: {
          ...collaborationAuditFields({
            action: "assign",
            botName: coordinatorName,
            targetBotName: assignee.name,
            taskTitle: liveTask.title,
            actor: "user",
            redactor: service.deps.redactor,
          }),
          groupId: current.id,
          taskId: liveTask.id,
          targetBotId: assignee.id,
          childRunId: record.id,
          reasonCode: "group_resumed",
        },
      });
      return { record, task: liveTask };
    });
    if (!queued) continue;
    service.deps.chat.queue.publish(queued.record, input);
    const updatedTask = service.tasks.get(task.id) ?? queued.task;
    service.taskChanged(updatedTask);
    resumed.push({ taskId: updatedTask.id, runId: queued.record.id, title: updatedTask.title });
  }

  if (resumed.length) service.changed(group.id, "updated");
  return resumed;
}
