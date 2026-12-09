import type { AppInfo as CuaAppInfo } from "@trycua/cua-driver";
import { ComputerError } from "../core/errors.ts";

/*
 * One shared Cua app list for the Windows driver. Cua's Windows list_apps also enumerates every
 * installed app (Start-menu shortcuts and the package store); the first enumeration after start
 * can take many seconds, and each caller (the grant check's installed list, then its name lookup,
 * then list_apps) used to start its own while the previous one was still running. Callers now
 * wait on the read already in flight, and installed-app questions (names, launch paths) take
 * a recent list instead of enumerating again.
 *
 * The shared read carries its own AbortController so one caller giving up only cancels its own
 * wait; the underlying read is aborted only when every foreground waiter aborts (with no
 * background warm/refresh holding it) or when the driver releases.
 */

// Installed apps change only when something is installed or removed.
const INSTALLED_FRESH_MS = 60_000;
// Older than this, an installed-app question waits for a new list instead of using the old one.
const INSTALLED_STALE_MS = 10 * 60_000;

export interface WindowsAppListSource {
  read(signal?: AbortSignal): Promise<CuaAppInfo[]>;
  /** Stops any idle/active off-thread helper while keeping the source reusable for future calls. */
  release?(): Promise<void> | void;
}

interface PendingRead {
  promise: Promise<CuaAppInfo[]>;
  controller: AbortController;
  waiters: Set<symbol>;
  background: boolean;
}

export function createWindowsAppList(
  read: (signal?: AbortSignal) => Promise<CuaAppInfo[]>,
  options?: { onRelease?: () => Promise<void> | void },
) {
  let last: { at: number; apps: CuaAppInfo[] } | undefined;
  let pending: PendingRead | undefined;

  const startRead = (background: boolean): PendingRead => {
    if (pending) {
      if (background) pending.background = true;
      return pending;
    }
    const controller = new AbortController();
    const started = read(controller.signal).then((apps) => {
      last = { at: Date.now(), apps };
      return apps;
    });
    const entry: PendingRead = {
      promise: started,
      controller,
      waiters: new Set(),
      background,
    };
    pending = entry;
    const clear = () => {
      if (pending === entry) pending = undefined;
    };
    // Attaching both handlers also ensures aborting the shared controller never leaks an
    // unhandled rejection after all foreground waiters have already rejected.
    started.then(clear, clear);
    return entry;
  };

  const waitOn = (entry: PendingRead, signal: AbortSignal | undefined): Promise<CuaAppInfo[]> => {
    if (signal?.aborted) return Promise.reject(new ComputerError("cancelled", "list_apps"));
    const token = Symbol();
    entry.waiters.add(token);
    if (!signal) {
      return entry.promise.finally(() => {
        entry.waiters.delete(token);
      });
    }
    return new Promise<CuaAppInfo[]>((resolve, reject) => {
      const abort = () => {
        entry.waiters.delete(token);
        if (entry.waiters.size === 0 && !entry.background) {
          if (pending === entry) pending = undefined;
          entry.controller.abort();
        }
        reject(new ComputerError("cancelled", "list_apps"));
      };
      signal.addEventListener("abort", abort, { once: true });
      entry.promise.then(
        (value) => {
          signal.removeEventListener("abort", abort);
          entry.waiters.delete(token);
          resolve(value);
        },
        (error: unknown) => {
          signal.removeEventListener("abort", abort);
          entry.waiters.delete(token);
          reject(error);
        },
      );
    });
  };

  const inBackground = () => {
    startRead(true).promise.catch(() => {
      // A failed background refresh keeps the previous list; the next question tries again.
    });
  };

  return {
    /** Running apps: a list being read right now answers this call as well. */
    current(signal?: AbortSignal): Promise<CuaAppInfo[]> {
      if (signal?.aborted) return Promise.reject(new ComputerError("cancelled", "list_apps"));
      return waitOn(startRead(false), signal);
    },
    /** Installed apps: a recent list answers at once; an older one is refreshed behind it. */
    installed(signal?: AbortSignal): Promise<CuaAppInfo[]> {
      if (signal?.aborted) return Promise.reject(new ComputerError("cancelled", "list_apps"));
      const age = last ? Date.now() - last.at : Number.POSITIVE_INFINITY;
      if (last && age < INSTALLED_FRESH_MS) return Promise.resolve(last.apps);
      if (last && age < INSTALLED_STALE_MS) {
        inBackground();
        return Promise.resolve(last.apps);
      }
      return waitOn(startRead(false), signal);
    },
    /** Starts the first enumeration early, so the first grant check does not wait for all of it. */
    warm() {
      if (!last) inBackground();
    },
    /** Cancels any in-flight enumeration and stops any off-thread helper. */
    async release() {
      const active = pending;
      pending = undefined;
      active?.controller.abort();
      await options?.onRelease?.();
    },
  };
}
