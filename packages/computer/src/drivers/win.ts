// Keep Windows computer actions tied to the host’s Windows app identities.
import { ComputerError, notDelivered } from "../core/errors.ts";
import type { AppInfo, ComputerDriver, SessionState, WindowInfo } from "../core/types.ts";
import { windowsPackagedAppId } from "../core/windows-app-id.ts";
import type { Cua } from "../cua/loader.ts";
import { createCuaComputerDriver, parkedRect, runningAppRows } from "./cua-driver.ts";
import { createWindowsAppList, type WindowsAppListSource } from "./win-app-list.ts";
import {
  packagedAppIdForImage,
  resolveWindowsAppName,
  uniqueWindowsApps,
  windowsAppId,
  windowsLaunchPath,
} from "./win-app-names.ts";
import { createWindowsFrameHosts, isFrameHostApp } from "./win-frame-hosts.ts";
import { createWindowsProcessPaths } from "./win-process-paths.ts";
import { createWindowsSecureFocus } from "./win-secure-focus.ts";
import { createWindowsStartApps } from "./win-start-apps.ts";
import { restoreWindowsWindow } from "./win-window-foreground.ts";

/**
 * Windows: Cua for everything including background coordinate input (20/20 hits
 * on occluded windows, cursor untouched). Known gaps: elevated (admin) windows
 * reject input from a normal process (UIPI); a non-interactive session (session 0) cannot
 * create the driver at all, which surfaces as `unavailableReason`. Password-field detection for
 * free-form keys comes from UI Automation plus the Win32 edit style (win-secure-focus); an
 * inconclusive answer refuses the input instead of letting it through.
 *
 * Classic store apps (Calculator, Settings) draw inside an ApplicationFrameHost.exe window and
 * were therefore listed as a process that belongs to no app; win-frame-hosts pairs each frame
 * window with the process drawing inside it and the rows below report that process.
 *
 * A minimized store app is suspended: its content window leaves the frame and waits, cloaked, as a
 * top-level window of the app's process. Cua listed that leftover as the app's window, so a
 * screenshot "worked" (a stale picture), the tree read failed as "app launching" and clicks lost
 * their screenshot context, and the "bring it forward" card never appeared. win-frame-hosts now
 * pairs the minimized frame itself and names the leftovers so they are never used.
 */
