import {
  approvalCountdown,
  approvalDeadline,
  approvalFactText,
  approvalText,
  yoloNotCoveredText,
} from "@pibot/client-core";
import { type Approval, isPiManagerCategory } from "@pibot/protocol";
import { approvalStyles as styles, useRpc, useSettings } from "@pibot/renderer-kit";
import { Button, Icon } from "@pibot/ui";
import { useEffect, useRef, useState } from "react";
import lively from "./lively.module.css";
import own from "./manager-card.module.css";

type Decide = (
  id: string,
  decision: "allow" | "deny",
  remember: boolean,
  preauthorize?: boolean,
  rememberSecrets?: string[],
) => Promise<void>;

/**
 * The default Pi's management, dispatch and repair cards (owner-approved look 2026-11-24): what changes,
 * row by row, and one "don't ask again" box that sets Pi's own level for that kind to always.
 */
export function ManagerApprovalCard({
  approval,
  refresh,
  decide,
  inbox = false,
}: {
  approval: Approval;
  refresh(): Promise<void>;
  decide: Decide;
  inbox?: boolean;
}) {
  const { t, language } = useSettings();
  const text = approvalText(approval, language);
  const lead = "lead" in text ? text.lead : undefined;
  const { peer } = useRpc();
  const [always, setAlways] = useState(false);
  // Owner 2026-12-02: ticked by default; unticking keeps the task's own topic asking as before.
  const [autoTask, setAutoTask] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [now, setNow] = useState(Date.now);
  const active = useRef(true);
  useEffect(
    () => () => {
      active.current = false;
    },
    [],
  );
  const { remaining, pauses, expired } = approvalDeadline(approval, now);
  useEffect(() => {
    if (approval.status !== "pending") return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [approval.status]);
  const rememberCategory = isPiManagerCategory(approval.category)
    ? approval.category
    : "bot_management";
  const canRemember = approval.canRemember && remaining > 0;
  const resolve = async (decision: "allow" | "deny") => {
    if (busy || expired) return;
    setBusy(true);
    setError(false);
    try {
      if (decision === "allow" && approval.taskAutoApprove && autoTask && peer) {
        const remember = canRemember && always && approval.risk !== "danger";
        await peer.call("approvals.resolve", {
          id: approval.id,
          decision,
          remember,
          autoApproveTask: true,
          ...(approval.conversationId ? { conversationId: approval.conversationId } : {}),
        });
      } else await decide(approval.id, decision, decision === "allow" && canRemember && always);
      await refresh();
    } catch {
      if (active.current) setError(true);
    } finally {
      if (active.current) setBusy(false);
    }
  };
  return (
    <section
      tabIndex={-1}
      id={`approval-${approval.id}`}
      className={`${styles.approval} ${inbox ? styles.inbox : lively.card}`}
      aria-label={t("approval.label")}
    >
      {!inbox && (
        <header>
          <span aria-hidden="true">
            <Icon
              name={
                rememberCategory === "work_dispatch"
                  ? "arrow"
                  : rememberCategory === "pi_repair"
                    ? "shield"
                    : rememberCategory === "settings_change"
                      ? "settings"
                      : "users"
              }
            />
          </span>
          <strong>{text.title}</strong>
        </header>
      )}
      {inbox && <strong>{text.title}</strong>}
      {yoloNotCoveredText(approval, t) && (
        <p className={styles.warning}>{yoloNotCoveredText(approval, t)}</p>
      )}
      {lead && <p className={`${styles.context} ${own.lead}`}>{lead}</p>}
      <dl
        className={`${styles.facts} ${
          approval.category === "settings_change" ? own.settingsFacts : ""
        }`}
      >
        {text.facts.map((fact) => (
          <div key={JSON.stringify(fact)}>
            <dt>{fact.label ?? t(`facts.${fact.kind}`)}</dt>
            <dd>{approvalFactText(fact, t)}</dd>
          </div>
        ))}
      </dl>
      <footer className={own.choices}>
        {canRemember && (
          <label className={`${styles.check} ${own.check}`}>
            <input
              type="checkbox"
              checked={always}
              disabled={busy}
              onChange={(event) => setAlways(event.currentTarget.checked)}
            />
            {t(`approval.piRemember.${rememberCategory}`)}
          </label>
        )}
        {approval.taskAutoApprove && remaining > 0 && (
          <label className={`${styles.check} ${own.check}`}>
            <input
              type="checkbox"
              checked={autoTask}
              disabled={busy}
              onChange={(event) => setAutoTask(event.currentTarget.checked)}
            />
            {t("approval.taskAutoApprove")}
          </label>
        )}
        {approval.taskAutoApprove && approval.windowsCommandsAsk && remaining > 0 && (
          <small>{t("approval.windowsCommandsAsk")}</small>
        )}
        {error && (
          <p role="alert" className={styles.risk}>
            {t("approval.error")}
          </p>
        )}
        <div className={styles.actions}>
          <Button
            variant="secondary"
            disabled={busy || expired}
            onClick={() => void resolve("deny")}
          >
            {t("approval.deny")}
          </Button>
          <Button loading={busy} disabled={expired} onClick={() => void resolve("allow")}>
            {t("approval.allow")}
          </Button>
        </div>
        {remaining > 0 ? (
          <small role="timer">
            {t(pauses ? "approval.chatCountdown" : "approval.countdown", {
              time: approvalCountdown(remaining),
            })}
          </small>
        ) : (
          <p role="status">{t(expired ? "approval.expired" : "approval.awaitingExpiry")}</p>
        )}
      </footer>
    </section>
  );
}
