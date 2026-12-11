// Generic in-drawer sign-in card for trusted built-in plugins declaring `auth: "plugin"`
// and `signIn: { kind: "qr" }`. QR data URLs stay strictly in desktop memory: polling runs
// with an AbortSignal + hard deadline and stops immediately when the drawer closes.
import {
  type PluginSignInDeclaration,
  type PluginSignInStatus,
  RpcError,
  RpcErrorCodes,
} from "@pibot/plugins-contract/full";
import { SettingsLine, SettingsSection, useRpc, useSettings } from "@pibot/renderer-kit";
import { Button, Chip, Icon } from "@pibot/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import styles from "./connectors.module.css";

const MAX_POLL_WINDOW_MS = 10 * 60_000;
const PROGRESS_POLL_MS = 500;
const START_INSTALLED_TIMEOUT_MS = 75_000;
const START_INSTALL_TIMEOUT_MS = 210_000;

export function signInFailureCode(error: unknown): "REQUEST_TIMEOUT" | "unknown" {
  if (error instanceof RpcError && error.code === RpcErrorCodes.timeout) return "REQUEST_TIMEOUT";
  if (error instanceof DOMException && error.name === "TimeoutError") return "REQUEST_TIMEOUT";
  if (error instanceof Error && error.name === "TimeoutError") return "REQUEST_TIMEOUT";
  return "unknown";
}

export function normalizePluginSignInStatus(next: PluginSignInStatus): PluginSignInStatus {
  if ((next.state === "pending_qr" || next.state === "scanned") && !next.qrDataUrl) {
    return {
      state: "error",
      errorCode: "INVALID_RESPONSE",
      runtimeInstalled: next.runtimeInstalled ?? true,
    };
  }
  return next;
}

const KNOWN_ERROR_KEYS = {
  douyin_download_failed: "connectors.signIn.error.douyin_download_failed",
  douyin_checksum_mismatch: "connectors.signIn.error.douyin_checksum_mismatch",
  douyin_archive_invalid: "connectors.signIn.error.douyin_archive_invalid",
  douyin_install_changed: "connectors.signIn.error.douyin_install_changed",
  AUTH_DENIED: "connectors.signIn.error.AUTH_DENIED",
  AUTH_PENDING_CONFLICT: "connectors.signIn.error.AUTH_PENDING_CONFLICT",
  REQUEST_TIMEOUT: "connectors.signIn.error.REQUEST_TIMEOUT",
  REQUEST_FAILED: "connectors.signIn.error.REQUEST_FAILED",
} as const;

