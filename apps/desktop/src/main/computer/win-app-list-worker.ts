/*
 * Isolated Electron utilityProcess that runs Windows Cua `list_apps` off the Electron main
 * thread. Cua's Windows enumeration scans Start-menu `.lnk` shortcuts and the WinRT package store
 * inside a blocking native UniFFI poll, which stalled the Electron main event loop for ~7.6 s on
 * cold startup when run in-process.
 */
import { ComputerError, createCuaLoader, fromThrown, scrubDriverText } from "@pibot/computer";
import type { AppInfo as CuaAppInfo, CuaDriverLike } from "@trycua/cua-driver";
import { guardConsoleStreams } from "../../shared/console-guard.ts";
import {
  type WinAppListErrorCode,
  type WinAppListReply,
  WinAppListRequestSchema,
} from "./win-app-list-protocol.ts";

guardConsoleStreams([process.stdout, process.stderr]);

// Set before loading the native Cua SDK, matching the main process's computer host.
process.env.CUA_DRIVER_RS_TELEMETRY_ENABLED = "false";
process.env.CUA_TELEMETRY_ENABLED = "false";
process.env.CUA_DRIVER_RS_UPDATE_CHECK = "false";
process.env.CUA_DRIVER_DISABLE_RUN_SCRIPT = "1";

const parent = process.parentPort;
if (!parent) throw new Error("Windows app-list worker requires a utilityProcess parent");

// Safety backstop so an orphaned worker cannot linger if the parent terminates abruptly.
const ORPHAN_IDLE_MS = 60_000;
const SHUTDOWN_TIMEOUT_MS = 2_000;

const loader = createCuaLoader();
let driver: CuaDriverLike | undefined;
let queue: Promise<void> = Promise.resolve();
let closing = false;
let idleTimer: ReturnType<typeof setTimeout> | undefined;

const resetIdleTimer = () => {
  clearTimeout(idleTimer);
  if (closing) return;
  idleTimer = setTimeout(() => {
    void shutdownAndExit();
  }, ORPHAN_IDLE_MS);
};

function post(reply: WinAppListReply) {
  try {
    parent?.postMessage(reply);
  } catch {
    // Parent port already closed; the exit path will reclaim the worker.
  }
}

function serializeApp(app: CuaAppInfo): CuaAppInfo {
  return {
    pid: Number.isInteger(app.pid) && app.pid >= 0 ? app.pid : 0,
    name: app.name,
    running: app.running,
    active: app.active,
    ...(typeof app.bundleId === "string" ? { bundleId: app.bundleId } : {}),
    ...(typeof app.launchPath === "string" ? { launchPath: app.launchPath } : {}),
    ...(typeof app.kind === "string" ? { kind: app.kind } : {}),
    ...(typeof app.lastUsed === "string" ? { lastUsed: app.lastUsed } : {}),
  };
}

function toReplyCode(code: string): WinAppListErrorCode {
  if (code === "permission_missing" || code === "unsupported" || code === "timeout") return code;
  return "driver_error";
}

async function ensureDriver() {
  const cua = await loader.load();
  driver ??= cua.CuaDriver.create({
    ...cua.DriverOptions.new({ claudeCodeCompatibility: false }),
    embedded: true,
  });
  return { cua, driver };
}

async function handleList(id: number) {
  const started = performance.now();
  try {
    const { cua, driver: active } = await ensureDriver();
    const out = await active.listApps(cua.ListAppsInput.new({}));
    post({
      type: "result",
      id,
      apps: out.apps.map(serializeApp),
      durationMs: Math.round(performance.now() - started),
    });
  } catch (error) {
    const mapped = error instanceof ComputerError ? error : fromThrown(error);
    post({
      type: "error",
      id,
      code: toReplyCode(mapped.code),
      detail: scrubDriverText(mapped.detail ?? mapped.code, 200) || "win_app_list_failed",
    });
  }
}

async function shutdownAndExit() {
  if (closing) return;
  closing = true;
  clearTimeout(idleTimer);
  const current = driver;
  driver = undefined;
  if (current) {
    await Promise.race([
      current.shutdown().catch(() => {
        // Best-effort native cleanup on worker exit; process termination reclaims handles.
      }),
      new Promise<void>((resolve) => setTimeout(resolve, SHUTDOWN_TIMEOUT_MS)),
    ]);
    try {
      if ("uniffiDestroy" in current && typeof current.uniffiDestroy === "function") {
        current.uniffiDestroy();
      }
    } catch {
      // Process is exiting immediately after.
    }
  }
  post({ type: "shutdown_ack" });
  process.exit(0);
}

resetIdleTimer();

parent.on("message", (event) => {
  const parsed = WinAppListRequestSchema.safeParse(event.data);
  if (!parsed.success) return;
  const request = parsed.data;
  if (request.type === "shutdown") {
    void shutdownAndExit();
    return;
  }
  clearTimeout(idleTimer);
  queue = queue
    .then(() => handleList(request.id))
    .finally(() => {
      resetIdleTimer();
    });
});
