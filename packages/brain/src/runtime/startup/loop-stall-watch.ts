import { PerformanceObserver } from "node:perf_hooks";
import type { Logger } from "@pibot/observability";

const RECENT_MARKS = 12;

/**
 * The brain runs every chat, group step and Git read on one thread. In the v0.0.3 Windows
 * acceptance it stalled for about 9 s and the only trace was other timers firing late, so a long
 * gap between ticks is logged with the last few phase marks. Marks are fixed identifiers (RPC
 * method names, session-open steps); `agoMs` is how long before the stall was noticed each one
 * was set, so the mark that precedes the gap names the work that held the thread.
 *
 * Marks alone could not explain a day of 129 stalls on a 32 GB Mac (2026-12-06, median 3.7 s,
 * max 21 s): a single-row read like `topics.metadata` "held" the thread for 21 s, the host
 * process stalled at the same moments, the machine had 14 GB of swap in use and the brain had
 * 113 MB of its 469 MB resident. So each record also says what the gap was made of:
 * - `cpuMs`: process CPU time spent in the gap. Close to `ms` means real work on the thread;
 *   far below it means the thread was waiting (pages coming back from swap, the OS not
 *   scheduling it) and no query or handler change will help.
 * - `majorFaults`: pages read back from disk during the gap (swap or evicted file cache).
 * - `gcMs`: garbage-collection pauses inside the gap.
 * - `suspendedMs`: wall-clock time the monotonic clock did not see. On macOS the monotonic
 *   clock stops while the machine sleeps; idle "stalls" every 15 minutes with marks that had not
 *   aged were dark wakes, not work.
 * - `rssMb` / `heapMb`: how much of the brain is resident versus allocated.
 * Every counter is a cheap read (about 4 µs per `resourceUsage()` on the Intel Mac) taken once per
 * tick; memory figures are read only when a stall is logged.
 */
export function watchBrainLoop(
  logger: Pick<Logger, "warn">,
  intervalMs = 250,
  thresholdMs = 1_000,
) {
  const marks: { phase: string; at: number }[] = [];
  let last = performance.now();
  let lastWall = Date.now();
  let lastUsage = process.resourceUsage();
  let gcMs = 0;
  let gc: PerformanceObserver | undefined;
  try {
    gc = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) gcMs += entry.duration;
    });
    gc.observe({ entryTypes: ["gc"] });
  } catch {
    // A runtime without GC performance entries still gets the other figures; `gcMs` stays 0.
    gc = undefined;
  }
  const timer = setInterval(() => {
    const now = performance.now();
    const wall = Date.now();
    const usage = process.resourceUsage();
    const lag = now - last - intervalMs;
    const suspended = wall - lastWall - (now - last);
    const gap = {
      cpuMs:
        (usage.userCPUTime +
          usage.systemCPUTime -
          lastUsage.userCPUTime -
          lastUsage.systemCPUTime) /
        1000,
      majorFaults: usage.majorPageFault - lastUsage.majorPageFault,
      gcMs,
    };
    last = now;
    lastWall = wall;
    lastUsage = usage;
    gcMs = 0;
    if (lag < thresholdMs) return;
    const memory = process.memoryUsage();
    logger.warn(
      JSON.stringify({
        module: "brain",
        event: "event_loop_stall",
        ms: Math.round(lag),
        cpuMs: Math.round(gap.cpuMs),
        majorFaults: gap.majorFaults,
        gcMs: Math.round(gap.gcMs),
        suspendedMs: Math.max(0, Math.round(suspended)),
        rssMb: Math.round(memory.rss / 1048576),
        heapMb: Math.round(memory.heapUsed / 1048576),
        recent: marks.map((mark) => ({ phase: mark.phase, agoMs: Math.round(now - mark.at) })),
      }),
    );
  }, intervalMs);
  timer.unref();
  return {
    mark(phase: string) {
      marks.push({ phase, at: performance.now() });
      if (marks.length > RECENT_MARKS) marks.shift();
    },
    stop() {
      clearInterval(timer);
      gc?.disconnect();
    },
  };
}
