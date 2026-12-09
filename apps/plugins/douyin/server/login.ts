// Connection-details QR sign-in controller for Douyin's official CLI.
// QR PNG bytes stay strictly in memory as a data URL returned to the desktop Connection Details
// panel — never written to chat, never logged, never audited, and never sent to mobile or IM.
import {
  type PluginSignInController,
  type PluginSignInStatus,
  readVerifiedTempPng,
  removeTempFile,
} from "@pibot/plugin-sdk";
import { Blocked, type DouyinService } from "./service.ts";

const MAX_LOGIN_WINDOW_MS = 10 * 60_000;
const MIN_INTERVAL_S = 2;
const MAX_QR_BYTES = 1024 * 1024;
/** The official usage notes the CLI requires next to every sign-in QR code. */
const USAGE_NOTES =
  "https://lf3-cdn-tos.draftstatic.com/obj/ies-hotsoon-draft/microapp/86028a46-aa98-44d8-96eb-7b6add11cbe9.html";

interface LoginState {
  status?: unknown;
  scanned?: unknown;
  qr_image_path?: unknown;
  expires_at?: unknown;
  retry_after_seconds?: unknown;
  interval_seconds?: unknown;
  nickname?: unknown;
  display_name?: unknown;
  account_name?: unknown;
  user?: { nickname?: unknown; display_name?: unknown };
}

interface AuthStatusData {
  logged_in?: unknown;
  reauthorization_required?: unknown;
  nickname?: unknown;
  display_name?: unknown;
  account_name?: unknown;
  user?: { nickname?: unknown; display_name?: unknown };
}

const pollSeconds = (value: unknown, fallback = MIN_INTERVAL_S) =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 60
    ? Math.max(value, MIN_INTERVAL_S)
    : Math.max(fallback, MIN_INTERVAL_S);

function parseExpiry(value: unknown): { iso?: string; deadlineMs: number } {
  const maxDeadline = Date.now() + MAX_LOGIN_WINDOW_MS;
  if (typeof value !== "string" || !value.trim())
    return { iso: new Date(maxDeadline).toISOString(), deadlineMs: maxDeadline };
  const parsed = Date.parse(value.trim().slice(0, 64));
  if (Number.isNaN(parsed))
    return { iso: new Date(maxDeadline).toISOString(), deadlineMs: maxDeadline };
  const bounded = Math.min(Math.max(parsed, Date.now() + 5_000), maxDeadline);
  return { iso: new Date(bounded).toISOString(), deadlineMs: bounded };
}

export function extractAccountDisplayName(data: unknown): string | undefined {
  if (!data || typeof data !== "object") return undefined;
  const record = data as AuthStatusData;
  for (const candidate of [
    record.nickname,
    record.display_name,
    record.account_name,
    record.user?.nickname,
    record.user?.display_name,
  ]) {
    if (typeof candidate === "string") {
      const trimmed = candidate.trim().slice(0, 120);
      if (trimmed) return trimmed;
    }
  }
  return undefined;
}

interface ActiveQrSession {
  qrDataUrl: string;
  expiresAt?: string;
  deadlineMs: number;
  pollIntervalSec: number;
  scanned: boolean;
}

