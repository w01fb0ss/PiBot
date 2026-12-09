import type { LocalToolPorts } from "@pibot/agent";
import type { MemoryRecallObservation, PersonalMemoryPort } from "../memory/port.ts";

function toolBrief(tool: string, input: unknown): string {
  if (input && typeof input === "object") {
    const obj = input as Record<string, unknown>;
    if (typeof obj.command === "string") return `${tool}: ${obj.command.slice(0, 80)}`;
    if (typeof obj.path === "string") return `${tool}: ${obj.path.slice(0, 80)}`;
  }
  return tool;
}

function isRejectionText(text: string): boolean {
  return /(?:用户拒绝|已拒绝|未批准|approval\s+(?:denied|rejected)|denied\s+by\s+user|rejected\s+by\s+user)/iu.test(
    text,
  );
}

/** Observations are optional and cannot interrupt a user run or change its policy gates. */
export function chatMemoryRecall(
  memory: PersonalMemoryPort | undefined,
  runId: string,
  signal: AbortSignal,
  onError: () => void,
  context?: { botId: string; groupId?: string; projectPath?: () => string | undefined },
) {
  let reported = false;
  let retried = false;
  const failedByTool = new Map<string, string>();
  const safely = (action: () => void) => {
    try {
      action();
    } catch {
      if (!reported) {
        reported = true;
        onError();
      }
    }
  };
  const observe = (value: MemoryRecallObservation) => {
    if (!signal.aborted) safely(() => memory?.observeRecall?.(runId, value));
  };
  return {
    observe,
    tools(ports: LocalToolPorts): LocalToolPorts {
      const execute: LocalToolPorts["execute"] = async (call, toolSignal, output) => {
        if (!toolSignal.aborted) observe({ kind: "tool", value: call.input });
        const result = await ports.execute(call, toolSignal, output);
        if (!toolSignal.aborted && context) {
          safely(() => {
            const brief = toolBrief(call.tool, call.input);
            if (result.isError) {
              if (isRejectionText(result.text) || isRejectionText(result.summary ?? "")) {
                memory?.captureExecutionEvent?.({
                  kind: "approval_rejected",
                  botId: context.botId,
                  runId,
                  groupId: context.groupId,
                  target: brief,
                });
              } else {
                if (failedByTool.size < 16) failedByTool.set(call.tool, brief);
                const command =
                  call.tool === "run_command" &&
                  call.input &&
                  typeof call.input === "object" &&
                  typeof (call.input as Record<string, unknown>).command === "string"
                    ? String((call.input as Record<string, unknown>).command)
                    : undefined;
                const projectPath = context.projectPath?.();
                if (command && projectPath) {
                  memory?.captureExecutionEvent?.({
                    kind: "project_rule_discovered",
                    botId: context.botId,
                    runId,
                    groupId: context.groupId,
                    projectPath,
                    failedCommand: command,
                  });
                }
              }
            } else {
              const failedBrief = failedByTool.get(call.tool);
              if (failedBrief) {
                failedByTool.delete(call.tool);
                retried = true;
                if (failedBrief !== brief) {
                  memory?.captureExecutionEvent?.({
                    kind: "retry_succeeded",
                    botId: context.botId,
                    runId,
                    groupId: context.groupId,
                    failedSummary: failedBrief,
                    succeededSummary: brief,
                  });
                }
              }
            }
          });
        }
        return result;
      };
      // Definitions and loaded groups are accessors because the model and permissions can
      // affect them. Copying values here would pin the catalog before the model is selected.
      return Object.create(Object.getPrototypeOf(ports), {
        ...Object.getOwnPropertyDescriptors(ports),
        execute: { value: execute, enumerable: true, configurable: true, writable: true },
      }) as LocalToolPorts;
    },
    finish(outcome?: { succeeded: boolean; corrected?: boolean }) {
      safely(() => memory?.finishRecall?.(runId));
      if (outcome) {
        safely(() =>
          memory?.recordRunFeedback?.(runId, {
            succeeded: outcome.succeeded,
            retried,
            corrected: outcome.corrected,
          }),
        );
      }
    },
  };
}
