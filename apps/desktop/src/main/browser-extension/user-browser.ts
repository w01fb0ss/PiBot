import { access, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createNavigationCheck, type UserBrowser } from "@pibot/browser/host";
import { browserPlatform as botBrowserPlatform } from "../browser-adapter/platform.ts";
import type { DesktopRegistrationSkipReason } from "../window/login-item-scope.ts";
import { type BrowserDetection, detectDefaultBrowser } from "./browser-detection.ts";
import { startExtensionServer } from "./extension-server.ts";
import { extensionVersions } from "./extension-versions.ts";
import {
  BROWSERS,
  browserProfileRoot,
  type NativeBrowser,
  nativeManifestLauncher,
  registerNativeManifest,
  revokeNativeManifest,
} from "./native-registration.ts";
import { browserExtensionPlatform } from "./platform/index.ts";

const NAMES = {
  chrome: "Google Chrome",
  edge: "Microsoft Edge",
  brave: "Brave",
  chromium: "Chromium",
  firefox: "Firefox",
  ego: "ego lite",
  safari: "Safari",
  other: "",
} as const;
const DETECT_MS = 60_000;

/**
 * The desktop's half of "Bots work in the user's own browser": the extension endpoint, the
 * default browser, the native messaging manifests and the address policy for navigation checks.
 */
