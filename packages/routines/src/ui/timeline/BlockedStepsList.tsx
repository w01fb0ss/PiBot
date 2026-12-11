import { pickLocalized } from "@pibot/i18n";
import type { RoutineBlockedStep } from "@pibot/protocol";
import { useRpc, useSettings } from "@pibot/renderer-kit";
import { Button } from "@pibot/ui";
import { useState } from "react";
import { useRoutineAction } from "../shell/remote.ts";
import styles from "../shell/routines.module.css";

export function BlockedStepsList({
  routineRunId,
  steps,
  onChanged,
}: {
  routineRunId: string;
  steps: readonly RoutineBlockedStep[];
  onChanged?(): void;
}) {
  const { t, language } = useSettings();
  const { peer } = useRpc();
  const action = useRoutineAction();
  const [rememberByStep, setRememberByStep] = useState<Record<string, boolean>>({});
  const [activeStepId, setActiveStepId] = useState<string>();

  if (!steps.length) return null;

  const blockedCount = steps.filter((step) => step.status === "blocked").length;

  const rerun = (step: RoutineBlockedStep) => {
    if (!peer || action.disabled) return;
    const preauthorize =
      step.canPreauthorize && !!step.preauthorizeScope && rememberByStep[step.id] === true;
    setActiveStepId(step.id);
    void action
      .run(() =>
        peer.call("routines.rerunBlockedStep", {
          routineRunId,
          stepId: step.id,
          ...(preauthorize ? { preauthorize: true } : {}),
        }),
      )
      .then((result) => {
        if (result) onChanged?.();
      })
      .finally(() => {
        setActiveStepId((current) => (current === step.id ? undefined : current));
      });
  };

  return (
    <div className={styles.blockedBox}>
      <div className={styles.blockedHeader}>
        <strong>{t("routines.blockedSteps.title", { count: blockedCount || steps.length })}</strong>
        <span className={styles.note}>{t("routines.blockedSteps.note")}</span>
      </div>
      <ul className={styles.blockedList}>
        {steps.map((step) => {
          const title = pickLocalized(step.title, language);
          const summary = pickLocalized(step.summary, language);
          const canRemember = step.canPreauthorize && !!step.preauthorizeScope;
          const remember = rememberByStep[step.id] === true;
          return (
            <li key={step.id} className={styles.blockedItem}>
              <div className={styles.blockedItemText}>
                <strong>{title}</strong>
                {summary && summary !== title && <small>{summary}</small>}
                {!canRemember && step.nonPreauthorizableReason && (
                  <small>{t(`routines.nonRememberable.${step.nonPreauthorizableReason}`)}</small>
                )}
              </div>
              <div className={styles.blockedControls}>
                {step.status === "blocked" ? (
                  <>
                    <Button
                      variant="secondary"
                      loading={activeStepId === step.id && action.busy}
                      disabled={action.disabled}
                      onClick={() => rerun(step)}
                    >
                      {t(
                        remember
                          ? "routines.blockedSteps.rerunAndRemember"
                          : "routines.blockedSteps.rerun",
                      )}
                    </Button>
                    {canRemember && (
                      <label className={styles.checkRow}>
                        <input
                          type="checkbox"
                          checked={remember}
                          disabled={action.disabled}
                          onChange={(event) => {
                            const checked = event.currentTarget.checked;
                            setRememberByStep((old) => ({ ...old, [step.id]: checked }));
                          }}
                        />
                        <span>{t("routines.allowFuture")}</span>
                      </label>
                    )}
                  </>
                ) : step.status === "rerunning" ? (
                  <span role="status" className={styles.statusMuted}>
                    {t("routines.blockedSteps.rerunning")}
                  </span>
                ) : (
                  <span role="status" className={styles.statusOk}>
                    {t("routines.blockedSteps.resolved")}
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {action.error && (
        <p role="alert" className={styles.error}>
          {t(action.error)}
        </p>
      )}
    </div>
  );
}
