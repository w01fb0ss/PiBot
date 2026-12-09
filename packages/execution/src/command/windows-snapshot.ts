import { type ChildProcessByStdio, spawn } from "node:child_process";
import { win32 } from "node:path";
import type { Readable, Writable } from "node:stream";
import { stallTolerantTimeout } from "../core/deadline.ts";
import { ExecError } from "../core/types.ts";
import type { ProcessRow } from "./process-tree.ts";

const MAX_OUTPUT = 4 * 1024 * 1024;
const IDLE_MS = 20_000;
const END = "PIBOT_SNAPSHOT_END";
const FAILED = "PIBOT_SNAPSHOT_FAILED";

// Both transports use the same read-only query and dispose every WMI object.
const WINDOWS_SNAPSHOT_SCRIPT = [
  "$ErrorActionPreference='Stop';",
  "$searcher=[Management.ManagementObjectSearcher]::new('root\\cimv2','SELECT ProcessId,ParentProcessId,CreationDate FROM Win32_Process');",
  "try {",
  "  $rows=$searcher.Get();",
  "  try {",
  "    foreach ($row in $rows) {",
  "      try {",
  "        $created=$row.CreationDate;",
  "        if ($created) {",
  "          $started=[Management.ManagementDateTimeConverter]::ToDateTime($created).ToUniversalTime().Ticks;",
  "          '{0} {1} 0 {2}' -f $row.ProcessId,$row.ParentProcessId,$started",
  "        }",
  "      } finally { $row.Dispose() }",
  "    }",
  "  } finally { $rows.Dispose() }",
  "} finally { $searcher.Dispose() }",
].join(" ");

const HELPER_SCRIPT = [
  "while (($request=[Console]::ReadLine()) -ne $null) {",
  "  if ($request -cne 'snapshot') { exit 1 }",
  "  try {",
  `    & { ${WINDOWS_SNAPSHOT_SCRIPT} } | ForEach-Object { [Console]::WriteLine($_) };`,
  `    [Console]::WriteLine('${END}');`,
  "  } catch {",
  `    [Console]::WriteLine('${FAILED}'); exit 1`,
  "  }",
  "}",
].join(" ");

type SnapshotReason =
  | "process_snapshot_timeout"
  | "process_snapshot_failed"
  | "process_snapshot_limit";
export type SnapshotDiagnostic = {
  event: "process.snapshot_failed" | "process.snapshot_recovered";
  transport: "helper" | "oneshot";
  elapsedMs: number;
  reason?: SnapshotReason;
};
export type SnapshotReporter = (event: SnapshotDiagnostic) => void;

function failure(reason: SnapshotReason = "process_snapshot_failed") {
  return new ExecError("command_failed", reason);
}

function parseRows(text: string): ProcessRow[] {
  const rows: ProcessRow[] = [];
  const seen = new Set<number>();
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = /^\s*(\d+)\s+(\d+)\s+0\s+(\d+)\s*$/.exec(line);
    if (!match) throw failure();
    const pid = Number(match[1]);
    const parent = Number(match[2]);
    if (!Number.isSafeInteger(pid) || !Number.isSafeInteger(parent) || seen.has(pid))
      throw failure();
    seen.add(pid);
    rows.push({ pid, parent, group: 0, started: match[3] as string });
  }
  // An empty table cannot describe a running Windows system, including the monitor itself.
  if (!rows.length) throw failure();
  return rows;
}

function args(script: string) {
  return ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script];
}

type Helper = ChildProcessByStdio<Writable, Readable, null>;
type Pending = {
  text: string;
  timer: ReturnType<typeof stallTolerantTimeout>;
  resolve(rows: ProcessRow[]): void;
  reject(error: unknown): void;
};

/** One protocol request at a time; a failed or partial frame is never used as a snapshot. */
class WindowsSnapshotHelper {
  private child?: Helper;
  private pending?: Pending;
  private idle?: ReturnType<typeof setTimeout>;

  private readonly shutdown = () => this.close();

  private close(error = failure()) {
    clearTimeout(this.idle);
    this.idle = undefined;
    const pending = this.pending;
    this.pending = undefined;
    pending?.timer.clear();
    pending?.reject(error);
    const child = this.child;
    this.child = undefined;
    process.removeListener("exit", this.shutdown);
    if (child) {
      child.kill("SIGKILL");
      child.stdin.destroy();
      child.stdout.destroy();
      child.unref();
    }
  }

