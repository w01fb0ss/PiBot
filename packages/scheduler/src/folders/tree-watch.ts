import { type FSWatcher, watch as watchNative } from "node:fs";
import { relative, sep } from "node:path";
import { watch as watchChokidar } from "chokidar";

export interface TreeWatchOptions {
  root: string;
  platform: NodeJS.Platform;
  /** Relative paths ("/"-separated) to drop, e.g. ".git/objects/…" or snapshot temp files. */
  ignore(path: string): boolean;
  /** Coalesced change paths, at most once per interval; overflow means more paths were dropped. */
  onChange(paths: string[], overflow: boolean): void;
  onError(reason: string): void;
  intervalMs?: number;
  maxPaths?: number;
}

/**
 * Event-driven, never polling. macOS and Windows use one recursive native watch (FSEvents /
 * ReadDirectoryChangesW). Linux has no recursive inotify, so it reuses the existing chokidar setup
 * with a directory budget instead of an unbounded number of inotify watches.
 */
export function watchTree(options: TreeWatchOptions) {
  const interval = options.intervalMs ?? 1000;
  const maxPaths = options.maxPaths ?? 500;
  const pending = new Set<string>();
  let overflow = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastFlush = 0;
  let stopped = false;
  let native: FSWatcher | undefined;
  let chokidar: ReturnType<typeof watchChokidar> | undefined;
  let directories: Set<string> | undefined;
  let stopping: Promise<void> | undefined;
  const drainPending = () => {
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (!pending.size && !overflow) return;
    lastFlush = Date.now();
    const paths = [...pending];
    const dropped = overflow;
    pending.clear();
    overflow = false;
    options.onChange(paths, dropped);
  };
  const flush = () => {
    timer = undefined;
    if (stopped) return;
    drainPending();
  };
  const close = (drain: boolean) => {
    stopping ??= (async () => {
      stopped = true;
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
      }
      try {
        // Drain coalesced events before closing; short turns otherwise lose their final writes.
        if (drain) drainPending();
      } finally {
        pending.clear();
        overflow = false;
        directories?.clear();
        native?.close();
        await chokidar?.close();
      }
    })();
    return stopping;
  };
  const seen = (name: string) => {
    if (stopped) return;
    const path = name.split(sep).join("/");
    if (!path || options.ignore(path)) return;
    if (!pending.has(path)) {
      if (pending.size >= maxPaths) overflow = true;
      else pending.add(path);
    }
    timer ??= setTimeout(flush, Math.max(0, lastFlush + interval - Date.now()));
  };
  const fail = (reason: string) => {
    if (stopped) return;
    // Hand over what was already buffered: a turn's change list would otherwise miss the writes
    // made just before the watch died. Failure is reported via onError, so a throwing drain or a
    // failed close must not become an unhandled rejection.
    void close(true).catch(() => undefined);
    options.onError(reason);
  };
  if (options.platform === "darwin" || options.platform === "win32") {
    native = watchNative(options.root, { recursive: true, persistent: false }, (_event, name) => {
      // A null name means the OS could not say what changed; report the folder itself.
      seen(name ? String(name) : ".");
    });
    native.on("error", () => fail("watch_failed"));
  } else {
    const tracked = new Set<string>();
    directories = tracked;
    chokidar = watchChokidar(options.root, {
      followSymlinks: false,
      ignoreInitial: true,
      ignorePermissionErrors: true,
      depth: 32,
      usePolling: false,
      ignored: (file, stat) => {
        if (stopped) return true;
        const rel = relative(options.root, file).split(sep).join("/");
        if (rel && options.ignore(rel)) return true;
        if (stat?.isDirectory() && !tracked.has(file)) {
          if (tracked.size >= 4000) {
            fail("watch_capacity");
            return true;
          }
          tracked.add(file);
        }
        return false;
      },
    });
    if (stopped) {
      // Close the watcher if ignored() tripped watch_capacity synchronously during construction.
      stopping = chokidar.close();
      void stopping.catch(() => undefined);
    } else {
      chokidar.on("all", (event, file) => {
        // The directory budget tracks live directories, not every path seen over the watcher's life.
        if (event === "unlinkDir") tracked.delete(file);
        seen(relative(options.root, file));
      });
      chokidar.on("error", () => fail("watch_failed"));
    }
  }
  const stop = () => close(true);
  return { stop };
}
