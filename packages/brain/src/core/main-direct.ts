import { BotsRepo, ConversationsRepo, MessagesRepo, RunsRepo } from "@pibot/storage";
import type { LocalService } from "../local-service.ts";
import { externalRequest } from "./external-request.ts";
import type { ToolRunContext } from "./local-types.ts";

/** Native Pi management cannot be triggered by a forwarded, dispatched or synthetic message. */
export function mainDirectRun(local: LocalService, context: ToolRunContext): boolean {
  if (!mainDirectTopic(local, context)) return false;
  const usage = ownUserTurnUsage(local, context);
  const origin = usage?.inputOrigin;
  // The owner in a messaging app directs Pi like on the phone; people they authorized do not.
  const channel = usage?.channel as { role?: unknown } | undefined;
  return (
    origin === "user" || origin === "phone" || (origin === "channel" && channel?.role === "owner")
  );
}

export function isAcpCreationTool(tool: string): boolean {
  return tool === "bot_manage" || tool === "group_manage";
}

/** The kernel, not the model, supplies ACP provenance. Native turns in an ACP topic do not qualify. */
export function mainAcpCreationRun(
  local: LocalService,
  context: ToolRunContext,
  tool: string,
  input: Record<string, unknown>,
): boolean {
  return (
    isAcpCreationTool(tool) &&
    input.action === "create" &&
    isOwnVisibleMainTopic(local, context) &&
    ownUserTurnUsage(local, context)?.inputOrigin === "acp"
  );
}

function ownUserTurnUsage(
  local: LocalService,
  context: ToolRunContext,
): Record<string, unknown> | undefined {
  const { db } = local.deps;
  const run = new RunsRepo(db).get(context.runId);
  if (
    !run ||
    run.botId !== context.botId ||
    run.groupId ||
    run.kind !== "chat" ||
    !run.userMessageId
  )
    return undefined;
  const message = new MessagesRepo(db).get(run.userMessageId);
  const usage = message?.usage;
  if (
    message?.role !== "user" ||
    message.conversationId !== context.conversationId ||
    !usage ||
    typeof usage !== "object" ||
    Array.isArray(usage) ||
    "forward" in usage ||
    "dispatch" in usage ||
    "systemEvent" in usage
  )
    return undefined;
  return usage as Record<string, unknown>;
}

/** The catalog is stable across turns. Policy and executors separately check the current turn. */
export function mainDirectTopic(local: LocalService, context: ToolRunContext): boolean {
  return (
    !externalRequest(local, context) &&
    isOwnVisibleMainTopic(local, context) &&
    !hasAcpMessage(local, context.conversationId)
  );
}

export function mainAcpCreationTopic(local: LocalService, context: ToolRunContext): boolean {
  return isOwnVisibleMainTopic(local, context) && hasAcpMessage(local, context.conversationId);
}

function isOwnVisibleMainTopic(local: LocalService, context: ToolRunContext): boolean {
  if (
    context.groupId ||
    context.threadId ||
    context.executionTaskId ||
    context.permissionGroupId ||
    context.routineRunId ||
    context.routineSource ||
    context.routineWorkplace ||
    context.auditSource ||
    context.delegatedHome ||
    !context.conversationId
  )
    return false;
  const { db } = local.deps;
  const bot = new BotsRepo(db).get(context.botId);
  if (!bot?.isMain || bot.kind === "agent" || bot.archivedAt) return false;
  if (local.reviews.profile(context)) return false;
  const conversations = new ConversationsRepo(db);
  const topic = conversations.get(context.conversationId);
  return topic?.kind === "dm" && topic.botId === bot.id && !conversations.isInternal(topic.id);
}

function hasAcpMessage(local: LocalService, conversationId: string | undefined): boolean {
  return (
    !!conversationId &&
    !!local.deps.db
      .prepare(
        "SELECT 1 FROM messages WHERE conversation_id=? AND json_extract(usage,'$.inputOrigin')='acp' LIMIT 1",
      )
      .get(conversationId)
  );
}
