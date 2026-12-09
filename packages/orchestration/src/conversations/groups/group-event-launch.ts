import type { QueueInput } from "@pibot/brain/orchestration-kit";
import {
  abortable,
  groupApprovalResume,
  quotedPrompt,
  restoreWorkflow,
  validateImageInputs,
} from "@pibot/brain/orchestration-kit";
import {
  type Group,
  type GroupTask,
  ImageGenerationOptionsSchema,
  MessageQuoteSchema,
  RpcError,
  type Run,
  UserQuestionPauseSchema,
} from "@pibot/protocol-base";
import { BotsRepo, type GroupEvent, MessagesRepo, RunRecoveryRepo } from "@pibot/storage";
import { z } from "zod";
import { groupCompletionFacts } from "./group-completion-facts.ts";
import { replyText } from "./group-continuation.ts";
import { signOffText } from "./group-handoff-text.ts";
import { planLimitChoiceText } from "./group-plan-limit-choice.ts";
import type { GroupService } from "./group-service.ts";
import { stepAnswerText } from "./group-step-question.ts";
import { workflowOf } from "./group-workflow-snapshot.ts";

const launchSchema = z.object({
  source: z.union([
    z.object({ text: z.string() }),
    z.object({ replyRunId: z.string() }),
    z.object({ completionTaskId: z.string(), signOff: z.boolean() }),
    z.object({ userMessage: z.literal(true) }),
    z.object({ questionPlanId: z.string() }),
    z.object({ approvalId: z.string() }),
    z.object({ planLimitMessageId: z.string() }),
    z.object({
      questionReplyId: z.string(),
      note: z.string().optional(),
      attachmentIds: z.array(z.string()).max(5).optional(),
    }),
  ]),
  userInitiated: z.boolean().optional(),
  enforceBudgetCost: z.boolean().optional(),
  replyToRunId: z.string().optional(),
  imageGeneration: ImageGenerationOptionsSchema.optional(),
});
export type LaunchSource = z.infer<typeof launchSchema>["source"];

export async function republishGroupEvent(
  service: GroupService,
  event: GroupEvent,
  run: Run,
  group: Group,
  signal: AbortSignal,
) {
  const queue = service.deps.chat.queue;
  const bot = new BotsRepo(service.deps.db).get(run.botId);
  if (!bot || bot.archivedAt || !event.launch) {
    queue.abandon(run, { groupId: group.id }, "restart");
    return;
  }
  const launch = launchSchema.parse(JSON.parse(event.launch));
  const recovery = new RunRecoveryRepo(service.deps.db).get(run.id);
  const workflow = recovery?.workflow
    ? await abortable(
        restoreWorkflow(service.deps.local.skills, bot.id, group.id, recovery.workflow),
        AbortSignal.any([signal, service.signal, AbortSignal.timeout(10_000)]),
      )
    : undefined;
  if (signal.aborted || service.signal.aborted || !service.interactive) return;
  if (
    service.cycles.get(group.id).cycleId !== event.cycleId ||
    service.pausedFor(group.id) ||
    service.changing(group.id)
  )
    return;
  const plan =
    "questionPlanId" in launch.source
      ? service.workflows.repo.get(launch.source.questionPlanId)
      : undefined;
  const approval =
    "approvalId" in launch.source
      ? groupApprovalResume(service, launch.source.approvalId, run)
      : undefined;
  let text =
    "approvalId" in launch.source ? approval?.text : launchText(service, run, launch.source);
  if (
    (recovery?.workflow && !workflow) ||
    ("questionPlanId" in launch.source && !plan) ||
    text === undefined
  ) {
    queue.abandon(run, { groupId: group.id }, "restart");
    return;
  }
  let images: QueueInput["images"];
  const attachments = "questionReplyId" in launch.source ? launch.source.attachmentIds : undefined;
  if (attachments?.length) {
    const readSignal = AbortSignal.any([signal, service.signal, AbortSignal.timeout(25_000)]);
    try {
      if (!run.userMessageId) throw new RpcError(-32602, "decision_message_unavailable");
      const selection = await service.model(bot.id, readSignal, undefined, {
        groupId: group.id,
        conversationId: run.conversationId,
        taskId: run.taskId,
      });
      const restored = await service.deps.chat.attachments.restoreGroupImages(
        { groupId: group.id, botId: bot.id, messageId: run.userMessageId },
        attachments,
        selection.model,
        readSignal,
      );
      await validateImageInputs(
        service.deps.agent,
        selection.effective ?? selection.bot,
        { items: [], images: restored.images },
        readSignal,
        service.deps.local.imageProvider,
      );
      images = restored.images;
      text = service.deps.redactor.redact([text, restored.text].filter(Boolean).join("\n\n"));
    } catch (error) {
      if (readSignal.aborted) throw error;
      queue.abandon(run, { groupId: group.id }, "restart");
      return;
    }
  }
  if (
    signal.aborted ||
    service.signal.aborted ||
    !service.interactive ||
    service.cycles.get(group.id).cycleId !== event.cycleId ||
    service.pausedFor(group.id) ||
    service.changing(group.id)
  )
    return;
  queue.capacity([bot.id]);
  queue.publish(run, {
    bot,
    conversationId: run.conversationId,
    groupId: group.id,
    ...(run.conversationId !== group.conversationId ? { threadId: run.conversationId } : {}),
    cycleId: event.cycleId,
    taskId: run.taskId ?? undefined,
    userMessageId: run.userMessageId ?? undefined,
    parentRunId: run.parentRunId ?? undefined,
    afterRunId: run.afterRunId ?? undefined,
    kind: run.kind,
    automatic: run.automatic,
    ancestry: run.ancestry,
    triggerKey: run.triggerKey ?? undefined,
    budgetRootRunId: recovery?.rootRunId ?? undefined,
    ...(plan ? { budgetWorkflow: workflowOf(plan) } : {}),
    enforceBudgetCost: launch.enforceBudgetCost,
    ...(approval && recovery?.resumedFrom ? service.planStepRetryInput(recovery.resumedFrom) : {}),
    ...(approval ? { resume: approval.resume } : {}),
    workflow,
    userInitiated: launch.userInitiated,
    replyToRunId: launch.replyToRunId,
    imageGeneration: launch.imageGeneration,
    text,
    images,
  });
}

