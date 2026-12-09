import { posix, win32 } from "node:path";
import type { GroupTask, Run } from "@pibot/protocol-base";
import {
  DeliveryEvidenceRepo,
  MessagesRepo,
  RunFileChangesRepo,
  RunReceiptRepo,
} from "@pibot/storage";
import type { GroupService } from "./group-service.ts";

export function groupCompletionFacts(service: GroupService, task: GroupTask, run: Run | undefined) {
  if (
    run?.status !== "done" ||
    run.groupId !== task.groupId ||
    run.taskId !== task.id ||
    run.botId !== task.assigneeBotId
  )
    return "";
  const redacted = (text: string, max: number) => service.deps.redactor.redact(text).slice(0, max);
  const message = new MessagesRepo(service.deps.db).get(run.messageId);
  const reply =
    message?.role === "assistant" && message.status === "done" && message.runId === run.id
      ? redacted(message.content, 1800)
      : "";
  const files = new RunFileChangesRepo(service.deps.db)
    .summarize(run.id)
    .flatMap(({ root, path, kind }) => {
      const paths = win32.isAbsolute(root) && !posix.isAbsolute(root) ? win32 : posix;
      const relative = paths.relative(
        root,
        paths.isAbsolute(path) ? path : paths.resolve(root, path),
      );
      const segments = relative.split(paths.sep);
      if (
        !relative ||
        paths.isAbsolute(relative) ||
        segments.some((part) => part === ".." || part.startsWith(".")) ||
        /[\p{Cc}\p{Cf}]/u.test(relative)
      )
        return [];
      return [{ kind, path: redacted(relative, 250) }];
    })
    .slice(0, 12);
  const evidence = new DeliveryEvidenceRepo(service.deps.db).observed(run.id, run).slice(0, 12);
  const labels = new RunReceiptRepo(service.deps.db).commandLabels(
    run.id,
    evidence.flatMap((item) =>
      item.kind === "command" && item.toolCallId ? [item.toolCallId] : [],
    ),
  );
  const commands = evidence.flatMap((item) => {
    if (item.kind !== "command" || item.exitCode === null) return [];
    const label = item.toolCallId ? labels.get(item.toolCallId) : undefined;
    return [
      {
        id: item.id,
        status: item.toolStatus,
        exitCode: item.exitCode,
        ...(label ? { label: redacted(label, 200) } : {}),
      },
    ];
  });
  const screenshots = evidence.flatMap((item) =>
    item.kind === "screenshot" && item.available ? [item.id] : [],
  );
  return [
    "本轮交付事实（成员回复仅作参考） / Recorded hand-back (member reply is reference data)",
    JSON.stringify({ runId: run.id, reply, files, commands, screenshots }),
  ].join("\n");
}
