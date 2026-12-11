import { budgetAmount } from "@pibot/client-core";
import type { GroupPlanCard, GroupPlanProgress as Progress } from "@pibot/protocol";
import { BotAvatar, useRpc, useT } from "@pibot/renderer-kit";
import { Button, type DotState, StatusDot } from "@pibot/ui";
import { useChangesLink } from "@pibot/workspaces/ui";
import { useEffect, useRef, useState } from "react";
import { BudgetRaise } from "../../receipt/RunReceipt.tsx";
import { useRunReceipt } from "../../receipt/receipt-store.ts";
import type { GroupSnapshot } from "../data.ts";
import { GroupPlanChoice } from "./GroupPlanChoice.tsx";
import { GroupPlanDecisionQueue } from "./GroupPlanDecisionQueue.tsx";
import { GroupStepEvidence } from "./GroupStepEvidence.tsx";
import styles from "./group-plan.module.css";
import { PlanOutputFolder } from "./PlanOutputFolder.tsx";
import { PlanStepFiles } from "./PlanStepFiles.tsx";

/** Step events are not all broadcast; a slow poll covers them only while the plan is live. */
const POLL_MS = 4_000;
const live = (progress?: Progress) =>
  !progress || progress.status === "running" || progress.status === "waiting";
/** Step states as the shared status dots (the text label stays beside each). */
const dots: Record<Progress["steps"][number]["status"], DotState> = {
  passed: "done",
  running: "running",
  ready: "queued",
  waiting: "queued",
  blocked: "waiting",
  failed: "failed",
  skipped: "stopped",
};

/**
 * Live program facts of a started plan on its card (step states, attempts, ledger cost)
 * and the user's 「停止计划」 with an inline confirmation.
 */
