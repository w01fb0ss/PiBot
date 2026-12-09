import { spawn } from "node:child_process";
import { stallTolerantTimeout } from "../core/deadline.ts";
import { ExecError } from "../core/types.ts";
import { type SnapshotReporter, windowsSnapshot } from "./windows-snapshot.ts";

export type ProcessRow = { pid: number; parent: number; group: number; started: string };
// Cold PowerShell startup on loaded Windows machines can exceed 10 seconds; warm requests
// normally only pay for WMI. POSIX ps still uses its original deadline and cadence.
const SNAPSHOT_TIMEOUT_MS = { win32: 15_000, default: 5_000 };
const POLL_INTERVAL_MS = { win32: 1_000, default: 100 };
const POLL_FAILURE_LIMIT = 3;
const POLL_BLIND_MS = { win32: 12_000, default: 6_000 };
/** .NET ticks (100 ns since 0001-01-01) of the Unix epoch, the unit of Windows CreationDate. */
const EPOCH_TICKS = 621355968000000000n;

function ticks(value: string | undefined) {
  if (value === undefined || !/^\d+$/.test(value)) return undefined;
  return BigInt(value);
}

/** Compare ps start times as well as ancestry to avoid retaining stale process identities. */
export async function snapshot(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  timeoutMs?: number,
  report?: SnapshotReporter,
  fresh = true,
): Promise<ProcessRow[]> {
  if (platform === "win32")
    return windowsSnapshot(env, timeoutMs ?? SNAPSHOT_TIMEOUT_MS.win32, fresh, report);
  return new Promise((resolve, reject) => {
    const ps = spawn("/bin/ps", ["-A", "-o", "pid=,ppid=,pgid=,lstart="], {
      env,
      stdio: ["ignore", "pipe", "ignore"],
      // A console child of a windowless process otherwise opens a visible console on Windows.
      windowsHide: true,
    });
    let text = "";
    // A stalled brain must not turn a finished snapshot into a timeout (Windows 2026-11-21: a
    // ~9 s stall failed a worktree add's cleanup as unconfirmed although nothing was left).
    const timer = stallTolerantTimeout(() => {
      ps.kill("SIGKILL");
      reject(new ExecError("command_failed", "process_snapshot_timeout"));
      ps.stdout.destroy();
      ps.unref();
    }, timeoutMs ?? SNAPSHOT_TIMEOUT_MS.default);
    ps.stdout.on("data", (chunk: Buffer) => {
      text += chunk.toString("utf8");
      if (text.length > 4 * 1024 * 1024) {
        ps.kill("SIGKILL");
        reject(new ExecError("command_failed", "process_snapshot_limit"));
      }
    });
    ps.once("error", () => {
      timer.clear();
      reject(new ExecError("command_failed", "process_snapshot_failed"));
    });
    ps.once("close", (code) => {
      timer.clear();
      if (code !== 0) return reject(new ExecError("command_failed", "process_snapshot_failed"));
      const rows: ProcessRow[] = [];
      for (const line of text.split("\n")) {
        const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
        if (match)
          rows.push({
            pid: Number(match[1]),
            parent: Number(match[2]),
            group: Number(match[3]),
            started: match[4] as string,
          });
      }
      resolve(rows);
    });
  });
}

/**
 * Membership of one process tree across snapshots: the root, its process group (POSIX) and every
 * descendant seen while its parent was known, so reparented orphans stay members. Shared by the
 * per-command monitor below and the background-command monitor (one ps for all jobs).
 */
export function createTreeState(root: number, platform: NodeJS.Platform, spawnedAt = Date.now()) {
  const known = new Map<number, string>();
  let firstSnapshot = true;
  let rootStarted: string | undefined;
  // Windows: the latest creation time a child of the exited root can have. Its PID may be reused
  // by an unrelated process whose children then name the same parent; those start later.
  let rootEnded: bigint | undefined;
  return {
    get rootStarted() {
      return rootStarted;
    },
    update(rows: ProcessRow[]): ProcessRow[] {
      const live = new Map(rows.map((row) => [row.pid, row]));
      if (firstSnapshot) {
        rootStarted = live.get(root)?.started;
        firstSnapshot = false;
      }
      const rootReused = live.has(root) && live.get(root)?.started !== rootStarted;
      if (platform === "win32" && rootEnded === undefined && (rootReused || !live.has(root))) {
        // The update runs after the snapshot was read, so "now" is no earlier than the exit; a
        // reusing process was created after the root ended.
        const now = BigInt(Date.now()) * 10_000n + EPOCH_TICKS;
        const reuser = rootReused ? ticks(live.get(root)?.started) : undefined;
        rootEnded = reuser !== undefined && reuser < now ? reuser : now;
      }
      for (const [pid, started] of known) if (live.get(pid)?.started !== started) known.delete(pid);
      const children = new Map<number, ProcessRow[]>();
      for (const row of rows) {
        const list = children.get(row.parent) ?? [];
        list.push(row);
        children.set(row.parent, list);
        if (!rootReused && (row.pid === root || (platform !== "win32" && row.group === root)))
          known.set(row.pid, row.started);
      }
      // Windows keeps the creator's PID after its exit; this also discovers orphaned children.
      const queue = [...new Set([...(rootReused ? [] : [root]), ...known.keys()])];
      for (let i = 0; i < queue.length; i++) {
        for (const row of children.get(queue[i] as number) ?? []) {
          if (known.has(row.pid)) continue;
          if (platform === "win32") {
            const creator = known.get(row.parent) ?? rootStarted;
            const earliest = creator ? BigInt(creator) : BigInt(spawnedAt) * 10_000n + EPOCH_TICKS;
            // ParentProcessId can refer to a recycled PID: older orphans are not our descendants.
            if (BigInt(row.started) < earliest) continue;
            // Nor are children started after the root ended, by whatever reused its PID.
            if (row.parent === root && rootEnded !== undefined && BigInt(row.started) > rootEnded)
              continue;
          }
          known.set(row.pid, row.started);
          queue.push(row.pid);
        }
      }
      return rows.filter((row) => known.get(row.pid) === row.started);
    },
  };
}