export function createWindowsDriver(options: {
  load(): Promise<Cua>;
  /** Idle seconds and lock state from the host (Electron powerMonitor). */
  session(signal?: AbortSignal): Promise<SessionState>;
  timeoutMs?: number;
  windowsProgramFiles?: string;
  /** Off-main-thread Cua list_apps reader injected by the desktop host to avoid stalling Electron. */
  appList?: WindowsAppListSource;
}): ComputerDriver {
  const enrichApps = createWindowsProcessPaths();
  const cua = createCuaComputerDriver({
    platform: "win32",
    load: options.load,
    timeoutMs: options.timeoutMs,
    features: {
      backgroundClick: true,
      backgroundDrag: true,
      backgroundKeys: true,
      // Cua's Windows tree reports password edits as plain Edit.
      secureTree: false,
    },
    appId: (app, apps) => windowsAppId(app, apps, options.windowsProgramFiles),
    enrichApps,
    session: options.session,
  });
  const secure = createWindowsSecureFocus();
  const frames = createWindowsFrameHosts();
  const externalAppList = options.appList;
  const appList = createWindowsAppList(
    externalAppList
      ? async (signal) => enrichApps(await externalAppList.read(signal), signal)
      : async () => (await (await cua.cua()).listApps()).apps,
    externalAppList ? { onRelease: () => externalAppList.release?.() } : undefined,
  );
  const startNames = createWindowsStartApps();
  /** The installed rows and the Start-menu names, asked for together (two separate sources). */
  const installedRows = (signal?: AbortSignal) =>
    Promise.all([appList.installed(signal), startNames()]);
  const detachedOut = (detached: ReadonlySet<string>) => (window: WindowInfo) =>
    !detached.has(`${window.pid}:${window.id}`);

  /**
   * The frame host row names no app the user can grant ("applicationframehost.exe"). Each frame it
   * hosts is listed under the hosted app's own identity instead; an identity the app list does not
   * prove keeps the frame host row and the honest "unsupported" answer.
   */
  async function hostedApps(
    installed: readonly { name: string; launchPath?: string | null }[],
    signal?: AbortSignal,
  ) {
    const rows: AppInfo[] = [];
    const replaced = new Set<number>();
    const hostedPids = new Set<number>();
    for (const frame of await frames.frames(signal)) {
      // Cua does not list the app's own process, so only the installed rows of the same list can
      // name it; passing the running rows never matched Calculator.
      const id = packagedAppIdForImage(frame.appPath ?? "", installed, options.windowsProgramFiles);
      if (!id || hostedPids.has(frame.appPid)) continue;
      hostedPids.add(frame.appPid);
      replaced.add(frame.hostPid);
      rows.push({ id, name: frame.title ?? id, pid: frame.appPid, active: frame.foreground });
    }
    return { rows, replaced, hostedPids };
  }

  const driver: ComputerDriver = {
    ...cua.driver,
    // Cua cannot tell whether the focused control is a password field; UI Automation can.
    secureFocus: secure.secureFocus,
    async listApps(signal) {
      // One Cua list feeds both the running rows and the hosted identity; asking Cua twice would
      // add a full round trip to every list_apps.
      const listed = { apps: await appList.current(signal) };
      const apps = runningAppRows(listed.apps, windowsAppId);
      // Only a listed frame host can hide a store app, so the usual list_apps never pays for the
      // query at all.
      if (!listed.apps.some(isFrameHostApp)) return apps;
      const hosted = await hostedApps(listed.apps, signal);
      if (!hosted.rows.length) return apps;
      // The frame host row is not the app, and a running row for the hosted process itself would
      // repeat the hosted row (same id, same pid): Cua sometimes lists CalculatorApp.exe next to
      // ApplicationFrameHost.
      return [
        ...apps.filter((app) => !hosted.replaced.has(app.pid) && !hosted.hostedPids.has(app.pid)),
        ...hosted.rows,
      ];
    },
    // Cua's own foreground check reads its own list; it must see the hosted rows too, or a
    // foreground keystroke into a store app would be refused as "not frontmost".
    async frontmostApp(signal) {
      return (await driver.listApps(signal)).find((app) => app.active) ?? null;
    },
    async windows(pid, signal) {
      const answer = await frames.answer(signal);
      const own = answer.frames.filter((frame) => frame.appPid === pid);
      if (!own.length)
        return (await cua.driver.windows(pid, signal)).filter(detachedOut(answer.detached));
      const hostPid = own[0]?.hostPid;
      if (hostPid === undefined) return [];
      const listed = await cua.driver.windows(hostPid, signal);
      const byWindow = new Map(own.map((frame) => [frame.windowId, frame]));
      return listed.flatMap((window) => {
        const frame = byWindow.get(window.id);
        // The frame host may also carry windows we did not pair; they stay out of this app.
        return frame
          ? [
              {
                ...window,
                pid: frame.appPid,
                hostPid: frame.hostPid,
                // Windows' own answer, in case Cua's row for the frame does not say it.
                minimized: window.minimized || frame.minimized,
              },
            ]
          : [];
      });
    },
    async onScreenWindows(signal) {
      const listed = await cua.driver.onScreenWindows(signal);
      const answer = await frames.answer(signal);
      if (!answer.frames.length && !answer.detached.size) return listed;
      const byWindow = new Map(
        answer.frames.map((frame) => [`${frame.hostPid}:${frame.windowId}`, frame]),
      );
      // A cloaked leftover is not on screen; counting it would unmask its area in a display shot.
      return listed.filter(detachedOut(answer.detached)).map((window) => {
        const frame = byWindow.get(`${window.pid}:${window.id}`);
        return frame ? { ...window, pid: frame.appPid, hostPid: frame.hostPid } : window;
      });
    },
    async captureWindow(window, signal) {
      const shot = await cua.driver.captureWindow(window, signal);
      // Windows stops repainting iconic (minimized) windows in DWM, so any bitmap returned for
      // one is a stale pre-minimize surface or a caption stub rather than live content.
      if (
        window.minimized ||
        parkedRect(shot.bounds) ||
        shot.bounds.width < 2 ||
        shot.bounds.height < 2
      )
        throw notDelivered("window_not_found", "window_minimized_stale_screenshot");
      return shot;
    },
    async bringToFront(window, signal) {
      const isFrontmost = async () => {
        const front = await driver.frontmostApp(signal);
        return (
          !!front &&
          (front.pid === window.pid ||
            (window.hostPid !== undefined && front.pid === window.hostPid))
        );
      };
      try {
        // Cua is preferred, but Windows' foreground lock can silently reject its activation when
        // Pi Bot GUI holds focus (e.g. right after clicking Allow on a foreground card). Verify
        // the target is both visible and actually frontmost before skipping the Win32 fallback.
        await (await cua.cua()).tool(
          "bring_to_front",
          { pid: window.hostPid ?? window.pid, window_id: BigInt(window.id) },
          signal,
        );
        if (!window.minimized && window.onScreen) {
          if (await isFrontmost()) return;
        } else {
          const current = (await driver.windows(window.pid, signal)).find(
            (w) => w.id === window.id,
          );
          if (current?.onScreen && !current.minimized && (await isFrontmost())) return;
        }
      } catch (error) {
        if (
          !(error instanceof ComputerError) ||
          signal.aborted ||
          !["unsupported", "window_not_found", "needs_foreground", "driver_error"].includes(
            error.code,
          ) ||
          /drain_unconfirmed|client_retired/.test(error.detail ?? "")
        )
          throw error;
      }
      await restoreWindowsWindow(window, signal);
    },
    // A covered window has no usable point, but its elements can still be identified.
    secureElement: secure.secureElement,
    // Selecting a row goes through UI Automation rather than Cua's "pick" click, which moved the
    // real pointer onto the row and back.
    selectElement: secure.selectElement,
    async release() {
      // The resident PowerShell helpers and off-thread app-list worker outlive a single call; stop them with the driver.
      frames.release();
      secure.release();
      await appList.release();
      await cua.driver.release?.();
    },
    async resolveAppName(name, signal) {
      const [apps, start] = await installedRows(signal);
      return resolveWindowsAppName(name, apps, options.windowsProgramFiles, start);
    },
    async installedApps(limit, signal) {
      const [rows, start] = await installedRows(signal);
      const apps = new Map<string, { id: string; name: string }>();
      for (const app of uniqueWindowsApps(rows, options.windowsProgramFiles)) {
        const id = windowsAppId(app, rows, options.windowsProgramFiles);
        const key = id.toLowerCase();
        // The installed (AppsFolder) row names a packaged app by its package; its running process
        // row shares the id but may carry the bare exe name. The Start menu's own name ("计算器"
        // rather than the package's "Windows 计算器") is what the user and the model know it by.
        const launcher = !!app.launchPath && windowsPackagedAppId(app.launchPath) === key;
        if (!apps.has(key) || launcher)
          apps.set(key, { id, name: start.get(key) ?? (app.name || id) });
      }
      return { apps: [...apps.values()].slice(0, limit), truncated: apps.size > limit };
    },
    async launchPath(id, signal) {
      return windowsLaunchPath(id, await appList.installed(signal), options.windowsProgramFiles);
    },
    async unavailableReason(signal) {
      const reason = await cua.driver.unavailableReason(signal);
      // Settings · Computer and the grant check ask this first; enumerating the installed apps now
      // keeps the first grant check from waiting for Windows' cold app enumeration.
      if (!reason) {
        appList.warm();
        void startNames();
      }
      return reason;
    },
  };
  return driver;
}
