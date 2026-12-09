import type { MemoryProposal } from "@pibot/protocol";
import { useT } from "@pibot/renderer-kit";
import { Button } from "@pibot/ui";
import { type ReactNode, useId, useState } from "react";
import { useTopicReference } from "../../../app/topic-reference.tsx";
import styles from "../workspace.module.css";
import {
  memoryProposalDestination,
  memoryProposalFolder,
  memoryProposalHeadingKey,
} from "./memory-card.ts";
import { useProposalTarget } from "./use-proposal-target.ts";

export function MemoryProposalReview({
  proposal,
  busy,
  resolve,
  showSource = false,
  mark,
  titled = true,
}: {
  proposal: MemoryProposal;
  busy: boolean;
  resolve(accept: boolean): void;
  /** The inbox header already names the origin; other review screens ask for this line. */
  showSource?: boolean;
  /** A small tile before the heading puts both on one line (chat notices). */
  mark?: ReactNode;
  /** The inbox header already carries the same plain heading with the Bot's name. */
  titled?: boolean;
}) {
  const t = useT();
  const { open, busy: opening, error: sourceError } = useTopicReference();
  const [showFile, setShowFile] = useState(false);
  const fileId = useId();
  const lookup = useProposalTarget(proposal);
  const target = lookup.target.status === "ready" ? lookup.target.memory : undefined;
  const gone = lookup.target.status === "gone";
  const loading = lookup.target.status === "loading";
  const action = proposal.action;
  const destination = memoryProposalDestination(proposal);
  const folder = memoryProposalFolder(proposal);
  const fileChange =
    proposal.card?.fileChange ??
    (proposal.projectPath && proposal.projectDiff
      ? { path: proposal.projectPath, diff: proposal.projectDiff }
      : null);
  const moveTarget = proposal.moveTargetBotName ?? "Bot";
  const heading = <strong>{t(memoryProposalHeadingKey(proposal, "heading"))}</strong>;
  const targetMissing = (
    <p role={loading || gone ? "status" : "alert"}>
      {t(
        loading
          ? "common.loading"
          : gone
            ? "workspace.memoryTargetGone"
            : "workspace.memoryTargetUnavailable",
      )}
      {lookup.target.status === "failed" && (
        <Button variant="ghost" disabled={busy} onClick={lookup.retry}>
          {t("common.retry")}
        </Button>
      )}
    </p>
  );
  const quote = (text: string, label: string) => (
    <blockquote className={styles.memoryQuote} aria-label={label}>
      {text}
    </blockquote>
  );
  // A move names its new home in its own label; the scope line would describe the old one.
  const where =
    action === "move"
      ? null
      : action === "remove"
        ? t(`workspace.memoryCard.from.${destination}`, { folder })
        : destination === "project_agents_md"
          ? t("workspace.memoryCard.destWithUndo.project_agents_md", { folder })
          : t(`workspace.memoryCard.dest.${destination}`, { folder });
  return (
    <>
      {titled &&
        (mark ? (
          <div className={styles.noticeHead}>
            {mark}
            {heading}
          </div>
        ) : (
          heading
        ))}
      {action === "add" &&
        quote(proposal.text, t("workspace.memoryCard.willRemember", { text: proposal.text }))}
      {action === "update" && (
        <>
          {target ? (
            <p className={styles.memoryCurrent}>
              <span>{t("workspace.memoryCard.current")}</span> {target.text}
            </p>
          ) : (
            targetMissing
          )}
          <p className={styles.memoryLabel}>{t("workspace.memoryCard.changeTo")}</p>
          {quote(proposal.text, t("workspace.memoryCard.willUpdate", { text: proposal.text }))}
        </>
      )}
      {action === "remove" &&
        (target ? (
          <>
            <p className={styles.memoryLabel}>{t("workspace.memoryCard.removing")}</p>
            {quote(target.text, t("workspace.memoryCard.willRemove", { text: target.text }))}
          </>
        ) : (
          targetMissing
        ))}
      {action === "move" && (
        <>
          <p className={styles.memoryLabel}>{t("workspace.memoryMoveTo", { bot: moveTarget })}</p>
          {quote(
            proposal.text,
            t("workspace.memoryCard.willMove", { bot: moveTarget, text: proposal.text }),
          )}
          {proposal.moveTargetMemoryId && proposal.moveTargetText && (
            <p className={styles.memoryCurrent}>
              <span>{t("workspace.memoryMoveMerged")}</span> {proposal.moveTargetText}
            </p>
          )}
        </>
      )}
      {proposal.comparison && (
        <>
          <p className={styles.memoryLabel}>{t("workspace.memoryCard.otherMemory")}</p>
          {quote(proposal.comparison.text, t("workspace.memoryCard.otherMemory"))}
        </>
      )}
      {where && !gone && <p className={styles.memoryWhere}>{where}</p>}
      {showSource && proposal.sourceConversationId && (
        <p className={styles.memoryWhere}>
          {t("workspace.memorySource")}{" "}
          <button
            type="button"
            className={styles.memoryLink}
            disabled={opening}
            onClick={() =>
              proposal.sourceConversationId &&
              open(proposal.sourceConversationId, proposal.messageId)
            }
          >
            {proposal.sourceTitle || t("workspace.memorySourceOpen")}
          </button>
        </p>
      )}
      {showSource && sourceError && (
        <p role="alert" className={styles.error}>
          {t(sourceError)}
        </p>
      )}
      {fileChange && (
        <div className={styles.memoryFile}>
          <button
            type="button"
            className={styles.memoryFileToggle}
            aria-expanded={showFile}
            aria-controls={fileId}
            onClick={() => setShowFile((shown) => !shown)}
          >
            <span aria-hidden="true">{showFile ? "▼" : "▶"}</span>
            {t(
              showFile
                ? "workspace.memoryCard.hideFileChanges"
                : "workspace.memoryCard.viewFileChanges",
            )}
          </button>
          {showFile && (
            <div id={fileId}>
              <p>{fileChange.path}</p>
              <pre>{fileChange.diff}</pre>
            </div>
          )}
        </div>
      )}
      <div className={styles.actions}>
        {gone ? (
          // Nothing is left to change, so declining is the only way on; it touches no note.
          <Button disabled={busy} onClick={() => resolve(false)}>
            {t("workspace.memoryTargetDismiss")}
          </Button>
        ) : (
          <>
            <Button
              disabled={busy || (action !== "add" && action !== "move" && !target)}
              onClick={() => resolve(true)}
            >
              {proposal.comparison
                ? t("workspace.memoryCard.archiveDuplicate")
                : t(`workspace.confirmMemory.${action}`)}
            </Button>
            <Button variant="pill" disabled={busy} onClick={() => resolve(false)}>
              {t(action === "move" ? "workspace.memoryMoveKeep" : "workspace.reject")}
            </Button>
          </>
        )}
      </div>
    </>
  );
}
