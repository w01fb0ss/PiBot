import type { TranslationKey } from "@pibot/i18n";
import { useSettings } from "@pibot/renderer-kit";
import { Button, IconTile } from "@pibot/ui";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import styles from "../shell/routines.module.css";

export interface AutoApproveConfirmModalProps {
  routineName: string;
  requiresWindowsWarning: boolean;
  windowsWarningText?: string;
  busy?: boolean;
  error?: TranslationKey;
  onConfirm(windowsWarningAcknowledged: boolean): void;
  onCancel(): void;
}

/**
 * Confirmation dialog shown before enabling per-routine Auto-approve.
 * Focus defaults to "Not now" so accidental Enter never turns Auto-approve on;
 * on Windows (no command sandbox), an explicit warning and separate checkbox are required.
 */
export function AutoApproveConfirmModal({
  routineName,
  requiresWindowsWarning,
  windowsWarningText,
  busy = false,
  error,
  onConfirm,
  onCancel,
}: AutoApproveConfirmModalProps) {
  const { t } = useSettings();
  const titleId = useId();
  const [windowsAck, setWindowsAck] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  // A modal <dialog> joins the top layer: above the routine editor (itself a modal dialog) and
  // free of the scrolling inbox cards that clipped a fixed backdrop.
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    cancelRef.current?.focus({ preventScroll: true });
    return () => dialog?.close();
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (!busy) onCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [busy, onCancel]);

  const trimmedName = routineName.trim();
  const heading = trimmedName
    ? t("routines.autoApprove.modalTitle", { name: trimmedName })
    : t("routines.autoApprove.confirmTitle");
  const canConfirm = !busy && (!requiresWindowsWarning || windowsAck);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className={styles.confirmDialog}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label={t("routines.autoApprove.cancelButton")}
        className={styles.modalBackdropDismiss}
        disabled={busy}
        onClick={() => {
          if (!busy) onCancel();
        }}
      />
      <div className={styles.confirmModal}>
        <div className={styles.confirmModalHeader}>
          <IconTile icon="bolt" tone="amber" size="md" />
          <h3 id={titleId}>{heading}</h3>
        </div>
        <div className={styles.confirmModalBody}>
          <p className={styles.confirmModalLead}>{t("routines.autoApprove.modalLead")}</p>
          <dl className={styles.confirmList}>
            <div>
              <dt>{t("routines.autoApprove.row.willDo")}</dt>
              <dd>{t("routines.autoApprove.row.willDoValue")}</dd>
            </div>
            <div>
              <dt>{t("routines.autoApprove.row.willBlock")}</dt>
              <dd>{t("routines.autoApprove.row.willBlockValue")}</dd>
            </div>
            <div>
              <dt>{t("routines.autoApprove.row.computer")}</dt>
              <dd>{t("routines.autoApprove.row.computerValue")}</dd>
            </div>
            <div>
              <dt>{t("routines.autoApprove.row.audit")}</dt>
              <dd>{t("routines.autoApprove.row.auditValue")}</dd>
            </div>
          </dl>
          {requiresWindowsWarning && (
            <div className={styles.windowsWarningBox}>
              <p role="alert" className={styles.warn}>
                {windowsWarningText ?? t("routines.autoApprove.windowsWarning")}
              </p>
              <label className={styles.windowsAckRow}>
                <input
                  type="checkbox"
                  checked={windowsAck}
                  disabled={busy}
                  onChange={(event) => setWindowsAck(event.currentTarget.checked)}
                />
                <span>{t("routines.autoApprove.windowsAcknowledge")}</span>
              </label>
            </div>
          )}
          {error && (
            <p role="alert" className={styles.error}>
              {t(error)}
            </p>
          )}
          <div className={styles.confirmModalActions}>
            <Button ref={cancelRef} variant="secondary" disabled={busy} onClick={onCancel}>
              {t("routines.autoApprove.cancelButton")}
            </Button>
            <Button loading={busy} disabled={!canConfirm} onClick={() => onConfirm(windowsAck)}>
              {t("routines.autoApprove.enableButton")}
            </Button>
          </div>
        </div>
      </div>
    </dialog>
  );
}
