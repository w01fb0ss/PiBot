import { pickLocalized } from "@pibot/i18n";
import {
  type ComputerApp,
  type Permissions,
  type Routine,
  type RoutinePreauth,
  type RoutinePreauthInput,
  sameAppId,
} from "@pibot/protocol";
import { type Peer, useRpc, useRpcEvent, useSettings } from "@pibot/renderer-kit";
import { Button, IconTile, Switch } from "@pibot/ui";
import { useCallback, useMemo, useState } from "react";
import { computerPreauthOp, computerPreauthSupported } from "../preauth/ComputerPreauth.tsx";
import { operationKey } from "../preauth/PreauthEditor.tsx";
import { invalidReasonKey, operationText } from "../preauth/preauth.ts";
import { useRoutinesPorts } from "../shell/ports.tsx";
import { useRemote, useRoutineAction, useRoutineRefresh } from "../shell/remote.ts";
import styles from "../shell/routines.module.css";
import { AutoApproveConfirmModal } from "./AutoApproveConfirmModal.tsx";

export interface PendingAutoApprove {
  enabled: boolean;
  confirmed: boolean;
  windowsWarningAcknowledged: boolean;
}

function isScriptPinned(op: RoutinePreauthInput): boolean {
  return (
    op.scope.kind === "programs" &&
    op.scope.programs.some(
      (program) => program.startsWith("script:") || program.startsWith("script-file:"),
    )
  );
}

function computerAppIds(ops: readonly RoutinePreauthInput[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const op of ops) {
    if (op.category !== "computer" || op.scope.kind !== "apps") continue;
    for (const id of op.scope.apps) {
      const key = id.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(id);
    }
  }
  return result;
}

function platformExampleKey(platform: string) {
  if (platform === "win32") return "routines.computerPreauth.example.win32" as const;
  if (platform === "linux") return "routines.computerPreauth.example.linux" as const;
  return "routines.computerPreauth.example.darwin" as const;
}

export interface RoutinePermissionsSectionProps {
  routineId?: string;
  routineName: string;
  botId: string;
  draftPreauth: RoutinePreauthInput[];
  permissions?: Permissions;
  disabled?: boolean;
  saved?: Routine;
  pendingAutoApprove?: PendingAutoApprove;
  onPendingAutoApproveChange(value: PendingAutoApprove | undefined): void;
  onDraftPreauthChange(ops: RoutinePreauthInput[]): void;
  onAutoApproveUpdated?(): void;
  onPreauthUpdated?(): void;
}

/**
 * Unified "Permissions" card for creating and editing a routine:
 * 1) What this routine can do (learned pre-authorizations with per-entry revoke)
 * 2) Auto-approve toggle (with explicit confirmation modal + Windows warning)
 * 3) Per-app computer use selection (AppListEditor wired to routines.preauth.add/revoke)
 */
