import { isAbsolute, join, posix, win32 } from "node:path";
import type { LocalToolResult } from "@pibot/agent";
import type { ComputerInput, ComputerPrepared, HostCall } from "@pibot/brain/kit";
import type {
  ComputerApp,
  ComputerDelivery,
  ComputerFailure,
  ComputerStepAction,
  ComputerStepReason,
  HostComputerMethods,
  ImageContent,
  Result,
} from "@pibot/computer-use-contract/full";
import { sameAppId, windowVisibilityReason } from "@pibot/computer-use-contract/full";
import type { ComputerExecutionRun } from "../../context.ts";
import { STOPPED_BY_USER } from "../grants/computer-grants.ts";
import { handoffCall } from "../handoff/computer-handoff-run.ts";
import { computerRetryGuard } from "../handoff/computer-retry-guard.ts";
import type { StepInput } from "../steps/computer-steps.ts";
import { browserAppGuard } from "./computer-browser-guard.ts";
import {
  computerProgress,
  computerStoppedText,
  finishComputerProgress,
} from "./computer-progress.ts";
import { failureText, treeText, treeTruncationText, untrusted } from "./computer-text.ts";
import { focusValueText } from "./computer-value.ts";

type Input = ComputerInput;
type Outcome<K extends keyof typeof HostComputerMethods> = Result<typeof HostComputerMethods, K>;

// Model-facing screenshots: long edge near the vision models' native size, bounded bytes so five
// stay well inside the 20 MB image budget of one tool result (pibot-tools).
const SCREENSHOT_EDGE = 1568;
const SCREENSHOT_BYTES = 1024 * 1024;
const DISPLAY_APP_ID = "pibot.display";
// Recent screenshots per run, for attaching to the pointer steps that click on them.
const SHOTS_KEPT = 3;

/** The plain cause a failed step row shows; raw driver details never reach Records. */
function failureReason(failure: ComputerFailure): ComputerStepReason | undefined {
  if (
    failure.detail === "window_minimized_stale_screenshot" ||
    failure.detail === "window_screenshot_empty"
  )
    return "screenshot_stale";
  const visibility = windowVisibilityReason(failure.detail);
  if (visibility) return visibility;
  if (failure.detail?.startsWith("window_covered_by_other_windows")) return "window_covered";
  if (failure.detail === "window_not_capturable") return "window_not_capturable";
  if (failure.detail?.startsWith("app_launching")) return "app_still_starting";
  // No input was sent because the target field could not be cleared as "not a password field".
  if (
    failure.detail?.startsWith("focus_check_unavailable") ||
    failure.detail?.startsWith("password_check_unavailable")
  )
    return "input_unverified";
  if (failure.detail?.startsWith("focus_check_occluded")) return "window_covered";
  if (failure.detail === "foreground_retry_unavailable") return "still_failing_in_front";
  if (failure.detail?.startsWith("target_app_not_frontmost")) return "not_frontmost";
  switch (failure.code) {
    case "app_not_running":
      return "app_not_running";
    case "window_not_found":
      return "window_not_found";
    case "stale_screenshot":
      return "screenshot_expired";
    case "stale_element":
      return "ui_changed";
    case "timeout":
      return "timed_out";
    case "driver_error":
      return "driver_error";
    default:
      // Grants, blocklist, permissions and refusals already read as "denied" or carry their own
      // card; a generic cause would only repeat them.
      return undefined;
  }
}

/**
 * Executes an operating-the-computer tool through `host.computer.*` with the run's
 * grant token. Refusals come back as text for the model; `needs_foreground` goes through the
 * grant gate's foreground confirmation and is retried once in the foreground. open_app /
 * open_file are opened by the host; a file path first passes the read_file gate.
 */