function formatClock(iso: string | undefined): string | undefined {
  if (!iso) return undefined;
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return undefined;
  return new Date(parsed).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function ConnectorSignIn({
  connectorId,
  name,
  signIn,
  autoStart = false,
  disabled = false,
  known,
  changed,
}: {
  connectorId: string;
  name: string;
  signIn: PluginSignInDeclaration;
  /**
   * The state Pi Bot last recorded. Shown at once, because the live check may first have to start
   * the plugin and its program (seconds); the live answer replaces it.
   */
  known?: "signed_in" | "signed_out" | "reauth_required";
  autoStart?: boolean;
  disabled?: boolean;
  changed(): void;
}) {
  const { t } = useSettings();
  const { peer } = useRpc();
  const [status, setStatus] = useState<PluginSignInStatus | undefined>(() =>
    known ? { state: known, runtimeInstalled: true } : undefined,
  );
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  const actionAbort = useRef<AbortController | undefined>(undefined);
  const pollAbort = useRef<AbortController | undefined>(undefined);
  const autoStartedFor = useRef<string | undefined>(undefined);
  const changedRef = useRef(changed);
  changedRef.current = changed;
  const statusRef = useRef(status);
  statusRef.current = status;

  const stopPolling = useCallback(() => {
    pollAbort.current?.abort();
    pollAbort.current = undefined;
  }, []);

  const applyStatus = useCallback((next: PluginSignInStatus) => {
    if (!mounted.current) return;
    const normalized = normalizePluginSignInStatus(next);
    statusRef.current = normalized;
    setStatus(normalized);
    if (
      normalized.state === "signed_in" ||
      normalized.state === "signed_out" ||
      normalized.state === "not_installed"
    )
      changedRef.current();
  }, []);

  const loadStatus = useCallback(async () => {
    if (!peer) return;
    const controller = new AbortController();
    actionAbort.current?.abort();
    actionAbort.current = controller;
    setBusy(false);
    setLoading(true);
    try {
      const result = await peer.call(
        "connectors.signIn.status",
        { id: connectorId },
        { signal: controller.signal, timeoutMs: 20_000 },
      );
      if (!controller.signal.aborted && mounted.current) {
        const normalized = normalizePluginSignInStatus(result);
        statusRef.current = normalized;
        setStatus(normalized);
      }
    } catch (error) {
      if (!controller.signal.aborted && mounted.current) {
        const next: PluginSignInStatus = { state: "error", errorCode: signInFailureCode(error) };
        statusRef.current = next;
        setStatus(next);
      }
    } finally {
      if (mounted.current && actionAbort.current === controller) {
        actionAbort.current = undefined;
        setLoading(false);
      }
    }
  }, [connectorId, peer]);

  const startSignIn = useCallback(
    async (force = false) => {
      if (!peer) return;
      stopPolling();
      const controller = new AbortController();
      actionAbort.current?.abort();
      actionAbort.current = controller;
      const needsInstall = !statusRef.current?.runtimeInstalled;
      setBusy(true);
      setLoading(false);
      if (needsInstall) {
        const installing: PluginSignInStatus = {
          state: "installing",
          progress: { phase: "downloading", percent: 0 },
          runtimeInstalled: false,
        };
        statusRef.current = installing;
        setStatus(installing);
      }
      // Poll live install progress only while `start` downloads and verifies the pinned binary.
      let progressTimer: ReturnType<typeof setInterval> | undefined;
      if (needsInstall) {
        progressTimer = setInterval(() => {
          if (controller.signal.aborted || !mounted.current) return;
          void peer
            .call(
              "connectors.signIn.status",
              { id: connectorId },
              { signal: controller.signal, timeoutMs: 5_000 },
            )
            .then((progressState) => {
              if (controller.signal.aborted || !mounted.current) return;
              if (progressState.state === "installing") {
                statusRef.current = progressState;
                setStatus(progressState);
              } else if (progressTimer !== undefined) {
                clearInterval(progressTimer);
                progressTimer = undefined;
              }
            })
            .catch(() => undefined);
        }, PROGRESS_POLL_MS);
      }
      try {
        const result = await peer.call(
          "connectors.signIn.start",
          { id: connectorId, ...(force ? { force: true } : {}) },
          {
            signal: controller.signal,
            timeoutMs: needsInstall ? START_INSTALL_TIMEOUT_MS : START_INSTALLED_TIMEOUT_MS,
          },
        );
        if (!controller.signal.aborted) applyStatus(result);
      } catch (error) {
        if (!controller.signal.aborted && mounted.current) {
          const next: PluginSignInStatus = {
            state: "error",
            errorCode: signInFailureCode(error),
            runtimeInstalled: statusRef.current?.runtimeInstalled,
          };
          statusRef.current = next;
          setStatus(next);
        }
      } finally {
        if (progressTimer !== undefined) clearInterval(progressTimer);
        if (mounted.current && actionAbort.current === controller) {
          actionAbort.current = undefined;
          setBusy(false);
        }
      }
    },
    [applyStatus, connectorId, peer, stopPolling],
  );

  const runSignOut = useCallback(
    async (removeRuntime: boolean) => {
      if (!peer) return;
      stopPolling();
      const controller = new AbortController();
      actionAbort.current?.abort();
      actionAbort.current = controller;
      setBusy(true);
      try {
        const result = await peer.call(
          "connectors.signIn.signOut",
          { id: connectorId, removeRuntime },
          { signal: controller.signal, timeoutMs: 30_000 },
        );
        if (!controller.signal.aborted) applyStatus(result);
      } catch (error) {
        if (!controller.signal.aborted && mounted.current) {
          const next: PluginSignInStatus = {
            state: "error",
            errorCode: signInFailureCode(error),
            runtimeInstalled: statusRef.current?.runtimeInstalled,
          };
          statusRef.current = next;
          setStatus(next);
        }
      } finally {
        if (mounted.current && actionAbort.current === controller) {
          actionAbort.current = undefined;
          setBusy(false);
        }
      }
    },
    [applyStatus, connectorId, peer, stopPolling],
  );

  useEffect(() => {
    mounted.current = true;
    if (autoStart && autoStartedFor.current !== connectorId) {
      autoStartedFor.current = connectorId;
      void startSignIn(false);
    } else {
      void loadStatus();
    }
    return () => {
      mounted.current = false;
      actionAbort.current?.abort();
      stopPolling();
    };
  }, [autoStart, connectorId, loadStatus, startSignIn, stopPolling]);

  // Serial QR polling with bounded deadline; aborts immediately on drawer close or state change.
  const waitingQr = status?.state === "pending_qr" || status?.state === "scanned";
  const pollIntervalSec = Math.max(status?.pollIntervalSec ?? 2, 2);
  const qrExpiresAt = status?.expiresAt;
  useEffect(() => {
    if (!peer || !waitingQr) return;
    const controller = new AbortController();
    pollAbort.current?.abort();
    pollAbort.current = controller;
    const parsedExpiry = qrExpiresAt ? Date.parse(qrExpiresAt) : Number.NaN;
    const deadline = Number.isNaN(parsedExpiry)
      ? Date.now() + MAX_POLL_WINDOW_MS
      : Math.min(parsedExpiry, Date.now() + MAX_POLL_WINDOW_MS);
    let timer: ReturnType<typeof setTimeout> | undefined;

    const scheduleNext = (seconds: number) => {
      if (controller.signal.aborted || !mounted.current) return;
      if (Date.now() >= deadline) {
        setStatus((current) => ({
          state: "expired",
          runtimeInstalled: current?.runtimeInstalled ?? true,
        }));
        return;
      }
      timer = setTimeout(async () => {
        if (controller.signal.aborted || !mounted.current) return;
        try {
          const next = await peer.call(
            "connectors.signIn.poll",
            { id: connectorId },
            { signal: controller.signal, timeoutMs: 20_000 },
          );
          if (controller.signal.aborted || !mounted.current) return;
          applyStatus(next);
          if (next.state === "pending_qr" || next.state === "scanned")
            scheduleNext(Math.max(next.pollIntervalSec ?? seconds, 2));
        } catch {
          if (!controller.signal.aborted && mounted.current) scheduleNext(seconds);
        }
      }, seconds * 1000);
    };

    scheduleNext(pollIntervalSec);
    return () => {
      clearTimeout(timer);
      controller.abort();
      if (pollAbort.current === controller) pollAbort.current = undefined;
    };
  }, [applyStatus, connectorId, peer, pollIntervalSec, qrExpiresAt, waitingQr]);

  const usageNotesUrl = status?.usageNotesUrl ?? signIn.usageNotesUrl;
  const errorKey =
    status?.errorCode && status.errorCode in KNOWN_ERROR_KEYS
      ? KNOWN_ERROR_KEYS[status.errorCode as keyof typeof KNOWN_ERROR_KEYS]
      : ("connectors.signIn.error.unknown" as const);
  const expiryClock = formatClock(status?.expiresAt);

  return (
    <SettingsSection title={t("connectors.signIn.title")}>
      {loading && !status && <SettingsLine>{t("common.loading")}</SettingsLine>}

      {status?.state === "installing" && (
        <div className={styles.signInBox} role="status" aria-live="polite">
          <div className={styles.signInHead}>
            <strong>
              {t(`connectors.signIn.installing.${status.progress?.phase ?? "downloading"}`)}
            </strong>
            {status.progress?.percent !== undefined && (
              <span className={styles.note}>
                {t("connectors.signIn.installing.percent", {
                  percent: String(status.progress.percent),
                })}
              </span>
            )}
          </div>
          <div
            className={styles.progressTrack}
            role="progressbar"
            aria-valuenow={status.progress?.percent ?? 0}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div
              className={styles.progressFill}
              style={{ width: `${Math.max(4, Math.min(100, status.progress?.percent ?? 10))}%` }}
            />
          </div>
          <div className={styles.signInActions}>
            <Button
              variant="secondary"
              onClick={() => {
                actionAbort.current?.abort();
                setBusy(false);
                void loadStatus();
              }}
            >
              {t("common.cancel")}
            </Button>
          </div>
        </div>
      )}

      {(status?.state === "pending_qr" || status?.state === "scanned") && status.qrDataUrl && (
        <div className={styles.signInBox} role="status" aria-live="polite">
          <div className={styles.signInHead}>
            <strong>{t("connectors.signIn.scanWithApp", { name })}</strong>
            <Chip tone={status.state === "scanned" ? "blue" : "warn"}>
              {t(
                status.state === "scanned"
                  ? "connectors.signIn.scanned"
                  : "connectors.signIn.waitingScan",
              )}
            </Chip>
          </div>
          <div className={styles.signInQrFrame}>
            <img
              className={styles.signInQrImg}
              src={status.qrDataUrl}
              alt={t("connectors.signIn.scanWithApp", { name })}
            />
          </div>
          {expiryClock && (
            <p className={styles.note}>{t("connectors.signIn.expiresAt", { time: expiryClock })}</p>
          )}
          {usageNotesUrl && (
            <a className={styles.signInLink} href={usageNotesUrl} target="_blank" rel="noreferrer">
              {t("connectors.signIn.usageNotes")}
              <Icon name="link" size={13} />
            </a>
          )}
          <div className={styles.signInActions}>
            <Button
              variant="secondary"
              disabled={disabled || busy}
              onClick={() => void startSignIn(false)}
            >
              {t("connectors.signIn.action.refreshQr")}
            </Button>
          </div>
        </div>
      )}

      {status?.state === "expired" && (
        <div className={styles.signInBox} role="status">
          <div className={styles.signInHead}>
            <Chip tone="warn">{t("connectors.signIn.expired")}</Chip>
          </div>
          <div className={styles.signInActions}>
            <Button
              variant="primary"
              loading={busy}
              disabled={disabled || busy}
              onClick={() => void startSignIn(false)}
            >
              {t("connectors.signIn.action.refreshQr")}
            </Button>
          </div>
        </div>
      )}

      {status?.state === "signed_in" && (
        <div className={styles.signInBox} role="status">
          <div className={styles.signInHead}>
            <Chip tone="ok">
              <Icon name="check" size={11} strokeWidth={3} />
              {status.accountDisplayName
                ? t("connectors.signIn.signedInAs", { account: status.accountDisplayName })
                : t("connectors.signIn.signedIn")}
            </Chip>
          </div>
          <div className={styles.signInActions}>
            <Button
              variant="secondary"
              disabled={disabled || busy}
              onClick={() => void runSignOut(false)}
            >
              {t("connectors.signIn.action.signOut")}
            </Button>
            {signIn.supportsRemoveRuntime && (
              <Button
                variant="secondary"
                className={styles.dangerButton}
                disabled={disabled || busy}
                onClick={() => void runSignOut(true)}
              >
                {t("connectors.signIn.action.removeRuntime")}
              </Button>
            )}
          </div>
        </div>
      )}

      {(status?.state === "not_installed" ||
        status?.state === "signed_out" ||
        status?.state === "reauth_required") && (
        <div className={styles.signInBox}>
          <p className={styles.note}>
            {t(
              status.state === "not_installed"
                ? "connectors.signIn.notInstalled"
                : status.state === "reauth_required"
                  ? "connectors.signIn.reauthRequired"
                  : "connectors.signIn.signedOut",
            )}
          </p>
          <div className={styles.signInActions}>
            <Button
              variant="primary"
              loading={busy}
              disabled={disabled || busy}
              onClick={() => void startSignIn(false)}
            >
              {t(
                status.state === "not_installed"
                  ? "connectors.signIn.action.downloadAndSignIn"
                  : "connectors.signIn.action.start",
              )}
            </Button>
            {signIn.supportsRemoveRuntime && status.runtimeInstalled && (
              <Button
                variant="secondary"
                className={styles.dangerButton}
                disabled={disabled || busy}
                onClick={() => void runSignOut(true)}
              >
                {t("connectors.signIn.action.removeRuntime")}
              </Button>
            )}
          </div>
        </div>
      )}

      {status?.state === "error" && (
        <div className={`${styles.warn} ${styles.stack}`} role="alert">
          <p>{t(errorKey)}</p>
          <div className={styles.signInActions}>
            <Button
              variant="primary"
              loading={busy}
              disabled={disabled || busy}
              onClick={() => void startSignIn(false)}
            >
              {t("connectors.signIn.action.retry")}
            </Button>
            {signIn.supportsRemoveRuntime && status.runtimeInstalled && (
              <Button
                variant="secondary"
                className={styles.dangerButton}
                disabled={disabled || busy}
                onClick={() => void runSignOut(true)}
              >
                {t("connectors.signIn.action.removeRuntime")}
              </Button>
            )}
          </div>
        </div>
      )}
    </SettingsSection>
  );
}
