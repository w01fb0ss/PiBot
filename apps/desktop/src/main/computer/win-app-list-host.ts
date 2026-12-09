/*
 * Electron main-process host adapter for off-thread Windows app enumeration.
 * Spawns `win-app-list-worker.js` via Electron `utilityProcess.fork`, enforces a per-call timeout
 * and AbortSignal cancellation, isolates native crashes from the main process, and reclaims the
 * worker after a short idle period or on release/dispose.
 */
import { join } from "node:path";
import { ComputerError, type WindowsAppListSource } from "@pibot/computer";
import type { Logger } from "@pibot/observability";
import type { AppInfo as CuaAppInfo } from "@trycua/cua-driver";
import { utilityProcess } from "electron";
import { WinAppListReplySchema, type WinAppListRequest } from "./win-app-list-protocol.ts";

const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_IDLE_MS = 5_000;
const SHUTDOWN_GRACE_MS = 2_000;

type ExitReason =
  | "idle"
  | "release"
  | "dispose"
  | "timeout"
  | "cancelled"
  | "invalid_reply"
  | "unexpected";

interface ManagedWorker {
  proc: Electron.UtilityProcess;
  exitReason: ExitReason;
  exited: Promise<void>;
}

interface PendingCall {
  id: number;
  worker: ManagedWorker;
  resolve(apps: CuaAppInfo[]): void;
  reject(error: Error): void;
  timer: ReturnType<typeof setTimeout>;
  signal?: AbortSignal;
  onAbort?: () => void;
}

export interface WindowsAppListHost extends WindowsAppListSource {
  /** Permanently shuts down the adapter and any active worker (host shutdown / quit). */
  dispose(): Promise<void>;
}