export async function executeComputer(
  run: ComputerExecutionRun,
  prepared: ComputerPrepared,
  input: Input,
  signal: AbortSignal,
): Promise<LocalToolResult> {
  const { local, context } = run;
  const stoppedByUser = () => local.computerGrants.stoppedByUser(context.runId);
  if (stoppedByUser()) return { text: STOPPED_BY_USER, isError: true };
  if (computerProgress(context).stopped)
    return { text: computerStoppedText(context), isError: true };
  const direct = local.computerHost(context);
  if (!direct)
    return {
      text: "这台电脑上不能操作电脑 / Operating the computer is unavailable on this host",
      isError: true,
    };
  const token = local.computerGrants.token(context.runId);
  if (!token)
    return {
      text: "这次运行没有操作电脑授权 / This run has no permission to operate the computer",
      isError: true,
    };
  const guard = computerRetryGuard(context, input.tool, input.args.app);
  if (guard.blocked) {
    return finishComputerProgress(run, input, { text: guard.blocked, isError: true });
  }
  const extensionFirst = await browserAppGuard(local, context, input, signal);
  if (extensionFirst) return { text: extensionFirst, isError: true };
  // The retry guard's host wrapper, plus the "come help for a moment" card on failures
  // the user can fix (permissions, windows, the retry limit).
  const handoff = handoffCall(run, prepared, input, direct, guard);
  let failed = false;
  const host: HostCall<typeof HostComputerMethods> = {
    async call(method, params, active) {
      const result = await handoff.host.call(method, params, active);
      failed =
        !!result &&
        "ok" in result &&
        !result.ok &&
        result.code !== "needs_foreground" &&
        result.code !== "cancelled";
      return result;
    },
  };
  const result = await handoff.finish(
    await executeWith(run, prepared, input, signal, host, token, handoff.record),
  );
  signal.throwIfAborted();
  // The revoke cancelled this call mid-way; its "cancelled" / "skipped" result would read as a
  // failure to retry, and it is no lack of progress either.
  if (stoppedByUser()) return { text: STOPPED_BY_USER, isError: true };
  return finishComputerProgress(run, input, result, failed);
}

