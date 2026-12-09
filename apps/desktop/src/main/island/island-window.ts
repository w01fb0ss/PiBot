import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { Logger } from "@pibot/observability";
import type { LiveIslandPosition } from "@pibot/protocol";
import tokens from "@pibot/ui/tokens.css?raw";
import { BrowserWindow, ipcMain, nativeTheme, screen, session } from "electron";
import {
  IslandActionSchema,
  type IslandPresentation,
  LIVE_ISLAND_ACTION,
  LIVE_ISLAND_READY,
  LIVE_ISLAND_STATE,
} from "../../shared/live-island.ts";
import { islandState } from "./island-state.ts";

const PARTITION = "pibot-island";
// The first frame before the preload reports the pill's laid-out size.
const INITIAL = { width: 644, height: 72 };
const TOP_GAP = 6;
// Let the OS compositor commit the hidden island before display/window capture reads pixels.
const SCREENSHOT_SETTLE_MS = 40;
// The macOS panel needs to stay ordered in to avoid its show animation.
const FADE = process.platform === "darwin";

export type IslandPriority = "normal" | "guard";

// The page colours invert (--prim pill, --bg text), paused computer-use uses --warn, pill radius,
// theme shadow, 13 px. Colours come only from the shared theme tokens. Images are the Bots' own
// re-encoded avatars, so `img-src data:` is the only source the page may load.
// Wide rows are capped by `--island-room` (the display's width, set by the preload), never by
// `100vw`: the window is sized from the measured pill, so a viewport cap kept it at the compact
// avatars width and later full rows (hover, an approval, the "full" setting) stayed truncated.
export const ISLAND_PAGE_HTML = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<style>${tokens}
html,body{margin:0;background:transparent;overflow:hidden;font-family:var(--font-sans);user-select:none;cursor:default}
#host{display:inline-flex;flex-direction:column;align-items:center;padding:4px 12px 12px;
  opacity:var(--island-opacity,1);transition:opacity 160ms ease}
.pill{display:flex;align-items:center;gap:10px;height:44px;box-sizing:border-box;padding:0 8px 0 9px;
  border-radius:var(--radius-pill);background:var(--prim);color:var(--bg);box-shadow:var(--shadow);
  font-size:13px;position:relative;z-index:2;cursor:grab;white-space:nowrap}
body[data-dragging="true"] .pill{cursor:grabbing}
.pill.full{width:520px;max-width:calc(var(--island-room,100vw) - 24px)}
.pill.avatars{gap:6px;padding:0 12px 0 9px}
.pill.guard{width:620px;max-width:calc(var(--island-room,100vw) - 24px);gap:8px;padding:0 7px 0 9px}
.pill.guard .face{background:transparent}
.pill.guard + .pill.guard{margin-top:6px}
.pill.guard.paused{background:var(--warn);color:var(--bg)}
.face{width:26px;height:26px;flex:none;display:inline-flex;border-radius:50%;background:var(--bg);overflow:hidden}
.face svg,.face img{width:26px;height:26px;display:block}
.details{display:flex;align-items:baseline;flex:1;min-width:0}
.text,.runner{min-width:0;overflow:hidden;text-overflow:ellipsis}
.runner{flex:none;max-width:38%;margin-left:4px}
.text b{font-weight:600}
.sep{opacity:.6}
.time{opacity:.65;font-variant-numeric:tabular-nums}
.dot{width:8px;height:8px;border-radius:50%;background:var(--avatar-pink);margin-left:6px;flex:none;
  animation:pulse 1.2s ease-in-out infinite}