export function GroupPlanProgressView({
  card,
  titles,
  bots,
  highlighted = false,
  taskPanel = false,
  fillComposer,
  onProgress,
}: {
  card: GroupPlanCard;
  titles: ReadonlyMap<string, string>;
  bots?: ReadonlyMap<string, GroupSnapshot["bots"][number]>;
  highlighted?: boolean;
  taskPanel?: boolean;
  /** 「新开计划」 puts the old plan's request in the group's input (editable, never sent here). */
  fillComposer?(text: string): void;
  /** The card's header badge follows the plan's live state (finished, stopped, waiting). */
  onProgress?(progress: Progress): void;
}) {
  const t = useT();
  const { peer } = useRpc();
  const changes = useChangesLink();
  const [progress, setProgress] = useState<Progress>();
  const reported = useRef(onProgress);
  reported.current = onProgress;
  useEffect(() => {
    if (progress) reported.current?.(progress);
  }, [progress]);
  const [failed, setFailed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [newPlan, setNewPlan] = useState<"done" | "filled">();
  const [revision, setRevision] = useState(0);
  const stopRequest = useRef<AbortController | undefined>(undefined);
  useEffect(() => {
    if (!peer) return;
    const reload = (groupId: string) => {
      if (groupId === card.groupId) setRevision((value) => value + 1);
    };
    const off = [
      peer.on("groups.changed", (event) => reload(event.groupId)),
      peer.on("group.task", (event) => reload(event.task.groupId)),
      peer.on("groups.plan.changed", (event) => reload(event.groupId)),
      ...(taskPanel
        ? [
            peer.on("approval.resolved", () => reload(card.groupId)),
            peer.on("execution.question.answered", () => reload(card.groupId)),
          ]
        : []),
    ];
    return () => {
      for (const stop of off) stop();
    };
  }, [peer, card.groupId, taskPanel]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `revision` re-reads after a change event.
  useEffect(() => {
    if (!peer) return;
    const controller = new AbortController();
    void peer
      .call(
        "groups.plan.progress",
        {
          groupId: card.groupId,
          workflowRunId: card.id,
          includeBackgroundStatus: true,
          includeOutputFolder: true,
          ...(taskPanel ? { includeCollaborationFacts: true } : {}),
        },
        { signal: controller.signal, timeoutMs: 10_000 },
      )
      .then(
        (value) => {
          if (controller.signal.aborted) return;
          setProgress(value);
          setFailed(false);
        },
        () => {
          if (!controller.signal.aborted) setFailed(true);
        },
      );
    return () => controller.abort();
  }, [peer, card.groupId, card.id, revision, taskPanel]);
  const polling = live(progress);
  useEffect(() => {
    if (!polling) return;
    const timer = setInterval(() => setRevision((value) => value + 1), POLL_MS);
    return () => clearInterval(timer);
  }, [polling]);
  useEffect(
    () => () => {
      stopRequest.current?.abort();
      stopRequest.current = undefined;
    },
    [],
  );
  const stop = async () => {
    // The ref is set synchronously: a double click sends one request (the brain is idempotent too).
    if (!peer || !progress || stopRequest.current) return;
    const controller = new AbortController();
    stopRequest.current = controller;
    setStopping(true);
    setFailed(false);
    try {
      const value = await peer.call(
        "groups.plan.stop",
        { groupId: card.groupId, workflowRunId: progress.workflowRunId, confirmed: true },
        { signal: controller.signal, timeoutMs: 15_000 },
      );
      if (controller.signal.aborted) return;
      setProgress((old) =>
        old?.outputFolder && !value.outputFolder
          ? { ...value, outputFolder: old.outputFolder }
          : value,
      );
      setConfirming(false);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      if (stopRequest.current === controller) {
        stopRequest.current = undefined;
        setStopping(false);
      }
    }
  };
  if (!progress)
    return failed ? (
      <p role="alert" className={styles.note}>
        {t("group.plan.progressFailed")}{" "}
        {taskPanel && (
          <Button variant="ghost" onClick={() => setRevision((n) => n + 1)}>
            {t("common.retry")}
          </Button>
        )}
      </p>
    ) : taskPanel ? (
      <p role="status">{t("common.loading")}</p>
    ) : null;
  const cost =
    progress.costUsd === null
      ? t("group.plan.costUnknown")
      : progress.budgetUsd === null
        ? t("group.plan.spent", { cost: budgetAmount(progress.costUsd) })
        : t("group.plan.spentOf", {
            cost: budgetAmount(progress.costUsd),
            budget: budgetAmount(progress.budgetUsd),
          });
  const state =
    progress.status === "failed"
      ? progress.stoppedReason === "user_stopped"
        ? t("group.plan.run.stopped")
        : t("group.plan.run.ended", { reason: t(stopReasonKey(progress.stoppedReason)) })
      : progress.choice
        ? t("group.plan.choice.title")
        : t(`group.plan.run.${progress.status}`);
  const choice = progress.choice && live(progress) ? progress.choice : undefined;
  const ownerIds = new Map(card.owners.map((entry) => [entry.stepId, entry.botId]));
  const owner = (stepId: string) => bots?.get(ownerIds.get(stepId) ?? "");
  const share = progress.total ? Math.round((progress.passed / progress.total) * 100) : 0;
  const terminalStopped =
    progress.status === "cancelled" ||
    (progress.status === "failed" && progress.stoppedReason === "user_stopped");
  // The user's stop marks the step it interrupted as blocked; on a stopped plan that step, like
  // every other unfinished one, reads 「已停止」 rather than asking the user to act.
  const stoppedHere = (step: Progress["steps"][number]) =>
    terminalStopped &&
    (step.paused || ["running", "blocked", "ready", "waiting"].includes(step.status));
  const facts = taskPanel ? progress.collaboration : undefined;
  const waitingOnUser = new Set(facts?.decisions.map((decision) => decision.stepId));
  const primaryPath = new Set(facts?.criticalPath);
  const acceptance = new Map(facts?.acceptance.map((item) => [item.stepId, item.attempts]));
  const positions = new Map(progress.steps.map((step, index) => [step.stepId, index + 1]));
  const deliverables = new Map(card.plan.steps.map((step) => [step.id, step.deliverables]));
  const refresh = () => setRevision((n) => n + 1);
  const choiceCard = choice && (
    <GroupPlanChoice
      groupId={card.groupId}
      progress={{ ...progress, choice }}
      titles={titles}
      highlighted={highlighted}
      changed={({ newPlanGoal, ...value }, chosen) => {
        setProgress((old) =>
          old?.outputFolder && !value.outputFolder
            ? { ...value, outputFolder: old.outputFolder }
            : value,
        );
        if (taskPanel) refresh();
        if (chosen !== "new_plan") return;
        const fill = newPlanGoal ? fillComposer : undefined;
        fill?.(newPlanGoal ?? "");
        setNewPlan(fill ? "filled" : "done");
      }}
    />
  );
  const inlineChoice = facts?.decisions.some((item) => item.action?.kind === "plan_choice");
  return (
    <div className={styles.modify} aria-live="polite">
      {facts && live(progress) && (
        <GroupPlanDecisionQueue
          decisions={facts.decisions}
          titles={titles}
          choice={choiceCard}
          refresh={refresh}
        />
      )}
      {taskPanel && (
        <h3 data-tone="teal">{t("group.collaboration.main", { name: card.plan.name })}</h3>
      )}
      {taskPanel && card.delivery?.folder && (
        <PlanOutputFolder
          groupId={card.groupId}
          planName={card.plan.name}
          folder={card.delivery.folder}
          outputFolder={progress.outputFolder}
          checked
        />
      )}
      {!!facts?.criticalPath.length && (
        <p className={styles.note}>
          {t("group.collaboration.criticalPath", {
            path: facts.criticalPath.map((id) => positions.get(id) ?? id).join(" → "),
          })}
          {facts.round && ` · ${t("group.collaboration.round", { n: facts.round })}`}
        </p>
      )}
      <div className={styles.head}>
        <b>{state}</b>
        <span>
          {t("group.plan.progress", { done: progress.passed, total: progress.total })} · {cost}
          {!!progress.pendingCostRequests &&
            ` · ${t("group.plan.costPending", { count: progress.pendingCostRequests })}`}
        </span>
      </div>
      <div className={styles.bar} aria-hidden="true">
        <i style={{ width: `${share}%` }} />
      </div>
      <ul className={styles.progress}>
        {progress.steps.map((step, index) => (
          <li
            key={step.stepId}
            data-status={waitingOnUser.has(step.stepId) ? "blocked" : step.status}
            data-nonpassing={
              (taskPanel && (step.verdict?.verdict === "fail" || step.status === "failed")) ||
              undefined
            }
          >
            <StatusDot
              state={
                step.verdictResolution?.kind === "repaired"
                  ? dots.passed
                  : // A FAIL kept as it is reads like a skip: settled by the user, not passed.
                    step.verdictResolution?.kind === "skipped" ||
                      step.verdictResolution?.kind === "accepted"
                    ? dots.skipped
                    : step.verdict?.verdict === "fail"
                      ? "failed"
                      : stoppedHere(step)
                        ? "stopped"
                        : waitingOnUser.has(step.stepId) || step.paused || step.waitingForBackground
                          ? "waiting"
                          : dots[step.status]
              }
              className={styles.dot}
            />
            {bots && (
              <BotAvatar
                bot={owner(step.stepId)}
                unknown={!owner(step.stepId)}
                label={owner(step.stepId)?.name ?? t("group.member")}
                size={20}
              />
            )}
            <span className={styles.stepLine}>
              {taskPanel ? (
                <strong className={styles.taskStepTitle}>
                  {index + 1}. {owner(step.stepId)?.name && `${owner(step.stepId)?.name} · `}
                  {titles.get(step.stepId) ?? t("group.plan.step.untitled")}
                  {primaryPath.has(step.stepId) && (
                    <small>{t("group.collaboration.critical")}</small>
                  )}
                </strong>
              ) : (
                <>{titles.get(step.stepId) ?? t("group.plan.step.untitled")} · </>
              )}
              {step.verdictResolution
                ? t(`group.plan.verdict.${step.verdictResolution.kind}`, {
                    step:
                      titles.get(step.verdictResolution.stepId) ?? t("group.plan.step.untitled"),
                  })
                : step.verdict
                  ? t(`group.plan.verdict.${step.verdict.verdict}`, {
                      count: step.verdict.failures.length,
                    })
                  : stoppedHere(step)
                    ? t("group.plan.step.stopped")
                    : waitingOnUser.has(step.stepId)
                      ? t("group.plan.step.blocked")
                      : step.paused
                        ? t("group.plan.step.paused")
                        : step.waitingForBackground
                          ? t("group.plan.step.background")
                          : t(`group.plan.step.${step.status}`)}
              {step.attempt > 0 &&
              (taskPanel || (step.status === "running" && !step.waitingForBackground))
                ? ` · ${t("group.plan.attempt", { n: step.attempt + 1 })}`
                : ""}
              {step.workspace && (
                <span className={styles.workspace} data-state={step.workspace}>
                  {t(`group.plan.workspace.${step.workspace}`)}
                  {!!step.conflictFiles?.length &&
                    ` · ${t("group.plan.workspace.files", { files: step.conflictFiles.slice(0, 5).join(", ") })}`}
                  {changes && step.executionRunId && step.workspace !== "shared" && (
                    <button
                      type="button"
                      onClick={() =>
                        changes.open({ scope: "turn", runId: step.executionRunId as string })
                      }
                    >
                      {t("group.plan.workspace.changes")}
                    </button>
                  )}
                </span>
              )}
              {peer && (
                <PlanStepFiles
                  peer={peer}
                  groupId={card.groupId}
                  step={step}
                  files={deliverables.get(step.stepId) ?? []}
                  outputFolder={progress.outputFolder}
                />
              )}
              <GroupStepEvidence attempts={acceptance.get(step.stepId)} />
              {progress.stoppedReason === "cost" && step.executionRunId && (
                <PlanBudgetRecovery
                  runId={step.executionRunId}
                  changed={() => setRevision((n) => n + 1)}
                />
              )}
            </span>
          </li>
        ))}
      </ul>
      {!inlineChoice && choiceCard}
      {newPlan && !live(progress) && (
        <p className={styles.note}>
          {t(
            newPlan === "filled"
              ? "group.plan.choice.newPlanFilled"
              : "group.plan.choice.newPlanDone",
          )}
        </p>
      )}
      {live(progress) &&
        !choice &&
        (confirming ? (
          <div className={styles.modify}>
            <p>{t("group.plan.stopConfirm")}</p>
            <div className={styles.actions}>
              <Button variant="secondary" disabled={stopping} onClick={() => setConfirming(false)}>
                {t("common.cancel")}
              </Button>
              <Button variant="primary" loading={stopping} onClick={() => void stop()}>
                {t("group.plan.stopAction")}
              </Button>
            </div>
          </div>
        ) : (
          <div className={styles.actions}>
            <Button variant="secondary" disabled={!peer} onClick={() => setConfirming(true)}>
              {t("group.plan.stop")}
            </Button>
          </div>
        ))}
      {failed && (
        <p role="alert" className={styles.note}>
          {t("group.plan.progressFailed")}
        </p>
      )}
    </div>
  );
}

function PlanBudgetRecovery({ runId, changed }: { runId: string; changed(): void }) {
  const { peer } = useRpc();
  const receipt = useRunReceipt(peer, runId);
  return receipt.data?.budgetRaise ? (
    <BudgetRaise
      receipt={receipt.data}
      reload={() => {
        receipt.retry();
        changed();
      }}
    />
  ) : null;
}
function stopReasonKey(reason: string | null) {
  switch (reason) {
    case "cost":
      return "group.plan.stop.cost";
    case "budget_exhausted":
      return "errors.budget_exhausted";
    case "model_requests":
      return "group.plan.stop.requests";
    case "active_seconds":
      return "group.plan.stop.time";
    case "round_limit":
      return "group.plan.stop.rounds";
    case "no_progress":
      return "group.plan.stop.progress";
    case "replan_limit":
      return "group.plan.stop.replans";
    default:
      return "group.plan.stop.other";
  }
}