async function executeWith(
  run: ComputerExecutionRun,
  prepared: ComputerPrepared,
  input: Input,
  signal: AbortSignal,
  host: HostCall<typeof HostComputerMethods>,
  token: string,
  record: (step: StepInput) => Promise<unknown>,
): Promise<LocalToolResult> {
  const { local, context } = run;
  const zh = context.language === "zh";
  context.computerElements ??= new Map();
  const elements = context.computerElements;
  const appOf = (id: string | undefined): ComputerApp => {
    if (!id) return { id: DISPLAY_APP_ID, name: zh ? "屏幕" : "Screen" };
    // Use the display name the user saw on the grant card rather than a raw package/bundle ID.
    const held = local.computerGrants
      .grantedApps(context.runId)
      .find((item) => sameAppId(item.id, id) || item.name.toLowerCase() === id.toLowerCase());
    return held ?? { id, name: id };
  };
  const step = (
    app: ComputerApp,
    method: "ui" | "coordinates" | "keys",
    target: string,
    result: "done" | "error" | "denied" | "skipped",
    stage: "background" | "foreground" = "background",
    image?: ImageContent,
    action?: ComputerStepAction,
    reason?: ComputerStepReason,
  ) =>
    record({
      toolCallId: prepared.call.id,
      app,
      method,
      stage,
      target,
      result,
      ...(image ? { image } : {}),
      ...(action ? { action } : {}),
      ...(reason ? { reason } : {}),
    });
  const refused = async (
    failure: ComputerFailure,
    app: ComputerApp,
    method: "ui" | "coordinates" | "keys",
    target: string,
    action?: ComputerStepAction,
    stage: "background" | "foreground" = "background",
  ): Promise<LocalToolResult> => {
    await step(
      app,
      method,
      target,
      ["app_not_granted", "app_blocked", "coordinates_not_allowed", "secure_field"].includes(
        failure.code,
      )
        ? "denied"
        : "error",
      stage,
      undefined,
      action,
      failureReason(failure),
    );
    const notFrontmostText =
      failure.detail?.startsWith("target_app_not_frontmost") && app.name
        ? `${app.name}没能切到最前面，这一步没有发出去（不是用户打断，操作授权仍有效）。可以再试一次，或请用户把${app.name}点到最前面后再继续 / ${app.name} could not be brought to the front, so this step was not sent (not interrupted by the user; your computer grant is still active). Try again or ask the user to bring ${app.name} to the front (${failure.code}: ${failure.detail})`
        : undefined;
    return {
      text: `${notFrontmostText ?? failureText(failure)}${
        failure.completed !== undefined
          ? `\n${zh ? "已完成" : "Completed"}: ${failure.completed}; ${zh ? "不要重放整批；核对后只提交尚未执行的动作" : "Do not replay the batch; verify before submitting only the remaining actions"}`
          : ""
      }`,
      isError: true,
    };
  };
  /** Pointer / keys / menus: background first, then the user-confirmed foreground. */
  const deliver = async <
    K extends "host.computer.pointer" | "host.computer.keys" | "host.computer.uiAction",
  >(
    send: (delivery: ComputerDelivery, windowOverride?: string) => Promise<Outcome<K>>,
    app: ComputerApp,
    method: "ui" | "coordinates" | "keys",
    target: string,
    description = target,
    image?: ImageContent,
    done?: (delivery: "background" | "foreground") => string,
    activate?: { window?: string; screenshotId?: string },
  ): Promise<LocalToolResult> => {
    let result = await send("auto");
    let attemptedForeground = false;
    if (!result.ok && result.code === "needs_foreground") {
      if (context.runWorkplace?.boundary.location?.target.startsWith("runner:")) {
        await step(app, method, target, "error", "background", image);
        return {
          text: "执行端暂不支持需要切到前台的操作，请使用后台操作或请用户手动处理 / Runner foreground operations are unsupported; use background actions or ask the user to act manually (runner_foreground_unsupported)",
          isError: true,
        };
      }
      const answer = await local.computerGrants.foreground(
        context,
        { app: app.id, description },
        signal,
      );
      if (answer === "skip" || answer === "timeout") {
        await step(app, method, target, "skipped", "foreground", image);
        return {
          text:
            answer === "timeout"
              ? "前台确认超时，这一步没有执行（不是用户打断，操作授权仍有效）。请告诉用户这一步需要前台确认，或换个办法 / Foreground confirmation timed out; this step was not run (not interrupted by the user; your computer grant is still active). Let the user know this step needed foreground confirmation, or try another way"
              : "用户跳过了这个前台步骤，请换个办法或告诉用户需要手动做什么 / The user skipped this foreground step; try another way or tell the user what to do by hand",
          isError: true,
        };
      }
      attemptedForeground = true;
      // After clicking Allow in Pi Bot, Pi Bot holds the foreground; explicitly bring the target
      // window to the front before sending foreground input so assertFrontmost succeeds.
      const brought = await host.call(
        "host.computer.bringToFront",
        {
          token,
          app: app.id,
          reason: "foreground_step",
          ...(activate?.window ? { window: activate.window } : {}),
          ...(activate?.screenshotId ? { screenshotId: activate.screenshotId } : {}),
        },
        signal,
      );
      if (!brought.ok && brought.code !== "unsupported") {
        // Release the foreground lock acquired above unless shutdown/drain is unconfirmed.
        if (!signal.aborted && !/drain_unconfirmed|client_retired/.test(brought.detail ?? ""))
          local.computerGrants.runs.lock.release(context.runId);
        return refused(brought, app, method, target, undefined, "foreground");
      }
      result = await send("foreground", brought.ok ? brought.window : undefined);
    }
    if (!result.ok)
      return refused(
        result,
        app,
        method,
        target,
        undefined,
        attemptedForeground ? "foreground" : "background",
      );
    const delivery = result.delivery ?? "background";
    await step(app, method, target, "done", delivery, image);
    if (done) return { text: done(delivery) };
    return {
      text: zh
        ? `完成（${result.delivery === "background" ? "后台" : "前台"}）`
        : `Done (${result.delivery})`,
    };
  };

  if (input.tool === "screenshot") {
    const { app, window, display, region } = input.args;
    const result = await host.call(
      "host.computer.screenshot",
      {
        token,
        ...(app ? { app } : {}),
        ...(window ? { window } : {}),
        ...(display !== undefined ? { display } : {}),
        ...(region ? { region } : {}),
        maxEdge: SCREENSHOT_EDGE,
        maxBytes: SCREENSHOT_BYTES,
      },
      signal,
    );
    const target = app ? (window ?? "window") : `display ${display ?? 0}`;
    if (!result.ok) return refused(result, appOf(app), "ui", target);
    await step(appOf(app), "ui", target, "done", "background", result.image);
    // Pointer steps show their click on the screenshot they refer to (the step view draws the
    // marker).
    context.computerShots ??= new Map();
    context.computerShots.set(result.screenshotId, result.image);
    for (const old of [...context.computerShots.keys()].slice(0, -SHOTS_KEPT))
      context.computerShots.delete(old);
    return {
      text: `${untrusted}\n${JSON.stringify({
        screenshotId: result.screenshotId,
        width: result.width,
        height: result.height,
        scope: result.scope,
        masked: result.masked,
      })}`,
      images: [result.image],
    };
  }
  if (input.tool === "ui_tree") {
    const { app, window, depth, filter, maxNodes } = input.args;
    const result = await host.call(
      "host.computer.uiTree",
      {
        token,
        app,
        ...(window ? { window } : {}),
        ...(depth ? { depth } : {}),
        ...(filter ? { filter } : {}),
        ...(maxNodes !== undefined ? { maxNodes } : {}),
      },
      signal,
    );
    if (!result.ok) {
      if (windowVisibilityReason(result.detail))
        return refused(result, appOf(app), "ui", window ?? "window");
      return { text: failureText(result), isError: true };
    }
    // Step descriptions name elements by role and name, never by values or typed text.
    elements.clear();
    for (const e of result.elements) elements.set(e.id, `${e.role}${e.name ? ` ${e.name}` : ""}`);
    return {
      text: `${untrusted}\nwindow ${JSON.stringify(result.window)}${treeTruncationText(result)}\n${treeText(result.elements)}`,
    };
  }
  if (input.tool === "ui_action") {
    const { app, window, elementId, action, value, path } = input.args;
    if (action === "batch") {
      const result = await host.call(
        "host.computer.uiAction",
        {
          token,
          app,
          ...(window ? { window } : {}),
          action: "batch",
          actions: input.args.actions ?? [],
        },
        signal,
      );
      const target = `batch ${input.args.actions?.length ?? 0}`;
      if (!result.ok) return refused(result, appOf(app), "ui", target);
      await step(appOf(app), "ui", target, "done");
      return { text: JSON.stringify({ completed: result.completed, effect: result.effect }) };
    }
    // The tool schema pairs action "menu" with path and every other action with elementId.
    if (action === "menu" || elementId === undefined) {
      const menu = (path ?? []).join(" › ");
      return deliver<"host.computer.uiAction">(
        (delivery, activeWindow) =>
          host.call(
            "host.computer.uiAction",
            {
              token,
              app,
              ...((activeWindow ?? window) ? { window: activeWindow ?? window } : {}),
              action: "menu",
              path: path ?? [],
              delivery,
            },
            signal,
          ),
        appOf(app),
        "ui",
        `menu ${menu}`.slice(0, 200),
        `${zh ? "菜单" : "menu"} ${menu}`.slice(0, 200),
        undefined,
        (delivery) =>
          zh
            ? `已${delivery === "background" ? "在后台" : "在前台"}按下菜单项，请用 ui_tree 核对效果`
            : `Pressed the menu item (${delivery}); check the effect with ui_tree`,
        { ...(window ? { window } : {}) },
      );
    }
    const target = `${action} ${(elements.get(elementId) ?? "element").slice(0, 200)}`;
    const result = await host.call(
      "host.computer.uiAction",
      {
        token,
        app,
        ...(window ? { window } : {}),
        elementId,
        action,
        ...(value !== undefined ? { value } : {}),
      },
      signal,
    );
    if (!result.ok) return refused(result, appOf(app), "ui", target);
    await step(appOf(app), "ui", target, "done");
    // A selection through UI Automation's Select can activate the app's window. The
    // row did get selected, so this is not a refusal, but the model must not be told "Done" for a
    // step the user watched bring the app to the front.
    if (result.note === "brought_window_to_front")
      return {
        text: zh
          ? "已选中，但这一步把应用的窗口带到了前台（原来的前台窗口被切走）。用 ui_tree 核对结果；不需要前台时尽量改用 press 或 keys / Selected, but this step brought the app's window to the front (the window that was in front lost it). Check the result with ui_tree; prefer press or keys when the app does not need to be in front."
          : "Selected, but this step brought the app's window to the front (the window that was in front lost it). Check the result with ui_tree; prefer press or keys when the app does not need to be in front.",
      };
    if (action === "select" && result.effect === "unverified")
      return {
        text: zh
          ? "已执行选择，但无法确认最终选中项与目标一致。先用 ui_tree 核对，不要直接重复选择 / Selection sent; the final selection could not be verified against the target. Check with ui_tree before selecting again."
          : "Selection sent; the final selection could not be verified against the target. Check with ui_tree before selecting again.",
      };
    return {
      text:
        result.effect === "confirmed"
          ? zh
            ? "完成"
            : "Done"
          : zh
            ? "已执行，但无法确认效果，可重读界面树核对 / Sent; the effect could not be confirmed, read the tree to check"
            : "Sent; the effect could not be confirmed. Read the tree to check.",
    };
  }
  if (input.tool === "pointer") {
    const { app, window, ...rest } = input.args;
    // The step view reads coordinate step targets as "x,y" in the screenshot's pixels.
    const target = `${Math.round(rest.x)},${Math.round(rest.y)}`;
    const description = `${rest.kind} ${target}${rest.to ? ` → ${Math.round(rest.to.x)},${Math.round(rest.to.y)}` : ""}`;
    return deliver<"host.computer.pointer">(
      (delivery, activeWindow) =>
        host.call(
          "host.computer.pointer",
          {
            token,
            app,
            ...((activeWindow ?? window) ? { window: activeWindow ?? window } : {}),
            ...rest,
            delivery,
          },
          signal,
        ),
      appOf(app),
      "coordinates",
      target,
      description,
      context.computerShots?.get(rest.screenshotId),
      undefined,
      { ...(window ? { window } : {}), screenshotId: rest.screenshotId },
    );
  }
  if (input.tool === "keys") {
    const { app, window, elementId, text, combo } = input.args;
    const where = elementId ? ` → ${(elements.get(elementId) ?? "element").slice(0, 200)}` : "";
    const typed =
      text !== undefined
        ? zh
          ? `输入 ${text.length} 个字符`
          : `type ${text.length} characters`
        : undefined;
    const target = `${[typed, combo?.join("+")].filter(Boolean).join(zh ? "，再按 " : ", then ")}${where}`;
    let echoed: string | undefined;
    const sent = await deliver<"host.computer.keys">(
      (delivery, activeWindow) =>
        host
          .call(
            "host.computer.keys",
            {
              token,
              app,
              ...((activeWindow ?? window) ? { window: activeWindow ?? window } : {}),
              ...(elementId ? { elementId } : {}),
              ...(text !== undefined ? { text } : {}),
              ...(combo ? { combo } : {}),
              delivery,
            },
            signal,
          )
          .then((result) => {
            if (result.ok) echoed = result.focusValue;
            return result;
          }),
      appOf(app),
      "keys",
      target,
      target,
      undefined,
      undefined,
      { ...(window ? { window } : {}) },
    );
    return {
      ...sent,
      text: sent.text + (sent.isError ? "" : focusValueText(echoed, local.deps.redactor)),
    };
  }
  const targetPath = context.runWorkplace?.boundary.location?.platform === "win32" ? win32 : posix;
  // open_app / open_file: the host opens with a fixed argv outside the command sandbox.
  const target =
    input.tool === "open_app"
      ? { kind: "app" as const, name: input.args.app }
      : {
          kind: "file" as const,
          path: context.runWorkplace?.boundary.location?.target.startsWith("runner:")
            ? targetPath.resolve(prepared.cwd, input.args.path)
            : isAbsolute(input.args.path)
              ? input.args.path
              : join(prepared.cwd, input.args.path),
          app: input.args.app,
        };
  const app = appOf(input.args.app);
  const subject =
    input.tool === "open_app" ? app.name : (target as { path: string }).path.split(/[\\/]/).pop();
  const description = `${zh ? "打开" : "open"} ${subject}`;
  // Also stored as data, so Records words it in the UI language rather than the run's.
  const action: ComputerStepAction = {
    kind: input.tool === "open_app" ? "open_app" : "open_file",
    subject: (subject ?? "").slice(0, 300),
  };
  // A file opened in an app is read by that app, so its path passes the same read gate
  // (workplaces, sensitive paths, approval card) as read_file.
  if (target.kind === "file") {
    const approved = await run.approveFile(target.path, signal);
    if (typeof approved === "string") {
      await step(app, "ui", description, "denied", "background", undefined, action);
      return { text: approved, isError: true };
    }
  }
  const opened = await host.call("host.computer.open", { token, target }, signal);
  if (!opened.ok) return refused(opened, app, "ui", description, action);
  await step(app, "ui", description, "done", "background", undefined, action);
  const identity = opened.app
    ? `\n${untrusted}\n${zh ? "实际应用（后续用 id）" : "Observed app (use its id next)"}: ${JSON.stringify(opened.app)}`
    : "";
  return { text: `${zh ? `已打开：${description}` : `Opened: ${description}`}${identity}` };
}
