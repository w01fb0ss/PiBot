import { lstat } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { inspectTrashTarget } from "@pibot/execution";
import { type AuditDetail, RpcError, RpcErrorCodes } from "@pibot/protocol-base";
import type { PreparedToolView, ToolResult, ToolRuntime } from "../runtime/tool-runtime.ts";

/**
 * Moves an approved file or directory into the OS Trash / Recycle Bin through the host port.
 * Refuses bulk dependency/build-cache directories and oversized trees so Trash stays clean.
 */
export async function trashFile(
  runtime: ToolRuntime,
  prepared: PreparedToolView,
  auditFields: AuditDetail,
  signal: AbortSignal,
  started: number,
): Promise<ToolResult> {
  const moveToTrash = runtime.trashPath;
  if (!moveToTrash)
    return {
      text: "当前环境不支持系统回收站；请勿静默永久删除，如需删除请告知用户或经确认后使用 run_command / System Trash is unavailable in this environment; do not permanently delete silently—inform the user or use run_command with confirmation if needed",
      isError: true,
    };
  const path = prepared.result.path?.path;
  if (!path)
    return {
      text: "无法确认要移到回收站的路径 / Unable to resolve the path to move to Trash",
      isError: true,
    };
  // Policy judged (and the card showed) where the path leads. A link's own name must not move the
  // file it points to.
  const requested = String(prepared.call.input.path ?? path);
  const named = /^~(?=$|[\\/])/.test(requested)
    ? join(prepared.home, requested.slice(1))
    : resolve(prepared.cwd, requested);
  const link = await lstat(named).then(
    (info) => info.isSymbolicLink(),
    // A missing path is reported by the check of the judged path below.
    () => false,
  );
  if (link)
    return {
      text: "这是一个快捷链接（符号链接），没有移到回收站，避免误删它指向的文件；请改用原文件的路径，或告诉用户手动删除链接 / This is a symbolic link; nothing was moved to Trash so the file it points to is not removed by mistake. Use the original file's path, or tell the user to delete the link",
      isError: true,
    };
  const outsideApproved =
    prepared.result.outsideWrites?.includes(path) && prepared.result.outsideWriteRoots?.length
      ? prepared.result.outsideWriteRoots
      : undefined;
  const allowedRoots =
    outsideApproved ?? (prepared.result.path?.root ? [prepared.result.path.root] : undefined);
  if (!allowedRoots?.length)
    return {
      text: "路径不在已获准的可写范围内，未移到回收站 / Path is outside the approved writable scope; nothing was moved to Trash",
      isError: true,
    };

  const inspected = await inspectTrashTarget({
    path,
    cwd: prepared.cwd,
    expectedPath: path,
    writeRoots: allowedRoots,
    denyWriteRoots: prepared.boundary?.denyWriteRoots,
    rootIdentities: prepared.boundary?.roots,
    signal,
  });
  if (!inspected.ok) {
    const safeName = runtime.redact(inspected.name);
    if (inspected.reason === "bulk_temp_directory")
      return {
        text: `「${safeName}」属于依赖或构建缓存目录，不适合移入回收站（避免塞满回收站）。普通用户文件请继续使用 trash_file；确实要清理这类依赖/缓存目录时，请改用 run_command 删除（会按命令规则确认）。 / "${safeName}" is a dependency or build-cache directory and should not be moved to Trash (to avoid filling up the Recycle Bin/Trash). Keep using trash_file for user files; use run_command (under normal confirmation) when cleaning bulk dependency or build-cache directories.`,
        isError: true,
      };
    return {
      text: `目录「${safeName}」包含超过 ${inspected.limit} 个条目，不适合移入回收站（避免塞满回收站）。普通文件或小目录请继续使用 trash_file；如果确定是可以重新生成的临时文件，请改用 run_command 删除（会按命令规则确认）；如果是用户自己的文件，不要永久删除，请用户自己在文件管理器里移到回收站。 / Directory "${safeName}" contains more than ${inspected.limit} entries and should not be moved to Trash (to avoid filling up the Recycle Bin/Trash). Keep using trash_file for ordinary files and smaller folders; use run_command (under normal confirmation) only for temporary files that can be generated again. Never permanently delete the user's own files: ask the user to move that folder to Trash in the file manager.`,
      isError: true,
    };
  }

  runtime.assertDispatch(prepared);
  signal.throwIfAborted();
  try {
    // Not cancelled once sent: the OS finishes the move anyway, and the audit must record it.
    await moveToTrash({ path: inspected.path, allowedRoots }, AbortSignal.timeout(25_000));
  } catch (error) {
    const code = error instanceof RpcError ? error.code : undefined;
    if (code === undefined || code === RpcErrorCodes.internal)
      runtime.log("warn", {
        module: "trash",
        event: "trash_failed",
        botId: runtime.context.botId,
        runId: runtime.context.runId,
        code: code ?? "error",
      });
    return {
      text:
        code === RpcErrorCodes.unsupported
          ? "系统回收站当前不可用（可能是该磁盘不支持回收站或无桌面回收站服务）；未执行永久删除 / System Trash is unavailable right now (the volume may not support Trash or no desktop Trash service is available); nothing was permanently deleted"
          : code === RpcErrorCodes.invalidParams
            ? "路径已变化、是符号链接或不在获准范围内，未移到回收站 / The path changed, is a symbolic link, or is outside the approved scope; nothing was moved to Trash"
            : "没能确认已移到回收站，没有执行永久删除；请先检查文件是否还在、是否被占用 / Could not confirm the move to Trash; nothing was permanently deleted. Check whether the file is still there or in use",
      isError: true,
    };
  }

  runtime.auditTrashed({ ...auditFields, toolCallId: prepared.call.id, path: inspected.path });
  const leaf = basename(inspected.path);
  return {
    text: runtime.redact(
      `已移到回收站（可从系统回收站恢复） / Moved to Trash (can be restored from system Trash): ${inspected.path}`,
    ),
    summary: runtime.redact(
      runtime.context.language === "zh" ? `已移到回收站：${leaf}` : `Moved ${leaf} to Trash`,
    ),
    details: { durationMs: Math.round(performance.now() - started) },
  };
}