  private start(env: NodeJS.ProcessEnv): Helper {
    // A process-wide utility must not retain any command's HOME, PATH additions or credentials.
    // SHELL and SystemRoot are pinned by commandEnvironment, not taken from a command's text.
    const root = env.SystemRoot;
    const child = spawn(env.SHELL as string, args(HELPER_SCRIPT), {
      env: root
        ? {
            SystemRoot: root,
            WINDIR: root,
            PATH: win32.join(root, "System32"),
          }
        : {},
      stdio: ["pipe", "pipe", "ignore"],
      windowsHide: true,
    });
    this.child = child;
    const lost = () => {
      if (this.child === child) this.close();
    };
    child.once("error", lost);
    child.once("exit", lost);
    child.stdin.on("error", lost);
    child.stdout.on("error", lost);
    const receive = (chunk: Buffer) => {
      if (this.child !== child) return;
      const pending = this.pending;
      if (!pending) return this.close();
      pending.text += chunk.toString("utf8");
      if (pending.text.length > MAX_OUTPUT) return this.close(failure("process_snapshot_limit"));
      // Markers are complete lines, so a split chunk cannot resolve a truncated frame.
      const lines = pending.text.split("\n");
      const marker = lines.findIndex((line) => line.trim() === END || line.trim() === FAILED);
      if (marker < 0 || marker === lines.length - 1) return;
      if (lines[marker]?.trim() !== END || lines.slice(marker + 1).join("\n") !== "")
        return this.close();
      let rows: ProcessRow[];
      try {
        rows = parseRows(lines.slice(0, marker).join("\n"));
      } catch {
        return this.close();
      }
      this.pending = undefined;
      pending.timer.clear();
      this.idle = setTimeout(() => this.close(), IDLE_MS);
      this.idle.unref();
      pending.resolve(rows);
    };
    child.stdout.on("data", receive);
    child.once("close", () => {
      lost();
      child.removeListener("error", lost);
      child.removeListener("exit", lost);
      child.stdin.removeListener("error", lost);
      child.stdout.removeListener("error", lost);
      child.stdout.removeListener("data", receive);
    });
    // Idle pipes must not keep Node alive; the active request's deadline keeps it alive instead.
    child.unref();
    for (const pipe of [child.stdin, child.stdout])
      (pipe as typeof pipe & { unref?(): void }).unref?.();
    process.once("exit", this.shutdown);
    return child;
  }

  read(env: NodeJS.ProcessEnv, timeoutMs: number): Promise<ProcessRow[]> {
    clearTimeout(this.idle);
    this.idle = undefined;
    return new Promise((resolve, reject) => {
      if (this.pending) return reject(failure());
      const child = this.child ?? this.start(env);
      const timer = stallTolerantTimeout(
        () => this.close(failure("process_snapshot_timeout")),
        timeoutMs,
      );
      this.pending = { text: "", timer, resolve, reject };
      try {
        child.stdin.write("snapshot\n");
      } catch {
        this.close();
      }
    });
  }
}

function oneShot(env: NodeJS.ProcessEnv, timeoutMs: number): Promise<ProcessRow[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(env.SHELL as string, args(WINDOWS_SNAPSHOT_SCRIPT), {
      env,
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    });
    let text = "";
    let settled = false;
    const stop = (error: ExecError) => {
      if (settled) return;
      settled = true;
      timer.clear();
      child.kill("SIGKILL");
      child.stdout.destroy();
      child.unref();
      reject(error);
    };
    const timer = stallTolerantTimeout(() => stop(failure("process_snapshot_timeout")), timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => {
      text += chunk.toString("utf8");
      if (text.length > MAX_OUTPUT) stop(failure("process_snapshot_limit"));
    });
    child.stdout.once("error", () => stop(failure()));
    child.once("error", () => stop(failure()));
    child.once("close", (code) => {
      if (settled) return;
      settled = true;
      timer.clear();
      if (code !== 0) return reject(failure());
      try {
        resolve(parseRows(text));
      } catch (error) {
        reject(error);
      }
    });
  });
}

// Sharing the current scan avoids one PowerShell query per command. A fresh caller joins only a
// request that has not been sent yet, so exit/kill checks never reuse a pre-event table.
const helper = new WindowsSnapshotHelper();
let active: Promise<ProcessRow[]> | undefined;
let queued: Promise<ProcessRow[]> | undefined;
let recovering = false;
let fallbackNext = false;

async function attempt(
  transport: SnapshotDiagnostic["transport"],
  read: () => Promise<ProcessRow[]>,
  report?: SnapshotReporter,
) {
  const start = performance.now();
  const emit = (event: SnapshotDiagnostic["event"], reason?: SnapshotReason) => {
    try {
      report?.({ event, transport, elapsedMs: Math.round(performance.now() - start), reason });
    } catch {
      // A diagnostic sink cannot decide whether process discovery succeeded.
    }
  };
  try {
    const rows = await read();
    if (recovering) emit("process.snapshot_recovered");
    recovering = false;
    return rows;
  } catch (error) {
    recovering = true;
    const reason = error instanceof ExecError ? error.reason : undefined;
    emit(
      "process.snapshot_failed",
      reason === "process_snapshot_timeout" || reason === "process_snapshot_limit"
        ? reason
        : "process_snapshot_failed",
    );
    throw error instanceof ExecError ? error : failure();
  }
}

export function windowsSnapshot(
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
  fresh: boolean,
  report?: SnapshotReporter,
): Promise<ProcessRow[]> {
  const start = () => {
    active = (async () => {
      if (fallbackNext) {
        fallbackNext = false;
        return attempt("oneshot", () => oneShot(env, timeoutMs), report);
      }
      const began = performance.now();
      try {
        return await attempt("helper", () => helper.read(env, timeoutMs), report);
      } catch (error) {
        // Preserve the caller's snapshot budget rather than doubling every cleanup deadline.
        const remaining = Math.floor(timeoutMs - (performance.now() - began));
        if (remaining <= 0) {
          // A timed-out helper has already been killed. Give the next request a full fallback
          // budget, then retry the persistent transport rather than repeatedly cold-starting it.
          fallbackNext = true;
          throw error;
        }
        return attempt("oneshot", () => oneShot(env, remaining), report);
      }
    })().finally(() => {
      active = undefined;
    });
    return active;
  };
  if (queued) return queued;
  if (!active) return start();
  if (!fresh) return active;
  queued = active
    .catch(() => undefined)
    .then(() => {
      queued = undefined;
      return start();
    });
  return queued;
}
