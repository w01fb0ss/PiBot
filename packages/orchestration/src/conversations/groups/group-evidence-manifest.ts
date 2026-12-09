import { workspaceFiles } from "@pibot/brain/orchestration-kit";
import type { GroupTask, HandoffResult, WorkspaceSnapshot } from "@pibot/protocol-base";
import { DeliverablePathSchema, RpcError } from "@pibot/protocol-base";
import { DeliveryEvidenceRepo } from "@pibot/storage";
import { assertPlanWorkplace } from "./group-plan-workplace.ts";
import type { GroupService } from "./group-service.ts";

type ExportScope = {
  boundary: WorkspaceSnapshot;
  planId: string;
  stepId: string;
  folder: string;
};

/** A write-once metadata export to the authorized plan output tree. SQLite remains authoritative. */
export async function exportEvidenceManifest(
  service: GroupService,
  task: GroupTask,
  runId: string,
  scope: ExportScope | undefined,
  result: HandoffResult,
  links: ReadonlyMap<string, readonly string[]>,
  parent: AbortSignal,
  /** Content digests of the files the verdict checked, when recorded. */
  checked?: Readonly<Record<string, string>>,
) {
  if (!scope || !result.items.length) return;
  const run = service.runs.get(runId);
  if (run?.status !== "done" || run.taskId !== task.id || run.botId !== task.assigneeBotId) return;
  const { boundary, planId, stepId, folder } = scope;
  const local = service.deps.local;
  const access = workspaceFiles(local, boundary);
  const paths = access.paths;
  const primary = boundary.primaryPath;
  const relative = paths.relative(primary, folder).split(paths.sep);
  if (
    !boundary.writeRoots.includes(primary) ||
    relative.length < 3 ||
    relative[0] !== ".pibot" ||
    relative[1] !== "out" ||
    relative.some((name) => !name || name === "..")
  )
    return;

  const signal = AbortSignal.any([parent, AbortSignal.timeout(5_000)]);
  const target = local.targetFor(boundary.location);
  const assertCurrent = () => {
    signal.throwIfAborted();
    assertPlanWorkplace(service, planId);
    service.active(task.groupId, run.botId, run.conversationId);
    const plan = service.workflows.repo.get(planId);
    if (
      task.groupId !== plan?.groupId ||
      plan.cycleId !== run.cycleId ||
      service.cycles.get(task.groupId).cycleId !== run.cycleId ||
      local.targetFor(boundary.location) !== target ||
      !["running", "waiting"].includes(plan.status)
    )
      throw new RpcError(-32602, "group_plan_workplace_changed");
  };
  const observed = new DeliveryEvidenceRepo(service.deps.db).observed(runId, run);
  const evidenceIds = new Set([...links.values()].flat());
  const observations = observed.flatMap<{
    id: string;
    kind: "command" | "screenshot";
    status?: string;
    exitCode?: number | null;
    capturedAt?: string;
  }>((entry) => {
    if (!evidenceIds.has(entry.id)) return [];
    if (entry.kind === "command")
      return [
        { id: entry.id, kind: entry.kind, status: entry.toolStatus, exitCode: entry.exitCode },
      ];
    if (entry.kind === "screenshot" && entry.available)
      return [{ id: entry.id, kind: entry.kind, capturedAt: entry.capturedAt }];
    return [];
  });
  const content = `${JSON.stringify(
    {
      version: 1,
      planId,
      stepId,
      runId,
      taskId: task.id,
      criteria: result.items
        .filter((item) => !item.id.startsWith("#"))
        .map((item) => {
          const file = DeliverablePathSchema.safeParse(item.deliverable).data;
          return {
            id: item.id,
            check: item.check,
            status:
              item.verdict?.verdict ?? (item.status === "manual" ? "unverified" : item.status),
            ...(item.reason ? { reason: item.reason } : {}),
            ...(file ? { file: service.deps.redactor.redact(file) } : {}),
            evidenceIds: links.get(item.id) ?? [],
          };
        }),
      observations,
      ...(checked
        ? {
            checkedFiles: Object.entries(checked).map(([file, digest]) => ({
              file: service.deps.redactor.redact(file),
              digest,
            })),
          }
        : {}),
    },
    null,
    2,
  )}\n`;
  const path = paths.join(folder, "evidence", `${stepId}-${run.id}.json`);
  try {
    assertCurrent();
    await target.writeFile({
      path,
      content,
      expectedHash: null,
      expectedPath: path,
      signal,
      cwd: primary,
      writeRoots: [primary],
      denyWriteRoots: [...boundary.denyWriteRoots],
      rootIdentities: boundary.roots.map((root) => ({
        canonicalPath: root.canonicalPath,
        device: root.device,
        inode: root.inode,
        role: root.role === "primary" ? ("primary" as const) : ("readonly" as const),
      })),
      assertCurrent,
    });
    local.approvals.audit.append({
      botId: run.botId,
      runId,
      kind: "file.written",
      summary: "Plan acceptance evidence exported / 计划验收凭证已导出",
      detail: {
        groupId: task.groupId,
        stepId,
        actor: "system",
        reasonCode: "acceptance_evidence_exported",
      },
    });
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === "file_conflict") {
      // A retry may recreate exactly the same export. An unrelated or altered file stays untouched.
      const expected = Buffer.from(content, "utf8");
      const existing = await access.read(primary, path, signal, expected.byteLength).catch(() => {
        // A moved workspace or unavailable file does not invalidate the database proof.
        return undefined;
      });
      if (existing?.data?.equals(expected)) return;
    }
    service.deps.logger.warn(
      JSON.stringify({
        module: "group",
        event: "acceptance_evidence_export_deferred",
        runId,
        taskId: task.id,
      }),
    );
  }
}
