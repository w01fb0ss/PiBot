import { setTimeout } from "node:timers/promises";
import type { HostComputerParams } from "@pibot/protocol-base";
import {
  type Call,
  forgetRunningApps,
  forgetWindows,
  resolveApp,
  resolveWindow,
  type ServiceContext,
} from "../core/context.ts";
import { ComputerError, notDelivered } from "../core/errors.ts";
import { offscreenDetail } from "../core/window-visibility.ts";

/** Raise only an existing window of the granted app; never launch or switch to another app. */
export async function bringToFront(
  ctx: ServiceContext,
  call: Call,
  p: HostComputerParams["host.computer.bringToFront"],
  callerSignal?: AbortSignal,
) {
  // Resolving, raising and re-reading are several driver round trips; a slow Windows VM spent
  // 5.97 s on a success and timed out at 6 s on a window it had in fact restored. Later, under
  // load, the app lookup (~5 s) plus a cold PowerShell activation (~20 s) overran 15 s and left
  // the window restored but not in front. The user asked for this step, so it may take longer;
  // the driver's own activation script still stops at 30 s.
  const signal = AbortSignal.any([
    call.signal,
    AbortSignal.timeout(45_000),
    ...(callerSignal ? [callerSignal] : []),
  ]);
  const active = { ...call, signal };
  try {
    forgetRunningApps(ctx);
    const app = await resolveApp(ctx, active, p.app);
    forgetWindows(ctx, app.pid);
    let target = p.window;
    if (p.screenshotId) {
      const frame = ctx.frames.get(p.screenshotId, call.grantKey);
      if (frame?.kind !== "window" || frame.pid !== app.pid || !frame.windowId)
        throw new ComputerError("stale_screenshot", "take_a_new_screenshot");
      target = frame.windowId;
    }
    const window = await resolveWindow(ctx, active, app, target);
    if (target && (p.screenshotId || /^\d+$/.test(target)) && window.id !== target)
      throw new ComputerError("window_not_found", "no_such_window");
    if (!ctx.driver.bringToFront)
      throw new ComputerError("unsupported", "window_activation_unsupported");
    if ((await ctx.driver.session(signal)).locked) throw new ComputerError("screen_locked");
    signal.throwIfAborted();
    await ctx.driver.bringToFront(window, signal);
    // Spaces/Stage Manager animate. Re-read the exact window; a different front window is not success.
    let visible = false;
    for (let i = 0; i < 10; i++) {
      signal.throwIfAborted();
      if ((await ctx.driver.session(signal)).locked) throw new ComputerError("screen_locked");
      const current = (await ctx.driver.windows(app.pid, signal)).find((w) => w.id === window.id);
      const front = await ctx.driver.frontmostApp(signal);
      visible = !!current && !offscreenDetail(current);
      const isFront =
        front?.pid === app.pid || (window.hostPid !== undefined && front?.pid === window.hostPid);
      if (visible && isFront) return { ok: true as const, window: window.id };
      await setTimeout(200, undefined, { signal });
    }
    if (p.reason === "foreground_step" && visible)
      throw notDelivered("target_moved", "target_app_not_frontmost");
    throw new ComputerError("window_not_found", "window_still_offscreen");
  } catch (error) {
    // Do not turn an unconfirmed driver shutdown into a normal timeout receipt.
    if (
      error instanceof ComputerError &&
      /drain_unconfirmed|client_retired/.test(error.detail ?? "")
    )
      throw error;
    if (call.signal.aborted || callerSignal?.aborted)
      throw new ComputerError("cancelled", "window_activation");
    if (signal.aborted) throw new ComputerError("timeout", "window_activation");
    throw error;
  } finally {
    forgetRunningApps(ctx);
    forgetWindows(ctx);
  }
}
