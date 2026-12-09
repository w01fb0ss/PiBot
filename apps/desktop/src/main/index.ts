import { mkdirSync, readFileSync, realpathSync } from "node:fs";
import { enableCompileCache, flushCompileCache } from "node:module";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { resolveDataDir } from "@pibot/storage/data-dir";
import { app, powerMonitor } from "electron";
import { bundleIdentity, pruneCompileCache } from "../shared/bundle-identity.ts";
import { guardConsoleStreams } from "../shared/console-guard.ts";
import { captureIslandOpens } from "./island/island-open-inbox.ts";
import { linuxPasswordStore } from "./window/linux-password-store.ts";
import { captureProviderLinks } from "./window/provider-link-inbox.ts";

/** The compile-cache flush waits for this much quiet after the last input in any window. */
const CACHE_FLUSH_QUIET_MS = 5_000;
const CACHE_FLUSH_IDLE_MS = 30_000;

// A closed stdout/stderr pipe must never become a crash dialog (see console-guard.ts).
guardConsoleStreams([process.stdout, process.stderr]);

// Chromium switches, process identity and the role lock must precede every asynchronous import.
// FeatureList is initialized before per-window renderer arguments can override it.
const disabledRtcFeatures = app.commandLine
  .getSwitchValue("disable-features")
  .split(",")
  .filter(Boolean);
app.commandLine.appendSwitch(
  "disable-features",
  [...new Set([...disabledRtcFeatures, "WebRtcHideLocalIpsWithMdns"])].join(","),
);
// Apply before any page loads, including future Bot browser WebContents.
app.on("web-contents-created", (_event, contents) => {
  contents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
});
const entryAtMs = Math.round(performance.now());
const { PIBOT_DATA_DIR_DISPLAY_PATH: inheritedDataDirDisplayPath, ...entryEnv } = process.env;
if (process.platform === "win32" && app.isPackaged) {
  try {
    const metadata = JSON.parse(readFileSync(join(app.getAppPath(), "package.json"), "utf8")) as {
      pibotBuildMode?: unknown;
    };
    if (metadata.pibotBuildMode === "test") entryEnv.PIBOT_TEST_PACKAGE = "1";
  } catch {
    // An ordinary development bundle may not contain packaging metadata.
  }
}
// Feed CLI-only launches through the same data-root and child-launch logic as env overrides.
if (!entryEnv.PIBOT_DATA_DIR && app.commandLine.hasSwitch("user-data-dir"))
  entryEnv.PIBOT_DATA_DIR = app.commandLine.getSwitchValue("user-data-dir");