.guard-dot{width:8px;height:8px;border-radius:50%;background:var(--avatar-pink);flex:none}
.pill.guard.background .guard-dot,.pill.guard.foreground .guard-dot{animation:pulse 1.2s ease-in-out infinite}
.pill.guard.paused .guard-dot,.pill.guard.waiting .guard-dot{background:var(--bg);animation:none}
.guard-text{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.guard-hint{flex:none;font-size:12px;opacity:.62;margin-right:2px}
.guard-btn{height:30px;padding:0 13px;border:0;border-radius:var(--radius-pill);font:inherit;font-size:12.5px;
  cursor:pointer;flex:none;background:color-mix(in srgb,var(--bg) 18%,transparent);color:inherit;
  transition:background 120ms ease,opacity 120ms ease}
.guard-btn:hover{background:color-mix(in srgb,var(--bg) 28%,transparent)}
.guard-btn.primary{background:var(--bg);color:var(--prim);font-weight:600;padding:0 15px}
.guard-btn.primary:hover{background:var(--bg);opacity:.9}
.guard-confirm{display:flex;align-items:center;gap:10px;width:620px;max-width:calc(var(--island-room,100vw) - 24px);
  height:42px;box-sizing:border-box;margin-top:6px;padding:0 8px 0 14px;border-radius:var(--radius-pill);
  background:var(--card);color:var(--text);border:1px solid var(--b2);box-shadow:var(--shadow);
  font-size:13px;position:relative;z-index:2;white-space:nowrap}
.guard-confirm .guard-btn{background:var(--hover);color:var(--text)}
.guard-confirm .guard-btn:hover{background:var(--b2)}
.guard-confirm .guard-btn.primary{background:var(--prim);color:var(--bg)}
.guard-others{display:flex;align-items:center;gap:10px;width:576px;max-width:calc(var(--island-room,100vw) - 68px);
  box-sizing:border-box;margin-top:-10px;padding:14px 14px 7px;border-radius:0 0 16px 16px;
  background:color-mix(in srgb,var(--prim) 62%,var(--bg));color:var(--bg);box-shadow:var(--shadow);
  font-size:12px;position:relative;z-index:1;white-space:nowrap}
.guard-others-text{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;cursor:pointer;opacity:.94}
.guard-others-text.flip{animation:flip 180ms ease-out}
.guard-cycle{border:0;padding:2px 8px;margin:-2px -6px -2px 0;border-radius:var(--radius-pill);
  background:transparent;color:inherit;font:inherit;font-size:12px;opacity:.88;cursor:pointer;flex:none}
.guard-cycle:hover{background:color-mix(in srgb,var(--bg) 16%,transparent);opacity:1}
.count{opacity:.85;margin-left:2px}
.nav{display:flex;align-items:center;gap:2px;margin-left:4px;padding:0 4px;height:30px;border-radius:15px;
  background:color-mix(in srgb,var(--bg) 18%,transparent)}
.arrows{display:inline-flex;flex-direction:column}
.arrow{border:0;padding:0;margin:0;background:transparent;color:inherit;cursor:pointer;line-height:0;height:14px}
.arrow svg{width:14px;height:14px}
.index{font-variant-numeric:tabular-nums;font-size:12px;padding-right:4px}
.peek{width:480px;height:10px;margin-top:-4px;border-radius:0 0 14px 14px;
  background:color-mix(in srgb,var(--prim) 55%,var(--bg));box-shadow:var(--shadow)}
.tooltip{box-sizing:border-box;max-width:560px;margin-top:6px;padding:5px 10px;
  border-radius:var(--radius-pill);background:var(--prim);color:var(--bg);font-size:13px;
  overflow-wrap:anywhere;pointer-events:none}
.details.flip{animation:flip 180ms ease-out}
@keyframes pulse{50%{opacity:.35}}
@keyframes flip{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){#host{transition:none}.dot,.guard-dot,.details.flip,.guard-others-text.flip{animation:none!important}}
</style></head><body><div id="host" role="status" aria-live="polite"></div></body></html>`;

/**
 * The live island window shows without taking focus (`showInactive`). On Windows it stays
 * focusable (without `WS_EX_NOACTIVATE`) so a real click on a normal activity item transfers OS
 * foreground rights to the owner process before handing activation to the GUI or its launcher.
 * During computer-use, it elevates to `screen-saver` level and can be temporarily hidden around
 * desktop screenshots so the Bot never captures or clicks its own control bar.
 */
export function createIslandWindow(options: {
  dataDir?: string;
  outputDir: string;
  logger: Logger;
  open(key: string): void | Promise<void>;
  onGuardAction?(action: unknown): void;
}) {
  const persisted = options.dataDir ? islandState(options.dataDir, options.logger) : undefined;
  let window: BrowserWindow | undefined;
  let ready = false;
  let canShow = false;
  let latest: IslandPresentation["view"] | undefined;
  let priority: IslandPriority = "normal";
  let suppressedCount = 0;
  let size = INITIAL;
  let customPosition: LiveIslandPosition | null = persisted?.position ?? null;
  let anchorWidth: number | undefined;
  let drag: { cursor: Electron.Point; origin: Electron.Rectangle } | undefined;
  const report = (event: "create" | "show" | "failed", reason: string) => {
    const line = JSON.stringify({
      module: "live-island",
      event,
      platform: process.platform,
      reason,
    });
    if (event === "failed") options.logger.warn(line);
    else options.logger.info(line);
  };
  const clampToDisplay = (
    x: number,
    y: number,
    width: number,
    height: number,
    refPoint: { x: number; y: number },
  ) => {
    const area = screen.getDisplayNearestPoint(refPoint).workArea;
    const clampedWidth = Math.max(1, Math.min(width, area.width));
    const clampedHeight = Math.max(1, Math.min(height, area.height));
    return {
      x: Math.round(
        Math.min(Math.max(x, area.x), Math.max(area.x, area.x + area.width - clampedWidth)),
      ),
      y: Math.round(
        Math.min(Math.max(y, area.y), Math.max(area.y, area.y + area.height - clampedHeight)),
      ),
      width: clampedWidth,
      height: clampedHeight,
    };
  };
  const bounds = () => {
    if (customPosition) {
      const refWidth = anchorWidth ?? size.width;
      const x = customPosition.x + Math.round((refWidth - size.width) / 2);
      return clampToDisplay(x, customPosition.y, size.width, size.height, {
        x: customPosition.x + Math.round(refWidth / 2),
        y: customPosition.y + Math.round(size.height / 2),
      });
    }
    const area = screen.getPrimaryDisplay().workArea;
    const gap = Math.min(TOP_GAP, Math.max(0, area.height - 1));
    const width = Math.max(1, Math.min(size.width, area.width));
    return {
      width,
      height: Math.max(1, Math.min(size.height, area.height - gap)),
      x: Math.round(area.x + (area.width - width) / 2),
      y: area.y + gap,
    };
  };
  const applyLevel = (target: BrowserWindow) => {
    try {
      target.setAlwaysOnTop(true, priority === "guard" ? "screen-saver" : "pop-up-menu");
    } catch {
      // Wayland compositors may reject always-on-top pinning; degrade gracefully.
    }
  };
  const applyHiddenVisual = (target: BrowserWindow) => {
    if (!FADE) {
      if (target.isVisible()) target.hide();
      return;
    }
    // Setting alpha to 0 avoids macOS's panel open/close animation and drops the window from
    // CGWindowListCopyWindowInfo / screenWindows occlusion checks (`kCGWindowAlpha === 0`).
    target.setOpacity(0);
    target.setIgnoreMouseEvents(true);
  };
  const applyVisibleVisual = (target: BrowserWindow) => {
    if (suppressedCount > 0 || !latest || !canShow || target.isDestroyed()) return;
    if (!target.isVisible()) {
      try {
        target.showInactive();
        if (target.isVisible()) report("show", "shown_inactive");
        else report("failed", "window_not_visible");
      } catch {
        report("failed", "show_inactive_failed");
      }
    }
    if (FADE) {
      target.setIgnoreMouseEvents(false);
      target.setOpacity(1);
    }
  };
  const send = () => {
    if (!window || window.isDestroyed() || !ready) return;
    window.webContents.send(
      LIVE_ISLAND_STATE,
      latest ? { ...latest, theme: nativeTheme.shouldUseDarkColors ? "dark" : "light" } : null,
    );
  };
  const fromWindow = (event: Electron.IpcMainEvent) =>
    !!window && !window.isDestroyed() && event.sender === window.webContents;
  const onReady = (event: Electron.IpcMainEvent) => {
    if (!fromWindow(event)) return;
    ready = true;
    send();
    // The X11 owner can start with no mapped windows. The preload is ready even when
    // Chromium hasn't produced the hidden window's first compositor frame.
    if (process.platform === "linux" && window) {
      canShow = true;
      applyVisibleVisual(window);
    }
  };
  const open = async (clicked: BrowserWindow, key: string) => {
    if (process.platform === "win32" && !clicked.isDestroyed() && !clicked.isFocused()) {
      // A click on a focusable window already activates the owner; reinforce if focus slipped.
      clicked.focus();
    }
    await options.open(key);
  };
  const onAction = (event: Electron.IpcMainEvent, raw: unknown) => {
    if (!latest || !fromWindow(event)) return;
    const parsed = IslandActionSchema.safeParse(raw);
    if (!parsed.success) return;
    if (parsed.data.kind === "size") {
      size = { width: parsed.data.width, height: parsed.data.height };
      if (customPosition && anchorWidth === undefined) anchorWidth = size.width;
      if (!drag && window && !window.isDestroyed()) window.setBounds(bounds());
      return;
    }
    if (parsed.data.kind === "drag") {
      if (!window || window.isDestroyed()) {
        drag = undefined;
        return;
      }
      if (parsed.data.phase === "start") {
        drag = { cursor: screen.getCursorScreenPoint(), origin: window.getBounds() };
        return;
      }
      if (!drag) return;
      const cursor = screen.getCursorScreenPoint();
      const next = clampToDisplay(
        drag.origin.x + (cursor.x - drag.cursor.x),
        drag.origin.y + (cursor.y - drag.cursor.y),
        drag.origin.width,
        drag.origin.height,
        cursor,
      );
      window.setBounds(next);
      if (parsed.data.phase === "end") {
        drag = undefined;
        customPosition = { x: next.x, y: next.y };
        anchorWidth = next.width;
        persisted?.save(customPosition);
      }
      return;
    }
    if (parsed.data.kind === "guard") {
      options.onGuardAction?.(parsed.data.action);
      return;
    }
    const { key } = parsed.data;
    if (window && latest.items.some((item) => item.key === key))
      void open(window, key).catch(() => report("failed", "open_failed"));
  };
  // The work area moves with the menu bar, Dock, taskbar and display changes.
  const onDisplay = () => {
    if (!drag && window && !window.isDestroyed()) window.setBounds(bounds());
  };
  ipcMain.on(LIVE_ISLAND_READY, onReady);
  ipcMain.on(LIVE_ISLAND_ACTION, onAction);
  nativeTheme.on("updated", send);
  screen.on("display-metrics-changed", onDisplay);
  screen.on("display-added", onDisplay);
  screen.on("display-removed", onDisplay);

  const create = (title: string) => {
    session
      .fromPartition(PARTITION)
      .setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    const created = new BrowserWindow({
      ...bounds(),
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      // Windows blocks SetForegroundWindow after clicking a WS_EX_NOACTIVATE window when another
      // app holds foreground lock; showing with showInactive() still keeps display non-activating.
      focusable: process.platform === "win32",
      alwaysOnTop: true,
      hasShadow: false,
      title,
      // A non-activating panel on macOS: clicks work without pulling focus from the user's app.
      ...(process.platform === "darwin" ? { type: "panel" } : {}),
      webPreferences: {
        preload: join(options.outputDir, "..", "preload", "live-island.cjs"),
        partition: PARTITION,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false,
        backgroundThrottling: false,
      },
    });
    window = created;
    report("create", "window_created");
    const fail = (reason: string) => {
      if (window !== created || created.isDestroyed()) return;
      report("failed", reason);
      created.destroy();
    };
    try {
      applyLevel(created);
      if (process.platform !== "win32") {
        try {
          // skipTransformProcessType keeps the dock-less background owner from becoming a regular app.
          created.setVisibleOnAllWorkspaces(true, {
            visibleOnFullScreen: true,
            skipTransformProcessType: true,
          });
        } catch {
          // Wayland compositors may not support cross-workspace pinning; keep the window usable.
        }
      }
      created.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      created.webContents.on("will-navigate", (event) => event.preventDefault());
      created.webContents.on("preload-error", () => fail("preload_failed"));
      created.webContents.on("render-process-gone", () => fail("renderer_gone"));
      created.once("closed", () => {
        if (window === created) {
          window = undefined;
          ready = false;
          canShow = false;
          drag = undefined;
        }
      });
      const showWhenReady = () => {
        if (window !== created || created.isDestroyed()) return;
        canShow = true;
        applyVisibleVisual(created);
      };
      if (process.platform === "darwin") created.once("ready-to-show", showWhenReady);
      // Windows can defer a hidden transparent window's first paint. Its document load does
      // not need a compositor frame, and showing the transparent page won't steal focus.
      void created
        .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(ISLAND_PAGE_HTML)}`)
        .then(
          () => {
            if (process.platform === "win32") showWhenReady();
          },
          () => fail("document_load_failed"),
        );
    } catch {
      fail("window_setup_failed");
      window = undefined;
    }
  };

  return {
    show({ title, view }: IslandPresentation, nextPriority: IslandPriority = "normal") {
      latest = view;
      const levelChanged = priority !== nextPriority;
      priority = nextPriority;
      if (!window || window.isDestroyed()) {
        try {
          create(title);
        } catch {
          report("failed", "window_create_failed");
        }
      } else {
        if (window.getTitle() !== title) window.setTitle(title);
        if (levelChanged) applyLevel(window);
        applyVisibleVisual(window);
      }
      send();
    },
    hide() {
      drag = undefined;
      priority = "normal";
      if (!latest) return;
      latest = undefined;
      // Opacity and click-through do not necessarily dispatch pointerleave to the document.
      send();
      if (!window || window.isDestroyed()) return;
      applyHiddenVisual(window);
    },
    async withHiddenForScreenshot<T>(fn: () => Promise<T>): Promise<T> {
      suppressedCount++;
      const shouldHide =
        suppressedCount === 1 && !!window && !window.isDestroyed() && !!latest && canShow;
      if (shouldHide && window) {
        applyHiddenVisual(window);
        await delay(SCREENSHOT_SETTLE_MS);
      }
      try {
        return await fn();
      } finally {
        suppressedCount = Math.max(0, suppressedCount - 1);
        if (suppressedCount === 0 && window && !window.isDestroyed() && latest && canShow) {
          applyVisibleVisual(window);
        }
      }
    },
    resetPosition() {
      drag = undefined;
      customPosition = null;
      anchorWidth = undefined;
      persisted?.save(null);
      if (window && !window.isDestroyed()) window.setBounds(bounds());
    },
    destroy() {
      drag = undefined;
      suppressedCount = 0;
      ipcMain.off(LIVE_ISLAND_READY, onReady);
      ipcMain.off(LIVE_ISLAND_ACTION, onAction);
      nativeTheme.off("updated", send);
      screen.off("display-metrics-changed", onDisplay);
      screen.off("display-added", onDisplay);
      screen.off("display-removed", onDisplay);
      if (window && !window.isDestroyed()) window.destroy();
      window = undefined;
    },
  };
}