/** Keep detached descendants after reparenting; one command owns this monitor and disposes it. */
export function trackProcessTree(
  root: number,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  onFailure: (error: unknown) => void,
  spawnedAt = Date.now(),
  report?: SnapshotReporter,
) {
  const state = createTreeState(root, platform, spawnedAt);
  let latest: ProcessRow[] = [];
  let scanning: Promise<ProcessRow[]> | undefined;
  let disposed = false;
  let pollFailures = 0;
  let lastSuccess = Date.now();
  let monitorFailed = false;
  let retained: ProcessRow[] = [];
  let hasSnapshot = false;
  const checkCoverage = () => {
    if (disposed || monitorFailed) return;
    const blindMs = platform === "win32" ? POLL_BLIND_MS.win32 : POLL_BLIND_MS.default;
    if (pollFailures >= POLL_FAILURE_LIMIT || Date.now() - lastSuccess >= blindMs) {
      monitorFailed = true;
      if (platform === "win32") retained = latest;
      onFailure(new ExecError("command_failed", "process_monitor_failed"));
    }
  };
  const scan = (requireFresh = false) => {
    if (disposed) return Promise.reject(new ExecError("closed"));
    // The first table must postdate this root's spawn. Joining an older shared scan could
    // misclassify a not-yet-visible root as an exited process with a reused PID.
    scanning ??= snapshot(
      env,
      platform,
      undefined,
      report,
      requireFresh || (platform === "win32" && !hasSnapshot),
    )
      .then(
        (rows) => {
          if (disposed) throw new ExecError("closed");
          if (platform === "win32") {
            // A recovery after failed reads cannot reconstruct the intervening ancestry.
            if (pollFailures > 0) checkCoverage();
            lastSuccess = Date.now();
            pollFailures = 0;
          }
          latest = state.update(rows);
          hasSnapshot = true;
          return latest;
        },
        (error: unknown) => {
          if (platform === "win32") {
            pollFailures += 1;
            checkCoverage();
          }
          throw error;
        },
      )
      .finally(() => {
        scanning = undefined;
      });
    return scanning;
  };
  // A scan already running may have read the table before the exit or kill it must confirm.
  const fresh = async () => {
    await scanning?.catch(() => {});
    if (platform === "win32") {
      // Another consumer may have started a scan while this caller awaited the previous one.
      while (scanning) await scanning.catch(() => {});
    }
    try {
      return await scan(true);
    } catch (error) {
      if (disposed || !(error instanceof ExecError) || error.reason !== "process_snapshot_timeout")
        throw error;
      // The kill and exit checks need a snapshot; one PowerShell that started too slowly under
      // load is not proof the tree is unknown, so read once more before reporting a failure.
      return scan(true);
    }
  };
  const poll = () => {
    if (platform === "win32") {
      // Count completed Windows requests in scan(), not every tick waiting for the same read.
      if (!scanning)
        void scan().catch(() => {
          // The request logged its failure and retained the coverage state for cleanup.
        });
      return;
    }
    void scan().then(
      () => {
        pollFailures = 0;
        lastSuccess = Date.now();
      },
      (error: unknown) => {
        if (disposed || monitorFailed) return;
        pollFailures += 1;
        const reason = error instanceof ExecError ? (error.reason ?? error.code) : "unknown";
        process.emitWarning(
          `process snapshot failed (${reason}, attempt ${pollFailures}/${POLL_FAILURE_LIMIT})`,
          "PibotProcessMonitor",
        );
        checkCoverage();
      },
    );
  };
  const timer = setInterval(
    poll,
    platform === "win32" ? POLL_INTERVAL_MS.win32 : POLL_INTERVAL_MS.default,
  );
  poll();
  return {
    /** `fresh`: only a snapshot started after this call counts (proof that something ended). */
    members: (requireFresh = false) => (requireFresh ? fresh() : scan()),
    record: () => ({
      group: root,
      // Retain pre-gap identities for the later cleanup retry even if a subsequent
      // table is empty. The retry checks both PID and creation time before signalling.
      processes: retained.length
        ? [
            ...new Map(
              [...retained, ...latest].map((row) => [
                `${row.pid}:${row.started}`,
                { pid: row.pid, started: row.started },
              ]),
            ).values(),
          ]
        : latest.map(({ pid, started }) => ({ pid, started })),
    }),
    async signal(signal: NodeJS.Signals, cancellation?: AbortSignal): Promise<boolean> {
      const rows = await scan();
      for (const row of rows) {
        cancellation?.throwIfAborted();
        try {
          process.kill(row.pid, signal);
        } catch (error) {
          if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error;
        }
      }
      return rows.length > 0;
    },
    async dispose() {
      disposed = true;
      clearInterval(timer);
      // The result is already decided when dispose runs, so a rejected snapshot must not change it
      // (or invite a duplicate command). Consume the rejection, and leave cleanup reporting to
      // process.ts's own members() check, which runs before the result is fixed (W6-1 review 2).
      await scanning?.catch(() => {});
    },
  };
}