export function groupEventRecoveryText(service: GroupService, event: GroupEvent, run: Run) {
  if (!event.launch || !run.groupId || service.cycles.get(run.groupId).cycleId !== event.cycleId)
    return;
  return launchText(service, run, launchSchema.parse(JSON.parse(event.launch)).source);
}

export function eventLaunchJson(
  input: Pick<
    QueueInput,
    "userInitiated" | "enforceBudgetCost" | "replyToRunId" | "imageGeneration"
  >,
  source: LaunchSource,
) {
  return JSON.stringify(
    launchSchema.parse({
      source,
      userInitiated: input.userInitiated,
      enforceBudgetCost: input.enforceBudgetCost,
      replyToRunId: input.replyToRunId,
      imageGeneration: input.imageGeneration,
    }),
  );
}

function launchText(service: GroupService, run: Run, source: LaunchSource) {
  if ("text" in source) return source.text;
  if ("approvalId" in source) return groupApprovalResume(service, source.approvalId, run)?.text;
  if ("completionTaskId" in source) {
    const task = service.tasks.get(source.completionTaskId);
    if (!task) return;
    const signOff = source.signOff ? service.handoffs.repo.get(task.id) : undefined;
    if (source.signOff && !signOff) return;
    return completionText(
      service,
      task,
      run.parentRunId ? service.runs.get(run.parentRunId) : undefined,
      signOff ? signOffText(signOff, service.handoffs.language()) : "",
    );
  }
  if ("replyRunId" in source) {
    const reply = service.runs.get(source.replyRunId);
    return reply ? replyText(service, reply) : undefined;
  }
  if ("planLimitMessageId" in source) {
    const usage = new MessagesRepo(service.deps.db).get(source.planLimitMessageId)?.usage;
    if (!usage || typeof usage !== "object" || Array.isArray(usage)) return;
    const answer = UserQuestionPauseSchema.safeParse(usage.executionPause).data?.answer;
    if (answer?.optionId === "extend" || answer?.optionId === "solo")
      return planLimitChoiceText(answer.text, answer.optionId);
    return;
  }
  const user = run.userMessageId
    ? new MessagesRepo(service.deps.db).get(run.userMessageId)
    : undefined;
  if (!user) return;
  if ("userMessage" in source) return user.content;
  if ("questionPlanId" in source) {
    const task = run.taskId ? service.tasks.get(run.taskId) : undefined;
    return task ? stepAnswerText(service, task.instructions, user.content) : undefined;
  }
  if (!run.groupId) return;
  const usage = user.usage;
  const quote =
    usage && typeof usage === "object" && !Array.isArray(usage)
      ? MessageQuoteSchema.safeParse(usage.messageQuote).data
      : undefined;
  if (!quote || quote.messageId !== source.questionReplyId) return;
  return service.deps.redactor.redact(
    [source.note, quotedPrompt(user.content, quote)].filter(Boolean).join("\n\n"),
  );
}

export function completionText(
  service: GroupService,
  task: GroupTask,
  finished: Run | undefined,
  signOff: string,
) {
  const name = new BotsRepo(service.deps.db).get(task.assigneeBotId)?.name ?? task.assigneeBotId;
  // Older completions have no display message; never claim a historical result was posted.
  const workspace = service.memberWorktrees.workspace(task.id);
  const integrationNote =
    workspace?.state === "awaiting_integration" ||
    workspace?.state === "conflict" ||
    workspace?.state === "interrupted"
      ? "并行任务成果保留在独立工作区，尚未合入；统筹审阅后可用 finish_task(taskId,integrate=true) 发起合入审批，不能提前宣称代码已集成。 / Parallel task outputs remain isolated. The coordinator should review and use finish_task(taskId,integrate=true) to request integration under approval policy; do not claim integration prematurely."
      : "";
  const notice = new MessagesRepo(service.deps.db).hasTaskResult(task.id)
    ? `${name} 的任务结果已经以该成员自己的名义显示在群里 / The member's result is already posted in the group under their own name.`
    : `${name} 的旧任务已完成，结果可在任务线程查看 / The member's legacy task is complete; view its result in the task thread.`;
  const completion = groupCompletionFacts(service, task, finished);
  return service.deps.redactor.redact(
    `${notice}\n${integrationNote}\nTask / 任务: ${task.title}\nStatus / 状态: ${task.summary ?? ""}\n${completion ? `${completion}\n` : ""}${signOff ? `${signOff}\n` : ""}不要逐字转述成员已发的内容；只在需要时汇总、追问或安排下一步 / Do not repeat the member's posted content verbatim; summarize, ask follow-up questions or arrange next steps only when needed.`,
  );
}