export function createDouyinSignIn(service: DouyinService): PluginSignInController {
  let activeQr: ActiveQrSession | undefined;
  let starting: Promise<PluginSignInStatus> | undefined;

  async function readSignedInAccount(signal: AbortSignal): Promise<string | undefined> {
    const status = await service.run({ kind: "auth_status" }, signal).catch(() => undefined);
    return status?.ok ? extractAccountDisplayName(status.data) : undefined;
  }

  async function status(signal: AbortSignal): Promise<PluginSignInStatus> {
    const progress = service.installProgress();
    if (progress) return { state: "installing", progress, runtimeInstalled: false };
    try {
      const installed = await service.installedStatus(signal);
      if (!installed) {
        activeQr = undefined;
        return { state: "not_installed", runtimeInstalled: false };
      }
      if (activeQr && Date.now() < activeQr.deadlineMs) {
        return {
          state: activeQr.scanned ? "scanned" : "pending_qr",
          qrDataUrl: activeQr.qrDataUrl,
          ...(activeQr.expiresAt ? { expiresAt: activeQr.expiresAt } : {}),
          pollIntervalSec: activeQr.pollIntervalSec,
          usageNotesUrl: USAGE_NOTES,
          runtimeInstalled: true,
        };
      }
      const result = await service.run({ kind: "auth_status" }, signal);
      if (!result.ok) {
        if (result.code === "AUTH_REQUIRED") return { state: "signed_out", runtimeInstalled: true };
        if (result.code === "AUTH_EXPIRED" || result.code === "AUTH_DEVICE_CHANGED")
          return { state: "reauth_required", runtimeInstalled: true };
        return { state: "error", errorCode: result.code, runtimeInstalled: true };
      }
      const auth = result.data as AuthStatusData;
      if (auth.reauthorization_required === true)
        return { state: "reauth_required", runtimeInstalled: true };
      if (auth.logged_in === true) {
        activeQr = undefined;
        const accountDisplayName = extractAccountDisplayName(auth);
        return {
          state: "signed_in",
          ...(accountDisplayName ? { accountDisplayName } : {}),
          runtimeInstalled: true,
        };
      }
      return { state: "signed_out", runtimeInstalled: true };
    } catch (error) {
      if (error instanceof Blocked)
        return { state: "error", errorCode: error.message, runtimeInstalled: false };
      throw error;
    }
  }

  async function startNow(force: boolean, signal: AbortSignal): Promise<PluginSignInStatus> {
    try {
      await service.ensureInstalled(signal);
      const begin = await service.run({ kind: "login_begin", force }, signal);
      if (!begin.ok) return { state: "error", errorCode: begin.code, runtimeInstalled: true };
      const data = begin.data as LoginState;
      if (data.status === "success") {
        activeQr = undefined;
        const accountDisplayName =
          extractAccountDisplayName(data) ?? (await readSignedInAccount(signal));
        return {
          state: "signed_in",
          ...(accountDisplayName ? { accountDisplayName } : {}),
          runtimeInstalled: true,
        };
      }
      if (data.status !== "pending")
        return { state: "error", errorCode: "INVALID_RESPONSE", runtimeInstalled: true };

      const stateDir = service.stateDir();
      const qr = stateDir
        ? await readVerifiedTempPng({
            filePath: data.qr_image_path,
            stateDir,
            platform: service.platform,
            signal,
            maxBytes: MAX_QR_BYTES,
          })
        : undefined;
      if (!qr) return { state: "error", errorCode: "INVALID_RESPONSE", runtimeInstalled: true };
      // Immediately remove the temporary PNG on disk once encoded into the in-memory data URL.
      await removeTempFile(qr.path);

      const { iso: expiresAt, deadlineMs } = parseExpiry(data.expires_at);
      const pollIntervalSec = pollSeconds(data.retry_after_seconds ?? data.interval_seconds);
      const qrDataUrl = `data:image/png;base64,${qr.base64}`;
      activeQr = { qrDataUrl, expiresAt, deadlineMs, pollIntervalSec, scanned: false };
      return {
        state: "pending_qr",
        qrDataUrl,
        ...(expiresAt ? { expiresAt } : {}),
        pollIntervalSec,
        usageNotesUrl: USAGE_NOTES,
        runtimeInstalled: true,
      };
    } catch (error) {
      if (error instanceof Blocked) {
        const installed = Boolean(await service.installedStatus(signal).catch(() => undefined));
        return { state: "error", errorCode: error.message, runtimeInstalled: installed };
      }
      throw error;
    }
  }

  function start(input: { force?: boolean }, signal: AbortSignal): Promise<PluginSignInStatus> {
    if (starting) return starting;
    const work = startNow(input.force === true, signal).finally(() => {
      if (starting === work) starting = undefined;
    });
    starting = work;
    return work;
  }

  // The official CLI forbids concurrent `--complete` calls; two open drawers (or a slow check
  // overlapping the next tick) would otherwise race, and the loser's error would replace the
  // winner's success on screen.
  let polling: Promise<PluginSignInStatus> | undefined;
  function poll(signal: AbortSignal): Promise<PluginSignInStatus> {
    if (polling) return polling;
    const work = pollNow(signal).finally(() => {
      if (polling === work) polling = undefined;
    });
    polling = work;
    return work;
  }

  /** A failed check may still have finished the sign-in (another check won the race). */
  async function settledAfterFailure(
    fallback: PluginSignInStatus,
    signal: AbortSignal,
  ): Promise<PluginSignInStatus> {
    const auth = await service.run({ kind: "auth_status" }, signal).catch(() => undefined);
    if (!auth?.ok) return fallback;
    const data = auth.data as AuthStatusData;
    if (data.logged_in !== true || data.reauthorization_required === true) return fallback;
    activeQr = undefined;
    const accountDisplayName = extractAccountDisplayName(data);
    return {
      state: "signed_in",
      ...(accountDisplayName ? { accountDisplayName } : {}),
      runtimeInstalled: true,
    };
  }

  async function pollNow(signal: AbortSignal): Promise<PluginSignInStatus> {
    const progress = service.installProgress();
    if (progress) return { state: "installing", progress, runtimeInstalled: false };
    if (!activeQr) return status(signal);
    if (Date.now() >= activeQr.deadlineMs) {
      activeQr = undefined;
      return { state: "expired", runtimeInstalled: true };
    }
    try {
      const check = await service.run({ kind: "login_complete" }, signal);
      if (!check.ok) {
        if (check.code === "AUTH_EXPIRED" || check.code === "AUTH_NO_PENDING") {
          activeQr = undefined;
          return settledAfterFailure({ state: "expired", runtimeInstalled: true }, signal);
        }
        if (check.code === "AUTH_DENIED") {
          activeQr = undefined;
          return { state: "error", errorCode: "AUTH_DENIED", runtimeInstalled: true };
        }
        if (check.retryable || check.code === "REQUEST_TIMEOUT") {
          return {
            state: activeQr.scanned ? "scanned" : "pending_qr",
            qrDataUrl: activeQr.qrDataUrl,
            ...(activeQr.expiresAt ? { expiresAt: activeQr.expiresAt } : {}),
            pollIntervalSec: activeQr.pollIntervalSec,
            usageNotesUrl: USAGE_NOTES,
            runtimeInstalled: true,
          };
        }
        activeQr = undefined;
        return settledAfterFailure(
          { state: "error", errorCode: check.code, runtimeInstalled: true },
          signal,
        );
      }
      const data = check.data as LoginState;
      if (data.status === "success") {
        activeQr = undefined;
        const accountDisplayName =
          extractAccountDisplayName(data) ?? (await readSignedInAccount(signal));
        return {
          state: "signed_in",
          ...(accountDisplayName ? { accountDisplayName } : {}),
          runtimeInstalled: true,
        };
      }
      const scanned =
        data.scanned === true || data.status === "scanned" || data.status === "confirming";
      activeQr.scanned = scanned || activeQr.scanned;
      activeQr.pollIntervalSec = pollSeconds(
        data.retry_after_seconds ?? data.interval_seconds,
        activeQr.pollIntervalSec,
      );
      return {
        state: activeQr.scanned ? "scanned" : "pending_qr",
        qrDataUrl: activeQr.qrDataUrl,
        ...(activeQr.expiresAt ? { expiresAt: activeQr.expiresAt } : {}),
        pollIntervalSec: activeQr.pollIntervalSec,
        usageNotesUrl: USAGE_NOTES,
        runtimeInstalled: true,
      };
    } catch (error) {
      if (error instanceof Blocked) {
        activeQr = undefined;
        return { state: "error", errorCode: error.message, runtimeInstalled: false };
      }
      throw error;
    }
  }

  async function signOut(
    input: { removeRuntime?: boolean },
    signal: AbortSignal,
  ): Promise<PluginSignInStatus> {
    activeQr = undefined;
    if (input.removeRuntime) {
      await service.disconnect(signal);
      return { state: "not_installed", runtimeInstalled: false };
    }
    await service.signOutOnly(signal);
    const installed = Boolean(await service.installedStatus(signal).catch(() => undefined));
    return {
      state: installed ? "signed_out" : "not_installed",
      runtimeInstalled: installed,
    };
  }

  return { status, start, poll, signOut };
}
