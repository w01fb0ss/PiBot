// Draft-topic YOLO scope lookup and atomic enablement at conversation creation.
import {
  type ConversationYolo,
  type ConversationYoloState,
  type DraftTopicOptions,
  type KernelMethodParams,
  RpcError,
  RpcErrorCodes,
  type Settings,
} from "@pibot/protocol-base";
import { BotsRepo, ConversationYoloRepo, GroupsRepo, SettingsRepo } from "@pibot/storage";
import type { LocalService } from "../local-service.ts";
import { abortable } from "./abort.ts";
import { auditText } from "./audit-fields.ts";
import { isolationView } from "./isolation-view.ts";

export interface DraftYoloCommit {
  state: ConversationYoloState;
  updatedSettings?: Settings;
}

/**
 * Validates draft YOLO options before starting any conversation-creation transaction so
 * unsupported platform requests fail fast without partial state.
 */
export function assertDraftYoloSupported(
  local: LocalService | undefined,
  draftOptions: DraftTopicOptions | undefined,
) {
  if (!draftOptions?.yolo) return;
  if (!local) throw new RpcError(-32001, "Yolo service unavailable");
  if (draftOptions.windowsYoloAcknowledged && local.deps.platform !== "win32")
    throw new RpcError(RpcErrorCodes.unsupported, "windows_yolo_unavailable");
}

/**
 * Reads the command-isolation and Windows consent scope for a draft topic before a conversation
 * row exists, matching `conversations.yolo.get` so the existing confirmation flow works unchanged.
 */
export async function draftYoloScope(
  local: LocalService,
  params: KernelMethodParams["conversations.yolo.draftScope"],
  requestSignal?: AbortSignal,
): Promise<ConversationYolo> {
  const { db, platform, logger } = local.deps;
  let executionLocation: { target: string } | undefined;
  if (params.botId) {
    const bot = new BotsRepo(db).get(params.botId);
    if (!bot || bot.archivedAt) throw new RpcError(RpcErrorCodes.invalidParams, "yolo_unavailable");
    const folderId = params.workplace?.primary;
    if (folderId && folderId !== "home") {
      const location = local.workplaces.repo
        .folders(params.botId, [folderId])
        .get(folderId)?.location;
      if (location) executionLocation = { target: location };
    }
  } else if (params.groupId) {
    const group = new GroupsRepo(db).get(params.groupId);
    if (!group || group.archivedAt)
      throw new RpcError(RpcErrorCodes.invalidParams, "yolo_unavailable");
    if (params.location) executionLocation = { target: params.location };
  } else {
    throw new RpcError(RpcErrorCodes.invalidParams, "yolo_unavailable");
  }

  const signal = AbortSignal.any([
    local.shutdown.signal,
    AbortSignal.timeout(20_000),
    ...(requestSignal ? [requestSignal] : []),
  ]);
  let isolation: ConversationYolo["isolation"];
  try {
    const target = local.targetFor(executionLocation);
    const viewed = isolationView(await abortable(target.isolationStatus(signal), signal));
    isolation =
      viewed.reason === "windows_unisolated"
        ? {
            ...viewed,
            windowsYoloConsent: new SettingsRepo(db).get().yoloUnisolatedCommands === true,
          }
        : viewed;
  } catch (error) {
    if (local.shutdown.signal.aborted) throw new RpcError(RpcErrorCodes.closed, "Brain stopping");
    const offline = error instanceof RpcError && error.message === "runner_target_offline";
    logger[offline ? "info" : "warn"](
      JSON.stringify({
        module: "yolo",
        event: "draft_isolation_unknown",
        reason: offline
          ? "runner_offline"
          : error instanceof RpcError
            ? error.message.slice(0, 64)
            : error instanceof Error
              ? error.name
              : "unknown",
      }),
    );
    isolation = { available: false, reason: offline ? "runner_offline" : "isolation_unknown" };
  }

  const state: ConversationYoloState = {
    conversationId: params.draftId,
    enabled: false,
    enabledAt: null,
  };
  if (isolation.available || isolation.reason !== "windows_unisolated")
    return { ...state, isolation };
  const consented = new SettingsRepo(db).get().yoloUnisolatedCommands === true;
  return {
    ...state,
    isolation,
    windowsDirectRun: consented
      ? "consented"
      : platform === "win32"
        ? "needs_consent"
        : "unavailable",
  };
}

/**
 * Enables YOLO on a newly created conversation inside the caller's SQLite transaction,
 * writing the exact `yolo.changed` audit entry (and Windows consent audit if newly acknowledged).
 */
export function enableDraftConversationYolo(
  local: LocalService,
  conversationId: string,
  windowsAcknowledged: boolean,
): DraftYoloCommit {
  const { db, platform, redactor } = local.deps;
  if (windowsAcknowledged && platform !== "win32")
    throw new RpcError(RpcErrorCodes.unsupported, "windows_yolo_unavailable");
  const repo = new ConversationYoloRepo(db);
  const conversation = repo.switchable(conversationId);
  if (!conversation) throw new RpcError(RpcErrorCodes.invalidParams, "yolo_unavailable");
  const group = conversation.groupId ? new GroupsRepo(db).get(conversation.groupId) : undefined;
  const botId = conversation.botId ?? group?.coordinatorBotId;
  if (!botId) throw new RpcError(RpcErrorCodes.invalidParams, "yolo_unavailable");

  let updatedSettings: Settings | undefined;
  if (windowsAcknowledged) {
    const settings = new SettingsRepo(db);
    if (settings.get().yoloUnisolatedCommands !== true) {
      const mainBotId = new BotsRepo(db).getMain()?.id;
      if (!mainBotId) throw new RpcError(RpcErrorCodes.internal, "main_bot_unavailable");
      const consentAudit = local.approvals.audit.append({
        botId: mainBotId,
        kind: "yolo.changed",
        summary: "YOLO unisolated commands on",
        detail: {
          actor: "user",
          reasonCode: "yolo_unisolated_commands_on",
        },
      });
      updatedSettings = settings.set({
        yoloUnisolatedCommands: true,
        yoloUnisolatedCommandsAt: consentAudit.at,
      });
    }
  }

  const state = repo.set(conversation.id, true);
  local.approvals.audit.append({
    botId,
    kind: "yolo.changed",
    summary: "YOLO turned on / 已开启 YOLO",
    detail: {
      actor: "user",
      reasonCode: "yolo_on",
      target: conversation.id,
      ...(group
        ? { groupId: group.id, groupName: auditText(group.name, redactor) }
        : { botName: auditText(new BotsRepo(db).get(botId)?.name ?? "Bot", redactor) }),
    },
  });
  return { state, updatedSettings };
}