const originalEnv = Object.freeze(entryEnv);
const dev = !app.isPackaged;
const background = process.argv.includes("--pibot-background");
const embedded = false;
if (process.platform === "linux") {
  app.enableSandbox();
  app.commandLine.appendSwitch("disable-setuid-sandbox");
}
if (process.argv.includes("--sandbox-doctor")) {
  if (process.platform === "darwin") app.setActivationPolicy("prohibited");
  void import("./sandbox-doctor-entry.ts")
    .then(({ startSandboxDoctor }) =>
      startSandboxDoctor(originalEnv, app.isPackaged ? process.resourcesPath : undefined),
    )
    .then((code) => app.exit(code))
    .catch(() => {
      process.stderr.write("pibot sandbox doctor: startup_failed\n");
      app.exit(1);
    });
} else if (process.platform === "linux" && process.argv.includes("--pibot-sandbox-probe")) {
  void import("./linux/sandbox-probe.ts")
    .then(({ probeChromiumSandbox }) => probeChromiumSandbox())
    .then(() => app.exit(0))
    .catch(() => app.exit(1));
} else if (process.argv.includes("--pibot-browser-native-host")) {
  // Started by the user's browser for the extension; no window, no Dock icon.
  if (process.platform === "darwin") app.setActivationPolicy("prohibited");
  void import("./browser-extension/browser-native-entry.ts")
    .then(({ startBrowserNativeEntry }) => startBrowserNativeEntry({ env: originalEnv, dev }))
    .then((code) => app.exit(code))
    .catch(() => app.exit(1));
} else if (process.argv.includes("--acp")) {
  void import("./acp-entry.ts")
    .then(({ startAcpEntry }) =>
      startAcpEntry({ env: originalEnv, dev, version: app.getVersion(), entry: import.meta.url }),
    )
    .then((code) => app.exit(code))
    .catch(() => {
      process.stderr.write("pibot acp: protocol_error\n");
      app.exit(1);
    });
} else {
  if (process.platform === "darwin") {
    if (background) app.commandLine.appendSwitch("disable-gpu-compositing");
    else app.setActivationPolicy("regular");
  }
  const passwordStore =
    process.platform === "linux" ? linuxPasswordStore(originalEnv, process.argv) : undefined;
  if (passwordStore) app.commandLine.appendSwitch("password-store", passwordStore);
  if (background && embedded) app.exit(1);
  else {
    const requested = resolveDataDir({
      platform: process.platform,
      env: originalEnv,
      homedir: homedir(),
      dev,
    });
    mkdirSync(requested, { recursive: true, mode: 0o700 });
    // Use the same Windows identity as the brain's asynchronous filesystem checks and journals.
    const dataDir =
      process.platform === "win32" ? realpathSync.native(requested) : realpathSync(requested);
    // A paired process pins the actual root in PIBOT_DATA_DIR and forwards its display spelling
    // separately. Keep that hint tied to the same root if the drive's mapping has changed.
    let dataDirDisplayPath: string | undefined;
    if (process.platform === "win32") {
      dataDirDisplayPath = resolve(requested);
      if (inheritedDataDirDisplayPath && isAbsolute(inheritedDataDirDisplayPath)) {
        try {
          if (realpathSync.native(inheritedDataDirDisplayPath) === dataDir)
            dataDirDisplayPath = inheritedDataDirDisplayPath;
        } catch {
          // The alias may have disappeared; the resolved data directory is still available.
        }
      }
    }
    app.setName(dev ? "Pi Bot Dev" : "Pi Bot");
    if (process.platform === "win32" && !dev) app.setAppUserModelId("app.pibot.desktop");
    // Align Wayland app_id and X11 WM_CLASS with /usr/share/applications/pi-bot.desktop before ready.
    if (process.platform === "linux" && !dev) app.setDesktopName("pi-bot.desktop");
    const roleDir = background || embedded ? dataDir : join(dataDir, "gui-instance");
    mkdirSync(roleDir, { recursive: true, mode: 0o700 });
    app.setPath("userData", roleDir);
    if (background && process.platform === "darwin") app.dock?.hide();
    if (!app.requestSingleInstanceLock()) app.quit();
    else {
      let prelaunch:
        | ReturnType<typeof import("./background/background-prelaunch.ts").prelaunchBackground>
        | undefined;
      const lifetime = new AbortController();
      const providerLinks = captureProviderLinks(process.argv, lifetime.signal);
      const islandOpens =
        !background && !embedded && process.platform === "win32"
          ? captureIslandOpens(process.argv, lifetime.signal)
          : undefined;
      const quitGui = () => app.quit();
      if (!background && !embedded) process.on("SIGTERM", quitGui);
      app.once("will-quit", () => {
        process.off("SIGTERM", quitGui);
        lifetime.abort();
        prelaunch?.dispose();
      });
      const ready = app.whenReady().then(() => Math.round(performance.now()));
      void (async () => {
        let status = 2;
        const started = performance.now();
        const hash = await bundleIdentity(import.meta.url, app.getVersion());
        const version = `${app.getVersion()}:${hash}`;
        const initializeCache = () => {
          const start = performance.now();
          try {
            status = enableCompileCache(join(dataDir, "main-compile-cache", hash)).status;
          } catch {
            /* Cache failure is diagnostic only; the role logger reports the fixed status. */
          }
          return { status, durationMs: Math.round(performance.now() - start) };
        };
        // Enabled before the launcher import: the GUI must evaluate zod and the protocol schemas
        // before it can spawn the owner, and on a normal launch that compile comes from the cache
        // (enabling costs a few ms of directory IO; the hash read above is one small file).
        const compileCache = Promise.resolve(initializeCache());
        const launcher =
          !background && !embedded ? import("./background/background-prelaunch.ts") : undefined;
        let ownerLaunchAtMs: number | undefined;
        const launching = launcher
          ? launcher.then(({ prelaunchBackground }) => {
              if (lifetime.signal.aborted) return;
              ownerLaunchAtMs = Math.round(performance.now());
              prelaunch = prelaunchBackground({
                dataDir,
                dataDirDisplayPath,
                version,
                dev,
                env: originalEnv,
                owner: {
                  file: process.execPath,
                  args: [
                    ...(dev ? [app.getAppPath()] : []),
                    "--pibot-background",
                    "--pibot-from-gui",
                    ...process.argv.filter((arg) => arg.startsWith("--password-store=")),
                  ],
                },
              });
            })
          : Promise.resolve();
        void launching.catch(() => {}); // The startup catch below owns failures.
        await launching;
        if (lifetime.signal.aborted) return;
        // The owner is the long pole of the first screen. Let the launcher's few descriptor awaits
        // reach the spawn before this thread evaluates the window graph (hundreds of ms of
        // synchronous module code). Only its first decision is awaited, never a retiring owner's
        // exit, and the cap keeps a slow Windows security check from holding the window back.
        if (prelaunch)
          await Promise.race([prelaunch.decided, delay(1000, undefined, { ref: false })]);
        if (lifetime.signal.aborted) return;
        const cacheMs = Math.round(performance.now() - started);
        const appReadyAtMs = await ready;
        if (lifetime.signal.aborted) return;
        const importing = performance.now();
        const { startMain } = await import("./process-entry.ts");
        if (lifetime.signal.aborted) return;
        let mainLogger: { info(message: string): void; warn(message: string): void } | undefined;
        // Any keyboard or mouse input, or a window gaining focus, counts as someone using the app.
        let lastInput = 0;
        const noteInput = () => {
          lastInput = performance.now();
        };
        app.on("browser-window-created", (_event, window) => {
          window.on("focus", noteInput);
          window.webContents.on("input-event", noteInput);
        });
        await startMain({
          onLogger: (logger) => {
            mainLogger = logger;
          },
          dataDir,
          dataDirDisplayPath,
          version,
          dev,
          background,
          embedded,
          originalEnv,
          prelaunch,
          providerLinks,
          islandOpens,
          compileCache,
          signal: lifetime.signal,
          bootstrap: {
            entryAtMs,
            cacheMs,
            appReadyAtMs,
            importMs: Math.round(performance.now() - importing),
            status,
            ownerLaunchAtMs,
          },
        });
        if (lifetime.signal.aborted) return;
        await compileCache;
        if (lifetime.signal.aborted) return;
        // Best-effort disk writes must not compete with first-screen reads. The flush is one
        // synchronous call that, after an install or update, freezes this process (and every
        // window) for as long as it writes: 3.7 s on a Windows VM, 5 s after the last click, and
        // forcing it after ten minutes could land on someone mid-task. So, like the brain's, it
        // waits until nobody has touched a window for a few seconds and nobody has used the
        // keyboard or mouse for half a minute; it is never forced, and exit still flushes.
        let cacheTimer: ReturnType<typeof setTimeout>;
        const flushWhenQuiet = () => {
          if (lifetime.signal.aborted) return;
          const quiet = performance.now() - lastInput;
          const idleMs = powerMonitor.getSystemIdleTime() * 1000;
          if (quiet < CACHE_FLUSH_QUIET_MS || idleMs < CACHE_FLUSH_IDLE_MS) {
            cacheTimer = setTimeout(
              flushWhenQuiet,
              Math.max(CACHE_FLUSH_QUIET_MS - quiet, CACHE_FLUSH_IDLE_MS - idleMs, 0) + 250,
            );
            cacheTimer.unref();
            return;
          }
          const began = performance.now();
          try {
            flushCompileCache();
            mainLogger?.info(
              JSON.stringify({
                module: "startup",
                event: "compile_cache_flushed",
                process: "main",
                durationMs: Math.round(performance.now() - began),
              }),
            );
          } catch {
            (mainLogger ?? console).warn(
              JSON.stringify({ module: "startup", event: "main_compile_cache_flush_failed" }),
            );
          }
          void pruneCompileCache(join(dataDir, "main-compile-cache"), hash).then((ok) => {
            if (!ok)
              (mainLogger ?? console).warn(
                JSON.stringify({ module: "startup", event: "main_compile_cache_prune_failed" }),
              );
          });
        };
        cacheTimer = setTimeout(flushWhenQuiet, 30_000);
        cacheTimer.unref();
        app.once("will-quit", () => clearTimeout(cacheTimer));
      })().catch(() => {
        if (lifetime.signal.aborted) return;
        console.error(JSON.stringify({ module: "startup", event: "main_bootstrap_failed" }));
        app.exit(1);
      });
    }
  }
}
