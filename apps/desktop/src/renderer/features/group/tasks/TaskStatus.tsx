import { runErrorText } from "@pibot/i18n";
import type { GroupTask, GroupTaskBrief } from "@pibot/protocol";
import { useT } from "@pibot/renderer-kit";
import type { GroupSnapshot } from "../data.ts";
import styles from "../group.module.css";

const UNFINISHED_STEP = new Set(["waiting", "ready", "running", "blocked"]);

export function TaskStatus({
  task,
  data,
  step,
}: {
  task: GroupTask;
  data: GroupSnapshot;
  /** The plan step this task runs, when known: the step, not the task row, says whether it is done. */
  step?: GroupTaskBrief["step"]["status"];
}) {
  const t = useT();
  const queueStop = task.status === "open" ? runErrorText(task.activity?.queueStop, t) : undefined;
  // A step run can close its task row while the step itself is still open (it ended asking the
  // user, or waits for its checks); the plan bar and chat card follow the step, so the chip does too.
  if (task.status === "done" && step && UNFINISHED_STEP.has(step))
    return (
      <span
        className={styles.taskStatus}
        data-status={step === "blocked" ? "waiting" : step === "running" ? "running" : "open"}
      >
        {t(`group.plan.step.${step}`)}
      </span>
    );
  // Maintainers 2026-11-20: a paused group runs nothing; an unfinished task reads 已暂停, not 进行中.
  const status =
    task.status !== "open"
      ? task.status
      : data.group?.paused && !task.activity?.waitingForUser
        ? "paused"
        : (task.activity?.state ?? "open");
  const finishing = task.status === "done" && task.activity?.state === "running";
  const name =
    task.status === "open" && task.activity?.waitingForBotId
      ? data.bots.find((bot) => bot.id === task.activity?.waitingForBotId)?.name
      : undefined;
  return (
    <span
      className={styles.taskStatus}
      data-status={task.handoff?.state === "unmet" ? "error" : status}
      data-queue-stop={queueStop ? true : undefined}
    >
      {queueStop ??
        (task.handoff?.state === "unmet"
          ? t("group.handoff.state.unmet")
          : task.status === "open" && task.activity?.stop?.code === "context_full"
            ? t("group.taskState.contextFull")
            : finishing
              ? t("group.taskFinishing")
              : status === "paused"
                ? t("group.taskState.paused")
                : task.status === "open" && task.activity?.waitingForUser
                  ? t("group.taskWaitingUser")
                  : task.status === "open" && task.activity?.waitingForBackground
                    ? t("group.plan.step.background")
                    : task.status === "open" && task.activity?.waitingForTasks
                      ? t("group.taskWaitingAssignments")
                      : task.status === "open" && task.activity?.waitingForChildren
                        ? t("group.taskWaitingChildren")
                        : name
                          ? t("group.taskWaitingFor", { name })
                          : t(`group.taskState.${status}`))}
    </span>
  );
}
