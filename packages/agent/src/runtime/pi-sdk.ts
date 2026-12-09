import { realpath } from "node:fs/promises";
import { findPackageJSON, getCompileCacheDir } from "node:module";
import { dirname } from "node:path";
import { Worker } from "node:worker_threads";
import type { PiSdkLoadEvent } from "../core/types.ts";
import { moduleImportStages } from "./pi-sdk-stages.ts";

/**
 * pi-coding-agent is the single largest module graph on the brain's startup path
 * (≈1 s idle, 3–5 s under load), yet nothing before the first model operation needs it. It is
 * loaded on first use, or by the background preload after the brain reports ready. The patched
 * `./sdk` entry skips the interactive modes but core still imports some theme/TUI dependencies.
 *
 * Callers must sanitize the process environment first (`sanitizeBrainEnv`): the SDK captures
 * auxiliary directories and ambient provider keys at import time.
 */
const PI_SDK_SPECIFIER = "@earendil-works/pi-coding-agent/sdk";
// The literal specifier is what the package check looks for as the lazy SDK import.
const importSdk = () => import("@earendil-works/pi-coding-agent/sdk");
type PiSdk = Awaited<ReturnType<typeof importSdk>>;

let sdkLoad: Promise<PiSdk> | undefined;
let sdkEvaluated = false;
export function loadPiSdk(report?: (event: PiSdkLoadEvent) => void): Promise<PiSdk> {
  // ESM caches the module itself; the shared promise keeps concurrent first callers on one staged
  // load, and the flag records that the graph has been evaluated, so an idle preload can tell it
  // would be a no-op.
  sdkLoad ??= loadInStages(report).then(
    (sdk) => {
      sdkEvaluated = true;
      return sdk;
    },
    (error: unknown) => {
      sdkLoad = undefined;
      throw error;
    },
  );
  return sdkLoad;
}

/** The SDK's module graph has been evaluated in this process. */
export function piSdkLoaded() {
  return sdkEvaluated;
}

// One import() evaluated the SDK's whole module graph in a single turn of the loop: 1,013 modules
// beyond what the brain already loads, 0.57–0.78 s on an Intel Mac with a warm compile cache,
// 1.1 s in a packaged test copy's first-screen model list and 8.1 s on a Windows VM, with every RPC
// waiting. Importing it piece by piece and yielding every ~20 ms measured a longest block of
// 84–105 ms (167–175 ms without the shared typebox stage) for 0.69–0.84 s in total; the extra
// ~0.1 s is the per-import overhead, spent while requests can still run between slices.
const SLICE_MS = 20;

async function loadInStages(report?: (event: PiSdkLoadEvent) => void): Promise<PiSdk> {
  report?.({ phase: "start" });
  const started = performance.now();
  let stages: string[] = [];
  let yields = 0;
  try {
    const entry = import.meta.resolve(PI_SDK_SPECIFIER);
    stages = await moduleImportStages([...(await sharedDependencyEntries(entry)), entry]);
    let slice = performance.now();
    for (const url of stages) {
      await import(/* @vite-ignore */ url);
      if (performance.now() - slice < SLICE_MS) continue;
      await yieldToEventLoop();
      yields++;
      slice = performance.now();
    }
  } catch {
    // Staging only spreads the work out. The import below evaluates the same graph and reports a
    // real failure itself (ESM keeps a module's evaluation error); a staging-only problem such as
    // an unreadable file just leaves the rest of the graph to it.
  }
  const sdk = await importSdk();
  // Whatever the caller builds from the SDK next starts in its own turn of the loop.
  await yieldToEventLoop();
  report?.({
    phase: "done",
    durationMs: Math.round(performance.now() - started),
    stages: stages.length,
    yields,
  });
  return sdk;
}

// Dependencies the SDK shares with this package at the same pinned version, so the same files:
// their internal graphs are staged too. typebox/compile alone was the longest block left (298
// modules). A copy resolved elsewhere is skipped; loading it would only add work.
const SHARED_DEPENDENCIES = [["typebox", "typebox/compile"]] as const;

async function sharedDependencyEntries(sdkEntry: string) {
  const entries = await Promise.all(
    SHARED_DEPENDENCIES.map(async ([name, specifier]) => {
      try {
        const own = findPackageJSON(name, import.meta.url);
        const theirs = findPackageJSON(name, sdkEntry);
        // The loader identifies modules by real path; pnpm reaches one copy through two links.
        return own && theirs && (await realpath(own)) === (await realpath(theirs))
          ? [import.meta.resolve(specifier)]
          : [];
      } catch {
        // Not resolvable from one side (another layout): the SDK's own stage still loads it.
        return [];
      }
    }),
  );
  return entries.flat();
}

const yieldToEventLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

let compileCacheWarmup: Promise<void> | undefined;

/**
 * Warm Node's on-disk module compile cache away from the brain event loop before the first SDK
 * operation. The worker never receives credentials, paths, prompts, or runtime state.
 */
export function warmPiSdkCompileCache(): Promise<void> {
  compileCacheWarmup ??= new Promise<void>((resolve, reject) => {
    // `enableCompileCache()` in the brain's main thread does not reach worker threads (checked on
    // Node 26: a worker importing the SDK wrote no cache entries), so the worker enables the same
    // directory itself and flushes before it reports. Without a cache there is nothing to warm.
    const cacheDir = getCompileCacheDir();
    if (!cacheDir) {
      resolve();
      return;
    }
    // getCompileCacheDir() is the per-runtime subfolder Node adds under the folder it was given
    // (`v24.21.0-x64-<flags>-<uid>`). Passing it back to enableCompileCache() nested a second one,
    // so the worker filled a folder the brain never reads: in a packaged test copy the brain still
    // compiled and wrote all 1,372 SDK entries itself, and its idle flush took 0.76-1.29 s on a Mac
    // (6.6 s on a Windows VM). With the parent folder the brain finds the worker's entries and its
    // flush of the SDK dropped from 482-538 ms to 2 ms (Electron 44 / Node 24.21, Intel Mac). The
    // worker checks it landed in the brain's folder, so a different layout is logged, not wasted.
    const cacheRoot = dirname(cacheDir);
    // Resolve here, not in the worker: an eval worker resolves bare specifiers from the process
    // working directory, which in the packaged app is not the app folder, so the import would fail
    // and the warm-up would silently do nothing.
    // A variable, not a literal: the package check treats any call whose first argument is the SDK
    // specifier, other than import(), as a static import of the SDK into the startup bundle.
    const sdk = import.meta.resolve(PI_SDK_SPECIFIER);
    const worker = new Worker(
      'const { parentPort, workerData } = require("node:worker_threads"); const m = require("node:module"); m.enableCompileCache(workerData.cacheRoot); if (m.getCompileCacheDir() !== workerData.cacheDir) parentPort.postMessage("dir_mismatch"); else import(workerData.sdk).then(() => { m.flushCompileCache(); parentPort.postMessage("ready"); }, () => parentPort.postMessage("failed"));',
      // The worker needs nothing else: no credentials, paths beyond the cache, or runtime state.
      { eval: true, workerData: { sdk, cacheRoot, cacheDir } },
    );
    const timeout = setTimeout(() => {
      void worker.terminate();
      reject(new Error("pi_sdk_compile_cache_timeout"));
    }, 30_000);
    const finish = (error?: Error) => {
      clearTimeout(timeout);
      worker.removeAllListeners();
      void worker.terminate();
      if (error) reject(error);
      else resolve();
    };
    worker.once("message", (message: unknown) => {
      finish(
        message === "ready"
          ? undefined
          : new Error(
              message === "dir_mismatch"
                ? "pi_sdk_compile_cache_dir_mismatch"
                : "pi_sdk_compile_cache_failed",
            ),
      );
    });
    worker.once("error", (error: unknown) =>
      finish(error instanceof Error ? error : new Error("pi_sdk_compile_cache_worker_error")),
    );
    worker.once("exit", (code) => {
      if (code !== 0) finish(new Error("pi_sdk_compile_cache_worker_exit"));
    });
  }).catch((error) => {
    compileCacheWarmup = undefined;
    throw error;
  });
  return compileCacheWarmup;
}

const WARMUP_CODES = new Set([
  "pi_sdk_compile_cache_timeout",
  "pi_sdk_compile_cache_failed",
  "pi_sdk_compile_cache_dir_mismatch",
  "pi_sdk_compile_cache_worker_error",
  "pi_sdk_compile_cache_worker_exit",
]);

/** A fixed reason code for logs; worker errors can carry paths and are never logged as text. */
export function sdkWarmupCode(error: unknown) {
  return error instanceof Error && WARMUP_CODES.has(error.message)
    ? error.message
    : "pi_sdk_compile_cache_worker_error";
}
