import { EventEmitter } from "node:events";
import type { Stats } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface MockNativeWatcher extends EventEmitter {
  close: ReturnType<typeof vi.fn>;
  listener?: (event: string, filename: string | Buffer | null) => void;
}

interface MockChokidarOptions {
  ignored?: (path: string, stats?: Stats) => boolean;
}

interface MockChokidarWatcher extends EventEmitter {
  close: ReturnType<typeof vi.fn>;
  options: MockChokidarOptions;
}

const mocks = vi.hoisted(() => ({
  nativeWatchers: [] as MockNativeWatcher[],
  chokidarWatchers: [] as MockChokidarWatcher[],
  nextChokidarCloseImpl: undefined as (() => Promise<void>) | undefined,
  onChokidarConstruct: undefined as ((options: MockChokidarOptions) => void) | undefined,
}));

vi.mock("node:fs", () => ({
  watch: vi.fn(
    (
      _root: string,
      _options: unknown,
      listener?: (event: string, filename: string | Buffer | null) => void,
    ) => {
      const watcher = Object.assign(new EventEmitter(), {
        close: vi.fn(),
        listener,
      }) as MockNativeWatcher;
      mocks.nativeWatchers.push(watcher);
      return watcher;
    },
  ),
}));

vi.mock("chokidar", () => ({
  watch: vi.fn((_root: string, options: MockChokidarOptions) => {
    const closeImpl = mocks.nextChokidarCloseImpl ?? (async () => {});
    mocks.nextChokidarCloseImpl = undefined;
    const onConstruct = mocks.onChokidarConstruct;
    mocks.onChokidarConstruct = undefined;
    const watcher = Object.assign(new EventEmitter(), {
      close: vi.fn(closeImpl),
      options,
    }) as MockChokidarWatcher;
    mocks.chokidarWatchers.push(watcher);
    onConstruct?.(options);
    return watcher;
  }),
}));

import { watchTree } from "./tree-watch.ts";

const dirStat = { isDirectory: () => true } as Stats;

