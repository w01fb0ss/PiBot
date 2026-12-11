import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Logger } from "@pibot/observability";
import { DesktopStateSchema } from "@pibot/protocol-base/desktop-state";

export interface Bounds {
  x?: number;
  y?: number;
  width: number;
  height: number;
}
export interface DesktopState {
  bounds: Bounds;
  closeToTrayHintShown: boolean;
  openAtLogin: boolean | undefined;
}

export function restoreBounds(value: unknown, displays: readonly Bounds[]): Bounds {
  const fallback = { width: 1280, height: 800 };
  if (!value || typeof value !== "object") return fallback;
  const candidate = value as Record<string, unknown>;
  const { x, y, width, height } = candidate;
  if (
    typeof width !== "number" ||
    typeof height !== "number" ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width < 960 ||
    height < 640
  )
    return fallback;
  const bounds = { width: Math.round(width), height: Math.round(height) };
  if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y))
    return bounds;
  const display = displays.find(
    (area) =>
      x + width > (area.x ?? 0) + 80 &&
      x < (area.x ?? 0) + area.width - 80 &&
      y >= (area.y ?? 0) &&
      y < (area.y ?? 0) + area.height - 80,
  );
  if (!display) return bounds;
  // Saved on a larger screen (a lower resolution, an unplugged monitor): shrink to the screen it
  // reopens on and move it fully inside, instead of leaving the edges and buttons off-screen.
  const left = display.x ?? 0;
  const top = display.y ?? 0;
  const fitted = {
    width: Math.min(bounds.width, display.width),
    height: Math.min(bounds.height, display.height),
  };
  return {
    ...fitted,
    x: Math.round(Math.min(Math.max(x, left), left + display.width - fitted.width)),
    y: Math.round(Math.min(Math.max(y, top), top + display.height - fitted.height)),
  };
}

export function desktopState(dataDir: string, displays: readonly Bounds[], logger: Logger) {
  const file = join(dataDir, "desktop-state.json");
  let saved: Partial<DesktopState> = {};
  try {
    saved = DesktopStateSchema.parse(JSON.parse(readFileSync(file, "utf8")));
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT"))
      logger.warn("desktop state unreadable or invalid, using defaults");
  }
  const state: DesktopState = {
    bounds: restoreBounds(saved.bounds, displays),
    closeToTrayHintShown: saved.closeToTrayHintShown === true,
    // Bounds may be saved before brain settings arrive; unknown must not unregister login.
    openAtLogin: saved.openAtLogin,
  };
  return {
    state,
    save() {
      const temporary = `${file}.tmp`;
      writeFileSync(temporary, JSON.stringify(state), { mode: 0o600 });
      renameSync(temporary, file);
    },
  };
}