export async function createUserBrowser(options: {
  dataDir: string;
  registrationSkipReason: DesktopRegistrationSkipReason | undefined;
  executable: string;
  entry?: string;
  args?: readonly string[];
  logger: { info(message: string): void; warn(message: string): void };
  /** Tell brain about a fallback (one grey line in the run's topic). */
  fallback(botId: string, runId: string, reason?: "update_required" | "needs_approval"): void;
  changed(): void;
}): Promise<UserBrowser & { close(): Promise<void> }> {
  const stops = new Set<string>();
  const told = new Set<string>();
  const seenPath = join(options.dataDir, "background-runtime", "browser-extension-seen.json");
  type Seen = Partial<Record<(typeof BROWSERS)[number], number>>;
  // Which browsers' extensions have said hello, and when: the browser to start when none is open.
  const seen: Seen = await readFile(seenPath, "utf8").then(
    (value) => {
      const parsed: unknown = JSON.parse(value);
      const out: Seen = {};
      if (parsed && typeof parsed === "object")
        for (const browser of BROWSERS) {
          const at = (parsed as Record<string, unknown>)[browser];
          if (typeof at === "number" && Number.isFinite(at)) out[browser] = at;
        }
      return out;
    },
    // Missing or unreadable: no browser has connected yet on this data folder.
    () => ({}),
  );
  const versions = await extensionVersions(options.dataDir, options.logger);
  // A start attempt found no extension; with an old version on record that means "allow it".
  let startFailed = false;
  let server: Awaited<ReturnType<typeof startExtensionServer>> | undefined;
  server = await startExtensionServer({
    dataDir: options.dataDir,
    logger: options.logger,
    onChange: () => {
      const browser = server?.host?.browser as (typeof BROWSERS)[number] | undefined;
      const version = server?.host?.version;
      if (browser && version) versions.remember(browser, version);
      if (browser) {
        startFailed = false;
        seen[browser] = Date.now();
        void writeFile(seenPath, JSON.stringify(seen), { mode: 0o600 }).catch(() =>
          options.logger.warn(
            JSON.stringify({ module: "browser-extension", event: "seen_write_failed" }),
          ),
        );
      }
      options.changed();
    },
    // The toolbar's stop: the Bot's next page action ends with a clear "stopped in your browser".
    onStop: ({ botId }) => stops.add(botId),
    // With several browsers connected (say ego lite and Chrome), Bots work in the default one.
    preferred: () => (detected?.value.kind === "supported" ? detected.value.browser : undefined),
  });
  const navigation = createNavigationCheck(botBrowserPlatform().address);
  let detected: { at: number; value: BrowserDetection } | undefined;
  const detect = async () => {
    if (!detected || performance.now() - detected.at > DETECT_MS)
      detected = { at: performance.now(), value: await detectDefaultBrowser(process.platform) };
    return detected.value;
  };
  // Detection runs a system command; keep a fresh answer so routing never waits on it.
  void detect();
  const platform = browserExtensionPlatform();
  // One start attempt at a time, and after a browser that was started never connected (the
  // extension was removed, the browser is broken) page actions go straight to the Bot browser for
  // a while instead of each waiting out the 15 s.
  let starting: Promise<boolean> | undefined;
  let failedAt = 0;
  const ensureConnected = (signal?: AbortSignal): Promise<boolean> => {
    if (server?.host) return Promise.resolve(true);
    if (Date.now() - failedAt < 5 * 60_000) return Promise.resolve(false);
    starting ??= startBrowser(signal)
      .then(
        (ok) => {
          if (!ok) failedAt = Date.now();
          startFailed = !ok;
          return ok;
        },
        () => {
          failedAt = Date.now();
          startFailed = true;
          return false;
        },
      )
      .finally(() => {
        starting = undefined;
      });
    return starting;
  };
  const startBrowser = async (signal?: AbortSignal) => {
    const value = await detect();
    const candidates = BROWSERS.filter((browser) => seen[browser]);
    // ego lite runs the Chrome Web Store build, which says hello as "chrome", and reads Chrome's
    // native messaging hosts: when it is the default browser, start it rather than Chrome.
    const egoDefault = value.kind === "supported" && value.browser === "ego" && !!seen.chrome;
    const connectedDefault =
      value.kind === "supported" && value.browser !== "ego" && candidates.includes(value.browser);
    const browser =
      value.kind === "supported" && (connectedDefault || egoDefault)
        ? value.browser
        : candidates.sort((a, b) => (seen[b] ?? 0) - (seen[a] ?? 0))[0];
    if (!browser) return false;
    await platform.launch(browser, signal).catch(() => undefined);
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      if (server?.host) return true;
      await new Promise((resolve) => setTimeout(resolve, 250));
      signal?.throwIfAborted();
    }
    return !!server?.host;
  };
  let registered = false;
  let registration: "separate_data_dir" | "other_instance" | "registration_failed" | undefined =
    options.registrationSkipReason ? "separate_data_dir" : undefined;
  if (options.registrationSkipReason)
    options.logger.info(
      JSON.stringify({
        module: "browser-extension",
        event: "register_skipped",
        reason: options.registrationSkipReason,
      }),
    );
  const home = homedir();
  const log = (event: string, browser: NativeBrowser, reason: string) =>
    options.logger.info(JSON.stringify({ module: "browser-extension", event, browser, reason }));
  // The manifest names one launcher; which Pi Bot it belongs to is that launcher's data folder.
  const launcherFor = (browser: NativeBrowser) =>
    nativeManifestLauncher({ platform: process.platform, home, browser });
  const exists = (path: string) =>
    access(path).then(
      () => true,
      () => false,
    );
  let ownLauncher: string | undefined;
  /** Removes only manifests that start this instance's own launcher. */
  const revokeOwn = async (reason: string) => {
    if (!ownLauncher) return;
    for (const browser of BROWSERS) {
      if ((await launcherFor(browser)) !== ownLauncher) continue;
      if (await revokeNativeManifest({ platform: process.platform, home, browser }))
        log("revoked", browser, reason);
    }
  };
  const register = async (
    enabled: boolean,
    request: { explicit?: boolean; takeOver?: boolean },
  ) => {
    // Enable, takeover and disable all touch the account's browser host registrations.
    if (options.registrationSkipReason) return;
    ownLauncher ??= await platform.createLauncher({
      dataDir: options.dataDir,
      executable: options.executable,
      entry: options.entry,
      args: options.args,
    });
    if (!enabled) {
      await revokeOwn("preference_off");
      registered = false;
      registration = undefined;
      return;
    }
    let other = false;
    for (const browser of BROWSERS) {
      // Only browsers this user has (their profile folder exists); Windows reads the registry.
      const root = browserProfileRoot(process.platform, home, browser);
      if (
        root &&
        !(await stat(root).then(
          (info) => info.isDirectory(),
          () => false,
        ))
      )
        continue;
      const current = await launcherFor(browser);
      // Another Pi Bot whose launcher still exists keeps its manifest unless the user confirms.
      if (current && current !== ownLauncher && (await exists(current)) && !request.takeOver) {
        other = true;
        log("register_kept_other", browser, "other_instance");
        continue;
      }
      if (
        await registerNativeManifest({
          platform: process.platform,
          home,
          browser,
          launcher: ownLauncher,
        })
      )
        log(
          "registered",
          browser,
          request.takeOver
            ? "user_takeover"
            : current && current !== ownLauncher
              ? "stale_manifest"
              : request.explicit
                ? "user_enabled"
                : "default_install",
        );
    }
    registered = true;
    registration = other ? "other_instance" : undefined;
  };
  let registrationWork = Promise.resolve();
  return {
    extension: () => {
      const host = server?.host;
      return host
        ? { call: (method, params, signal) => host.call(method as never, params, signal) }
        : undefined;
    },
    browserId: () => {
      const browser = server?.host?.browser;
      return BROWSERS.find((known) => known === browser);
    },
    connection: () => {
      const host = server?.host;
      const identity = host?.identity;
      return host && identity ? { ...identity, version: host.version ?? "" } : undefined;
    },
    needsApproval: () => !server?.host && startFailed && versions.awaitingPermission(),
    ensureConnected,
    supported: () => detected?.value.kind === "supported" || Object.keys(seen).length > 0,
    navigation,
    takeStop: (botId: string) => stops.delete(botId),
    fallback: (botId, runId, reason) => {
      // Every page action of a run without the extension lands here; tell the brain once per run.
      const key = `${runId}:${reason ?? ""}`;
      if (!runId) {
        // Without a run the brain cannot find the topic for the line.
        options.logger.warn(
          JSON.stringify({ module: "browser-extension", event: "fallback_no_run", botId }),
        );
        return;
      }
      if (told.has(key)) return;
      told.add(key);
      if (told.size > 500) told.delete(told.values().next().value as string);
      options.fallback(botId, runId, reason);
    },
    async status() {
      const value = await detect();
      const id = value.kind === "supported" ? value.browser : (value.browser ?? null);
      const active = server?.host?.id as keyof typeof NAMES | undefined;
      return {
        defaultBrowser: id ? { id, name: NAMES[id] } : null,
        supported: value.kind === "supported",
        ...(registration && !server?.host ? { registration } : {}),
        ...(!server?.host && startFailed && versions.awaitingPermission()
          ? { needsApproval: true as const }
          : {}),
        ...(active && active !== id && NAMES[active]
          ? { activeBrowser: { name: NAMES[active] } }
          : {}),
        extension: server?.host
          ? "connected"
          : registered && Object.keys(seen).length > 0
            ? "installed"
            : value.kind === "supported"
              ? "not_installed"
              : "unsupported",
      };
    },
    register(enabled, request = {}) {
      const work = registrationWork
        .then(() => register(enabled, request))
        .catch((error: unknown) => {
          if (!enabled) throw error;
          registered = false;
          registration = "registration_failed";
          options.logger.warn(
            JSON.stringify({ module: "browser-extension", event: "register_failed" }),
          );
        });
      registrationWork = work.catch(() => {
        // A failed disable is reported by its caller. Later requests can still retry.
      });
      return work;
    },
    close: async () => {
      await server?.close();
    },
  };
}