describe("watchTree", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.nativeWatchers.length = 0;
    mocks.chokidarWatchers.length = 0;
    mocks.nextChokidarCloseImpl = undefined;
    mocks.onChokidarConstruct = undefined;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("does not mark overflow when duplicate events arrive for paths already queued at maxPaths", async () => {
    const onChange = vi.fn();
    const onError = vi.fn();
    const handle = watchTree({
      root: "/repo",
      platform: "darwin",
      maxPaths: 2,
      intervalMs: 1000,
      ignore: () => false,
      onChange,
      onError,
    });
    const native = mocks.nativeWatchers[0];
    expect(native).toBeDefined();

    native?.listener?.("change", "a.ts");
    native?.listener?.("change", "b.ts");
    native?.listener?.("change", "a.ts");
    native?.listener?.("rename", "b.ts");
    vi.advanceTimersByTime(10);

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(["a.ts", "b.ts"], false);

    native?.listener?.("change", "c.ts");
    native?.listener?.("change", "d.ts");
    native?.listener?.("change", "e.ts");
    vi.advanceTimersByTime(1000);

    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange).toHaveBeenLastCalledWith(["c.ts", "d.ts"], true);
    expect(onError).not.toHaveBeenCalled();

    await handle.stop();
  });

  it("releases unlinked directories from the Linux directory budget before triggering watch_capacity", async () => {
    const onChange = vi.fn();
    const onError = vi.fn();
    const handle = watchTree({
      root: "/repo",
      platform: "linux",
      ignore: () => false,
      onChange,
      onError,
    });
    const chokidar = mocks.chokidarWatchers[0];
    const ignored = chokidar?.options.ignored;
    expect(ignored).toBeDefined();

    for (let i = 0; i < 4000; i++) {
      expect(ignored?.(`/repo/dir-${i}`, dirStat)).toBe(false);
    }
    // Re-checking an already tracked directory stays within the 4000-directory budget.
    expect(ignored?.("/repo/dir-0", dirStat)).toBe(false);
    expect(onError).not.toHaveBeenCalled();

    // Removing a directory frees its slot for a newly created directory.
    chokidar?.emit("all", "unlinkDir", "/repo/dir-0");
    expect(ignored?.("/repo/dir-4000", dirStat)).toBe(false);
    expect(onError).not.toHaveBeenCalled();

    // Exceeding 4000 live directories reports watch_capacity once and closes the watcher.
    expect(ignored?.("/repo/dir-4001", dirStat)).toBe(true);
    expect(ignored?.("/repo/dir-4002", dirStat)).toBe(true);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith("watch_capacity");
    expect(chokidar?.close).toHaveBeenCalledTimes(1);

    await handle.stop();
  });

  it("closes native and chokidar watchers and stops further events even when final drain throws", async () => {
    const nativeOnChange = vi.fn(() => {
      throw new Error("native drain boom");
    });
    const nativeHandle = watchTree({
      root: "/repo",
      platform: "darwin",
      ignore: () => false,
      onChange: nativeOnChange,
      onError: vi.fn(),
    });
    const native = mocks.nativeWatchers[0];
    native?.listener?.("change", "dirty.ts");

    await expect(nativeHandle.stop()).rejects.toThrow("native drain boom");
    expect(native?.close).toHaveBeenCalledTimes(1);

    native?.listener?.("change", "after-stop.ts");
    vi.advanceTimersByTime(2000);
    expect(nativeOnChange).toHaveBeenCalledTimes(1);

    const linuxOnChange = vi.fn(() => {
      throw new Error("linux drain boom");
    });
    const linuxHandle = watchTree({
      root: "/repo",
      platform: "linux",
      ignore: () => false,
      onChange: linuxOnChange,
      onError: vi.fn(),
    });
    const chokidar = mocks.chokidarWatchers[0];
    chokidar?.emit("all", "change", "/repo/dirty.ts");

    await expect(linuxHandle.stop()).rejects.toThrow("linux drain boom");
    expect(chokidar?.close).toHaveBeenCalledTimes(1);

    chokidar?.emit("all", "change", "/repo/after-stop.ts");
    vi.advanceTimersByTime(2000);
    expect(linuxOnChange).toHaveBeenCalledTimes(1);
  });

  it("reports failure once, hands over buffered changes and handles close rejections", async () => {
    const onChange = vi.fn();
    let handle!: ReturnType<typeof watchTree>;
    const onError = vi.fn(() => {
      // Mirrors changes-service.ts calling stop() re-entrantly from onError.
      void handle.stop().catch(() => undefined);
    });
    mocks.nextChokidarCloseImpl = async () => {
      throw new Error("close failed");
    };
    handle = watchTree({
      root: "/repo",
      platform: "linux",
      ignore: () => false,
      onChange,
      onError,
    });
    const chokidar = mocks.chokidarWatchers[0];
    chokidar?.emit("all", "change", "/repo/pending.ts");

    chokidar?.emit("error", new Error("ENOSPC"));
    chokidar?.emit("error", new Error("ENOSPC"));
    chokidar?.emit("all", "change", "/repo/after-error.ts");
    vi.advanceTimersByTime(2000);
    await Promise.resolve();

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(["pending.ts"], false);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith("watch_failed");
    expect(chokidar?.close).toHaveBeenCalledTimes(1);

    await expect(handle.stop()).rejects.toThrow("close failed");
  });

  it("closes chokidar if watch_capacity trips synchronously during construction", async () => {
    const onError = vi.fn();
    mocks.onChokidarConstruct = (options) => {
      for (let i = 0; i <= 4000; i++) {
        options.ignored?.(`/repo/sync-${i}`, dirStat);
      }
    };
    const handle = watchTree({
      root: "/repo",
      platform: "linux",
      ignore: () => false,
      onChange: vi.fn(),
      onError,
    });
    const chokidar = mocks.chokidarWatchers[0];

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith("watch_capacity");
    expect(chokidar?.close).toHaveBeenCalledTimes(1);

    await handle.stop();
  });

  it("drains coalesced changes on normal stop, maps null native filenames to root, and ignores filtered paths", async () => {
    const onChange = vi.fn();
    const handle = watchTree({
      root: "/repo",
      platform: "darwin",
      ignore: (path) => path.startsWith(".git/"),
      onChange,
      onError: vi.fn(),
    });
    const native = mocks.nativeWatchers[0];

    native?.listener?.("change", ".git/index.lock");
    native?.listener?.("change", null);
    native?.listener?.("change", "src/app.ts");

    await handle.stop();
    await handle.stop();

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith([".", "src/app.ts"], false);
    expect(native?.close).toHaveBeenCalledTimes(1);
  });
});