export function createWindowsAppListHost(options: {
  outputDir: string;
  logger: Pick<Logger, "info" | "warn">;
  timeoutMs?: number;
  idleMs?: number;
}): WindowsAppListHost {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const idleMs = options.idleMs ?? DEFAULT_IDLE_MS;
  const entryPath = join(options.outputDir, "win-app-list-worker.js");

  let worker: ManagedWorker | undefined;
  let pending: PendingCall | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let stopping: Promise<void> | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  let disposed = false;
  let nextId = 1;

  const clearPending = (): PendingCall | undefined => {
    const current = pending;
    if (!current) return undefined;
    pending = undefined;
    clearTimeout(current.timer);
    if (current.signal && current.onAbort)
      current.signal.removeEventListener("abort", current.onAbort);
    return current;
  };

  const forceKill = (target: ManagedWorker, reason: ExitReason) => {
    if (target.exitReason === "unexpected") target.exitReason = reason;
    if (worker === target) {
      worker = undefined;
      clearTimeout(idleTimer);
      idleTimer = undefined;
    }
    try {
      target.proc.kill();
    } catch {
      // Worker may already have exited before kill() was invoked.
    }
  };

  const stopWorker = (reason: "idle" | "release" | "dispose"): Promise<void> => {
    clearTimeout(idleTimer);
    idleTimer = undefined;
    const activeCall = clearPending();
    if (activeCall) {
      activeCall.reject(
        new ComputerError(
          "cancelled",
          reason === "dispose" ? "win_app_list_disposed" : "win_app_list_released",
        ),
      );
      forceKill(activeCall.worker, reason);
      return activeCall.worker.exited;
    }
    const target = worker;
    if (!target) return stopping ?? Promise.resolve();
    worker = undefined;
    if (target.exitReason === "unexpected") target.exitReason = reason;
    const shutdown = (async () => {
      let grace: ReturnType<typeof setTimeout> | undefined;
      try {
        const message: WinAppListRequest = { type: "shutdown" };
        target.proc.postMessage(message);
        grace = setTimeout(() => {
          try {
            target.proc.kill();
          } catch {
            // Already exited.
          }
        }, SHUTDOWN_GRACE_MS);
        grace.unref?.();
        await Promise.race([
          target.exited,
          new Promise<void>((resolve) => setTimeout(resolve, SHUTDOWN_GRACE_MS + 500)),
        ]);
      } catch {
        try {
          target.proc.kill();
        } catch {
          // Already exited.
        }
      } finally {
        clearTimeout(grace);
      }
    })();
    stopping = shutdown;
    void shutdown.finally(() => {
      if (stopping === shutdown) stopping = undefined;
    });
    return shutdown;
  };

  const scheduleIdle = () => {
    clearTimeout(idleTimer);
    if (!worker || pending || disposed) return;
    idleTimer = setTimeout(() => {
      idleTimer = undefined;
      if (!pending && worker) void stopWorker("idle");
    }, idleMs);
    idleTimer.unref?.();
  };

  const spawnWorker = (): ManagedWorker => {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      CUA_DRIVER_RS_TELEMETRY_ENABLED: "false",
      CUA_TELEMETRY_ENABLED: "false",
      CUA_DRIVER_RS_UPDATE_CHECK: "false",
      CUA_DRIVER_DISABLE_RUN_SCRIPT: "1",
    };
    const proc = utilityProcess.fork(entryPath, [], {
      env,
      serviceName: "Pi Bot App List",
      stdio: "ignore",
    });
    let resolveExit = () => {};
    const exited = new Promise<void>((resolve) => {
      resolveExit = resolve;
    });
    const managed: ManagedWorker = { proc, exitReason: "unexpected", exited };

    proc.once("spawn", () => {
      options.logger.info(
        JSON.stringify({
          module: "computer",
          event: "win_app_list_worker_spawned",
          pid: proc.pid ?? null,
        }),
      );
    });

    proc.on("message", (raw: unknown) => {
      const parsed = WinAppListReplySchema.safeParse(raw);
      if (!parsed.success) {
        options.logger.warn(
          JSON.stringify({
            module: "computer",
            event: "win_app_list_invalid_reply",
          }),
        );
        const current = pending?.worker === managed ? clearPending() : undefined;
        forceKill(managed, "invalid_reply");
        current?.reject(new ComputerError("driver_error", "win_app_list_invalid_reply"));
        return;
      }
      const reply = parsed.data;
      if (reply.type === "shutdown_ack") return;
      if (!pending || pending.worker !== managed || pending.id !== reply.id) return;
      const current = clearPending();
      if (!current) return;
      if (reply.type === "result") {
        options.logger.info(
          JSON.stringify({
            module: "computer",
            event: "win_app_list_completed",
            count: reply.apps.length,
            durationMs: reply.durationMs,
          }),
        );
        scheduleIdle();
        current.resolve(reply.apps);
        return;
      }
      options.logger.warn(
        JSON.stringify({
          module: "computer",
          event: "win_app_list_failed",
          code: reply.code,
          detail: reply.detail,
        }),
      );
      scheduleIdle();
      current.reject(new ComputerError(reply.code, reply.detail));
    });

    proc.once("exit", (code) => {
      if (worker === managed) {
        worker = undefined;
        clearTimeout(idleTimer);
        idleTimer = undefined;
      }
      const reason = managed.exitReason;
      const log = reason === "unexpected" ? options.logger.warn : options.logger.info;
      log(
        JSON.stringify({
          module: "computer",
          event: "win_app_list_worker_exited",
          reason,
          code,
        }),
      );
      if (pending?.worker === managed) {
        const current = clearPending();
        current?.reject(new ComputerError("driver_error", "win_app_list_worker_exited"));
      }
      resolveExit();
    });

    worker = managed;
    return managed;
  };

  const runOnce = async (signal?: AbortSignal): Promise<CuaAppInfo[]> => {
    if (stopping) await stopping;
    if (disposed || signal?.aborted) throw new ComputerError("cancelled", "win_app_list_cancelled");
    clearTimeout(idleTimer);
    idleTimer = undefined;
    let active: ManagedWorker;
    try {
      active = worker ?? spawnWorker();
    } catch {
      options.logger.warn(
        JSON.stringify({
          module: "computer",
          event: "win_app_list_worker_spawn_failed",
        }),
      );
      throw new ComputerError("driver_error", "win_app_list_worker_spawn_failed");
    }
    const id = nextId++;
    return new Promise<CuaAppInfo[]>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (pending?.id !== id) return;
        const current = clearPending();
        options.logger.warn(
          JSON.stringify({
            module: "computer",
            event: "win_app_list_worker_timeout",
            timeoutMs,
          }),
        );
        forceKill(active, "timeout");
        current?.reject(new ComputerError("timeout", "win_app_list_worker_timeout"));
      }, timeoutMs);
      const onAbort = () => {
        if (pending?.id !== id) return;
        const current = clearPending();
        // A blocking native enumeration inside the worker cannot be cancelled cooperatively.
        forceKill(active, "cancelled");
        current?.reject(new ComputerError("cancelled", "win_app_list_cancelled"));
      };
      pending = { id, worker: active, resolve, reject, timer, signal, onAbort };
      signal?.addEventListener("abort", onAbort, { once: true });
      try {
        const request: WinAppListRequest = { type: "list", id };
        active.proc.postMessage(request);
      } catch {
        const current = clearPending();
        forceKill(active, "unexpected");
        current?.reject(new ComputerError("driver_error", "win_app_list_worker_post_failed"));
      }
    });
  };

  return {
    read(signal?: AbortSignal): Promise<CuaAppInfo[]> {
      if (disposed || signal?.aborted)
        return Promise.reject(new ComputerError("cancelled", "win_app_list_cancelled"));
      const next = queue.then(() => runOnce(signal));
      queue = next.catch(() => {
        // Callers observe the rejection directly; the queue stays healthy for later calls.
      });
      return next;
    },
    release(): Promise<void> {
      return stopWorker("release");
    },
    dispose(): Promise<void> {
      disposed = true;
      return stopWorker("dispose");
    },
  };
}