export function RoutinePermissionsSection({
  routineId,
  routineName,
  botId,
  draftPreauth,
  permissions,
  disabled = false,
  saved,
  pendingAutoApprove,
  onPendingAutoApproveChange,
  onDraftPreauthChange,
  onAutoApproveUpdated,
  onPreauthUpdated,
}: RoutinePermissionsSectionProps) {
  const { t, language } = useSettings();
  const { peer } = useRpc();
  const { platform, useInstalledApps, AppListEditor } = useRoutinesPorts();
  const action = useRoutineAction();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pickingApps, setPickingApps] = useState(false);

  const loadPermissions = useCallback(
    async (currentPeer: Peer) => {
      if (!routineId) return null;
      return currentPeer.call("routines.permissions.get", { id: routineId });
    },
    [routineId],
  );
  const summaryRemote = useRemote(loadPermissions);
  useRoutineRefresh(summaryRemote.refresh, botId, { routineId });
  useRpcEvent("permissions.changed", () => {
    if (routineId) summaryRemote.refresh();
  });

  const summary = routineId ? (summaryRemote.value ?? undefined) : undefined;
  const activeRecords: RoutinePreauth[] = useMemo(() => {
    const source = summary?.preauth ?? saved?.preauth ?? [];
    return source.filter((item) => !item.revokedAt);
  }, [summary?.preauth, saved?.preauth]);

  // Non-computer pre-authorizations appear in "What this routine can do";
  // computer-app pre-authorizations are shown and edited in the "Operate the computer" row.
  const generalRecords = useMemo(
    () => activeRecords.filter((item) => item.operation.category !== "computer"),
    [activeRecords],
  );
  // Tokens remembered on a card; only a saved routine has them.
  const secretGrants = useMemo(
    () => (routineId ? (summary?.secretGrants ?? []).filter((item) => !item.revokedAt) : []),
    [routineId, summary?.secretGrants],
  );
  const draftGeneralOps = useMemo(
    () => draftPreauth.filter((op) => op.category !== "computer"),
    [draftPreauth],
  );

  const computerRecords = useMemo(
    () => activeRecords.filter((item) => item.operation.category === "computer"),
    [activeRecords],
  );
  const appIds = useMemo(
    () =>
      routineId
        ? computerAppIds(computerRecords.map((item) => item.operation))
        : computerAppIds(draftPreauth),
    [routineId, computerRecords, draftPreauth],
  );

  // Only scan installed apps once we have IDs to display names for (AppListEditor runs its own scan when open).
  const installed = useInstalledApps(appIds.length > 0);
  const knownApps = installed.data?.supported === true ? installed.data.apps : [];
  const selectedApps: ComputerApp[] = useMemo(
    () =>
      appIds.map((id) => ({
        id,
        name: knownApps.find((app) => sameAppId(app.id, id))?.name ?? id,
      })),
    [appIds, knownApps],
  );

  const autoApproveEnabled = routineId
    ? (summary?.autoApprove.enabled ?? saved?.autoApprove === true)
    : pendingAutoApprove?.enabled === true;

  const requiresWindowsWarning =
    summary?.autoApprove.requiresWindowsWarning ??
    (platform === "win32" || permissions?.isolation.reason === "windows_unisolated");
  const windowsWarningText = summary?.autoApprove.confirmation.windowsWarning
    ? pickLocalized(summary.autoApprove.confirmation.windowsWarning, language)
    : undefined;

  const handleToggleAutoApprove = (next: boolean) => {
    if (disabled || action.disabled) return;
    if (next) {
      setConfirmOpen(true);
      return;
    }
    if (!routineId) {
      onPendingAutoApproveChange(undefined);
      return;
    }
    if (!peer) return;
    void action
      .run(() => peer.call("routines.autoApprove.set", { id: routineId, enabled: false }))
      .then((updated) => {
        if (updated) {
          summaryRemote.refresh();
          onAutoApproveUpdated?.();
        }
      });
  };

  const handleConfirmAutoApprove = (windowsAck: boolean) => {
    if (!routineId) {
      onPendingAutoApproveChange({
        enabled: true,
        confirmed: true,
        windowsWarningAcknowledged: windowsAck,
      });
      setConfirmOpen(false);
      return;
    }
    if (!peer) return;
    void action
      .run(() =>
        peer.call("routines.autoApprove.set", {
          id: routineId,
          enabled: true,
          confirmed: true,
          ...(requiresWindowsWarning ? { windowsWarningAcknowledged: windowsAck } : {}),
        }),
      )
      .then((updated) => {
        if (updated) {
          setConfirmOpen(false);
          summaryRemote.refresh();
          onAutoApproveUpdated?.();
        }
      });
  };

  const handleRevokeRecord = (recordId: string) => {
    if (!peer || !routineId || disabled || action.disabled) return;
    void action
      .run(() => peer.call("routines.preauth.revoke", { id: recordId }))
      .then((ok) => {
        if (ok) {
          summaryRemote.refresh();
          onPreauthUpdated?.();
        }
      });
  };

  const handleRevokeSecretGrant = (grantId: string) => {
    if (!peer || !routineId || disabled || action.disabled) return;
    void action
      .run(() => peer.call("routines.secretGrants.revoke", { id: grantId }))
      .then((ok) => {
        if (ok) {
          summaryRemote.refresh();
          onPreauthUpdated?.();
        }
      });
  };

  const handleRemoveDraftOp = (targetKey: string) => {
    onDraftPreauthChange(draftPreauth.filter((op) => operationKey(op) !== targetKey));
  };

  const handleComputerAppsChange = (nextApps: ComputerApp[]) => {
    if (disabled || action.disabled) return;
    if (!routineId) {
      const others = draftPreauth.filter((op) => op.category !== "computer");
      const perAppOps = nextApps
        .map((app) => computerPreauthOp([app]))
        .filter((op): op is RoutinePreauthInput => op !== undefined);
      onDraftPreauthChange([...others, ...perAppOps]);
      return;
    }
    if (!peer) return;
    const prevIds = new Set(appIds.map((id) => id.toLowerCase()));
    const nextIds = new Set(nextApps.map((app) => app.id.toLowerCase()));
    const added = nextApps.filter((app) => !prevIds.has(app.id.toLowerCase()));
    const removed = appIds.filter((id) => !nextIds.has(id.toLowerCase()));
    if (!added.length && !removed.length) return;

    void action
      .run(async () => {
        for (const app of added) {
          const op = computerPreauthOp([app]);
          if (op) await peer.call("routines.preauth.add", { routineId, operation: op });
        }
        if (removed.length) {
          const removedSet = new Set(removed.map((id) => id.toLowerCase()));
          for (const record of computerRecords) {
            if (record.operation.scope.kind !== "apps") continue;
            const recordApps = record.operation.scope.apps;
            if (!recordApps.some((id) => removedSet.has(id.toLowerCase()))) continue;
            await peer.call("routines.preauth.revoke", { id: record.id });
            // A legacy row may bundle multiple apps; re-add the surviving ones individually.
            const remaining = recordApps.filter((id) => !removedSet.has(id.toLowerCase()));
            for (const keepId of remaining) {
              const op = computerPreauthOp([{ id: keepId, name: keepId }]);
              if (op) await peer.call("routines.preauth.add", { routineId, operation: op });
            }
          }
        }
        return true;
      })
      .then((ok) => {
        if (ok) {
          summaryRemote.refresh();
          onPreauthUpdated?.();
        }
      });
  };

  const generalCount = routineId
    ? generalRecords.length + secretGrants.length
    : draftGeneralOps.length;
  const computerLevel = permissions?.effective?.levels.computer;
  const computerSupported = computerPreauthSupported();
  const canEditComputer = computerLevel !== "never" && computerSupported;
  const effectivePlatform = summary?.autoApprove.platform ?? platform;

  return (
    <section className={styles.formCard} data-mark="amber">
      <h2>{t("routines.section.permissions")}</h2>
      <p className={styles.note}>{t("routines.permissions.intro")}</p>
      <div className={styles.optRows}>
        <div className={styles.optRow}>
          <IconTile icon="shield" tone="green" size="lg" />
          <div className={styles.optText}>
            <strong>
              {t("routines.canDo.heading")}
              {generalCount > 0 ? ` (${generalCount})` : ""}
            </strong>
            {routineId && summaryRemote.loading && !summary && generalCount === 0 && (
              <small role="status">{t("common.loading")}</small>
            )}
            {generalCount === 0 && (!routineId || !summaryRemote.loading || !!summary) && (
              <small>{t("routines.canDo.emptyGuide")}</small>
            )}
          </div>
          {routineId && summaryRemote.error && (
            <div className={styles.optBody}>
              <p role="alert" className={styles.error}>
                {t(summaryRemote.error)}{" "}
                <Button variant="secondary" onClick={summaryRemote.refresh}>
                  {t("common.retry")}
                </Button>
              </p>
            </div>
          )}
          {generalCount > 0 && (
            <div className={styles.optBody}>
              <ul className={styles.permList}>
                {routineId
                  ? generalRecords.map((entry) => {
                      const title =
                        (entry.summary ? pickLocalized(entry.summary, language) : undefined) ??
                        operationText(entry.operation, t);
                      const subtitle = entry.invalidReason
                        ? t(invalidReasonKey(entry.invalidReason))
                        : isScriptPinned(entry.operation)
                          ? t("routines.canDo.scriptHint")
                          : t("routines.canDo.learnedHint");
                      return (
                        <li
                          key={entry.id}
                          className={`${styles.permItem} ${entry.invalidReason ? styles.invalid : ""}`}
                        >
                          <div className={styles.permItemText}>
                            <strong>{title}</strong>
                            <small className={entry.invalidReason ? styles.permWarn : undefined}>
                              {subtitle}
                            </small>
                          </div>
                          <Button
                            variant="ghost"
                            className={styles.revokeLink}
                            disabled={disabled || action.disabled}
                            onClick={() => handleRevokeRecord(entry.id)}
                          >
                            {t("routines.canDo.revokeShort")}
                          </Button>
                        </li>
                      );
                    })
                  : draftGeneralOps.map((op) => {
                      const key = operationKey(op);
                      return (
                        <li key={key} className={styles.permItem}>
                          <div className={styles.permItemText}>
                            <strong>{operationText(op, t)}</strong>
                            <small>
                              {isScriptPinned(op)
                                ? t("routines.canDo.scriptHint")
                                : t("routines.canDo.learnedHint")}
                            </small>
                          </div>
                          <Button
                            variant="ghost"
                            className={styles.revokeLink}
                            disabled={disabled}
                            onClick={() => handleRemoveDraftOp(key)}
                          >
                            {t("routines.canDo.revokeShort")}
                          </Button>
                        </li>
                      );
                    })}
                {routineId &&
                  secretGrants.map((grant) => (
                    <li key={grant.id} className={styles.permItem}>
                      <div className={styles.permItemText}>
                        <strong>{t("routines.canDo.secretGrant", { name: grant.name })}</strong>
                        <small>{t("routines.canDo.secretHint")}</small>
                      </div>
                      <Button
                        variant="ghost"
                        className={styles.revokeLink}
                        disabled={disabled || action.disabled}
                        onClick={() => handleRevokeSecretGrant(grant.id)}
                      >
                        {t("routines.canDo.revokeShort")}
                      </Button>
                    </li>
                  ))}
              </ul>
            </div>
          )}
        </div>

        <div className={styles.optRow}>
          <IconTile icon="bolt" tone="orange" size="lg" />
          <div className={styles.optText}>
            <strong>{t("routines.autoApprove.title")}</strong>
            <small>{t("routines.autoApprove.description")}</small>
            {!routineId && autoApproveEnabled && (
              <small className={styles.permAccent}>{t("routines.autoApprove.pendingNote")}</small>
            )}
          </div>
          <Switch
            label={t("routines.autoApprove.title")}
            checked={autoApproveEnabled}
            disabled={
              disabled || action.disabled || (!!routineId && summaryRemote.loading && !summary)
            }
            onCheckedChange={handleToggleAutoApprove}
          />
        </div>

        <div className={styles.optRow}>
          <IconTile icon="laptop" tone="violet" size="lg" />
          <div className={styles.optText}>
            <strong>{t("permissions.category.computer")}</strong>
            {computerLevel === "never" ? (
              <small>{t("computerUse.preauth.never")}</small>
            ) : !computerSupported ? (
              <small>{t("computerUse.preauth.pending")}</small>
            ) : selectedApps.length > 0 ? (
              <small>
                {t("routines.computerPreauth.selectedPrefix")}
                <strong className={styles.inlineStrong}>
                  {selectedApps.map((app) => app.name).join(t("computerUse.listSeparator"))}
                </strong>
                {t("routines.computerPreauth.selectedSuffix")}
              </small>
            ) : (
              <small>
                {t("routines.computerPreauth.emptyHint", {
                  example: t(platformExampleKey(effectivePlatform)),
                })}
              </small>
            )}
          </div>
          {canEditComputer && (
            <Button
              variant="secondary"
              disabled={disabled || action.disabled}
              aria-expanded={pickingApps}
              onClick={() => setPickingApps((open) => !open)}
            >
              {pickingApps
                ? t("computerUse.picker.done")
                : selectedApps.length > 0
                  ? t("routines.computerPreauth.editApps")
                  : t("routines.computerPreauth.chooseApps")}
            </Button>
          )}
          {canEditComputer && pickingApps && (
            <div className={styles.optBody}>
              <AppListEditor
                apps={selectedApps}
                onChange={handleComputerAppsChange}
                disabled={disabled || action.disabled}
              />
              <p className={styles.note}>{t("routines.computerPreauth.noCoordinates")}</p>
            </div>
          )}
        </div>
      </div>

      {action.error && !confirmOpen && (
        <p role="alert" className={styles.error}>
          {t(action.error)}
        </p>
      )}

      {confirmOpen && (
        <AutoApproveConfirmModal
          routineName={routineName}
          requiresWindowsWarning={requiresWindowsWarning}
          windowsWarningText={windowsWarningText}
          busy={action.busy}
          error={action.error}
          onConfirm={handleConfirmAutoApprove}
          onCancel={() => setConfirmOpen(false)}
        />
      )}
    </section>
  );
}
