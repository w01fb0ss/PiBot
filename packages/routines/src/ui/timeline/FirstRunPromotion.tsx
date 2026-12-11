import { pickLocalized } from "@pibot/i18n";
import type { RoutinePreauthInput } from "@pibot/protocol";
import { type Peer, useRpc, useSettings } from "@pibot/renderer-kit";
import { Button } from "@pibot/ui";
import { useCallback, useEffect, useState } from "react";
import { operationKey } from "../preauth/PreauthEditor.tsx";
import { useRemote, useRoutineAction } from "../shell/remote.ts";
import styles from "../shell/routines.module.css";

export function FirstRunPromotion({
  routineRunId,
  onChanged,
}: {
  routineRunId: string;
  onChanged?(): void;
}) {
  const { t, language } = useSettings();
  const { peer } = useRpc();
  const action = useRoutineAction();
  const [selected, setSelected] = useState<Set<string>>();
  const [promotedCount, setPromotedCount] = useState<number>();
  const [dismissed, setDismissed] = useState(false);

  const load = useCallback(
    async (currentPeer: Peer) => currentPeer.call("routines.firstRun.summary", { routineRunId }),
    [routineRunId],
  );
  const remote = useRemote(load);
  const summary = remote.value;

  useEffect(() => {
    if (!summary) return;
    setSelected(
      new Set(
        summary.eligible
          .filter((item) => !item.alreadyAuthorized)
          .map((item) => operationKey(item.operation)),
      ),
    );
  }, [summary]);

  if (dismissed || summary?.promotedAt) return null;

  if (remote.loading) {
    return (
      <div className={styles.firstRunBanner}>
        <span role="status" className={styles.note}>
          {t("common.loading")}
        </span>
      </div>
    );
  }

  if (remote.error) {
    return (
      <div className={styles.firstRunBanner}>
        <p role="alert" className={styles.error}>
          {t(remote.error)}{" "}
          <Button variant="secondary" onClick={remote.refresh}>
            {t("common.retry")}
          </Button>
        </p>
      </div>
    );
  }

  if (!summary) return null;

  if (promotedCount !== undefined) {
    return (
      <div className={styles.firstRunBanner}>
        <p role="status" className={styles.statusOk}>
          {t("routines.firstRun.promoted", { count: promotedCount })}
        </p>
      </div>
    );
  }

  const pendingEligible = summary.eligible.filter((item) => !item.alreadyAuthorized);
  if (!pendingEligible.length && !summary.nonRememberable.length) return null;

  const chosenOps: RoutinePreauthInput[] = pendingEligible
    .filter((item) => selected?.has(operationKey(item.operation)))
    .map((item) => item.operation);

  const promote = () => {
    if (!peer || action.disabled || !chosenOps.length) return;
    void action
      .run(() =>
        peer.call("routines.firstRun.promote", {
          routineRunId,
          operations: chosenOps,
        }),
      )
      .then((result) => {
        if (result) {
          setPromotedCount(result.promoted.length);
          onChanged?.();
        }
      });
  };

  const dismiss = () => {
    if (!peer || action.disabled) return;
    void action
      .run(() => peer.call("routines.firstRun.promote", { routineRunId, dismiss: true }))
      .then((result) => {
        if (result) {
          setDismissed(true);
          onChanged?.();
        }
      });
  };

  return (
    <div className={styles.firstRunBanner}>
      <div className={styles.blockedHeader}>
        <strong>{t("routines.firstRun.title")}</strong>
        <span className={styles.note}>
          {pendingEligible.length > 0
            ? t("routines.firstRun.note")
            : t("routines.firstRun.emptyNote")}
        </span>
      </div>

      {summary.eligible.length > 0 && (
        <ul className={styles.firstRunList}>
          {summary.eligible.map((item) => {
            const key = operationKey(item.operation);
            const checked = item.alreadyAuthorized || (selected?.has(key) ?? false);
            return (
              <li key={key} className={styles.firstRunItem}>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={item.alreadyAuthorized || action.disabled}
                  onChange={(event) => {
                    const on = event.currentTarget.checked;
                    setSelected((old) => {
                      const next = new Set(old);
                      if (on) next.add(key);
                      else next.delete(key);
                      return next;
                    });
                  }}
                />
                <span>{pickLocalized(item.summary, language)}</span>
                {item.alreadyAuthorized && (
                  <span className={styles.firstRunBadge}>
                    {t("routines.firstRun.alreadyAuthorized")}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {summary.nonRememberable.length > 0 && (
        <div className={styles.firstRunFiltered}>
          <span>
            {t("routines.firstRun.filteredOut", { count: summary.nonRememberable.length })}
          </span>
          <ul>
            {summary.nonRememberable.map((item) => (
              <li key={`${item.category}-${item.reason}-${item.summary.en}`}>
                {pickLocalized(item.summary, language)} — {pickLocalized(item.reasonText, language)}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className={styles.row}>
        {pendingEligible.length > 0 && (
          <Button
            className={styles.toneButton}
            loading={action.busy}
            disabled={action.disabled || chosenOps.length === 0}
            onClick={promote}
          >
            {t("routines.firstRun.promoteAll")}
          </Button>
        )}
        <Button variant="secondary" disabled={action.disabled} onClick={dismiss}>
          {t("routines.firstRun.dismiss")}
        </Button>
      </div>

      {action.error && (
        <p role="alert" className={styles.error}>
          {t(action.error)}
        </p>
      )}
    </div>
  );
}
