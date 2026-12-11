import type { ComputerInput, ComputerRunContext } from "@pibot/brain/kit";
import type { ComputerContext } from "../../context.ts";

type Browser = "chrome" | "edge" | "brave" | "chromium" | "firefox" | "ego";

/**
 * The browser behind a computer-use app ID on each platform: macOS bundle IDs, Windows
 * executables and Linux desktop entries. Other apps (Safari included) are not guarded.
 */
const APP_BROWSERS: readonly [RegExp, Browser][] = [
  [/^com\.google\.chrome(?:\.|$)|^chrome\.exe$|^google-chrome/, "chrome"],
  [/^com\.microsoft\.edgemac(?:\.|$)|^msedge\.exe$|^microsoft-edge/, "edge"],
  [/^com\.brave\.browser(?:\.|$)|^brave\.exe$|^brave-browser/, "brave"],
  [/^org\.chromium\.chromium$|^chromium(?:\.exe|-browser)?$/, "chromium"],
  [/^org\.mozilla\.firefox|^firefox(?:\.exe)?$/, "firefox"],
  [/citrolabs\.ego/, "ego"],
];
const family = (browser: Browser) => (browser === "firefox" ? "firefox" : "chromium");

/** Steps that send input to the app; screenshots, trees and plain pointer moves only look. */
function inputStep(input: ComputerInput) {
  if (input.tool === "keys" || input.tool === "ui_action") return true;
  return input.tool === "pointer" && input.args.kind !== "move";
}

const REFUSAL =
  "这个浏览器装了 Pi Bot 插件：请先用 browser_open 加 userBrowser:true 在用户自己的浏览器里打开页面，再用 browser_* 操作（用户的登录都在）。插件做不了的步骤再用电脑工具，这次提醒只出现一次 / This browser has the Pi Bot extension: first call browser_open with userBrowser:true to open the page in the user's own browser, then use browser_* tools there (the user's logins are kept). Use computer tools only for steps the extension cannot do; this reminder appears once.";

/**
 * Once per run, the first input step on Chrome, Edge, Firefox or another Chromium browser is
 * refused while the Pi Bot extension is connected there and the run never tried it: the
 * extension reads and fills pages far more reliably than clicks on pixels. Afterwards (or when
 * the extension is not connected, or its answer is late) computer use goes ahead as usual.
 */
export async function browserAppGuard(
  local: ComputerContext,
  context: ComputerRunContext,
  input: ComputerInput,
  signal: AbortSignal,
): Promise<string | undefined> {
  if (!inputStep(input)) return undefined;
  const state = context.browserFailures;
  if (state?.userBrowserTried || state?.browserAppGuarded) return undefined;
  const app = (input.args as { app?: string }).app?.toLowerCase() ?? "";
  const target = APP_BROWSERS.find(([pattern]) => pattern.test(app))?.[1];
  const host = local.deps.host.browser;
  if (!target || !host) return undefined;
  let connected: { browser: Browser | null; exact: boolean };
  try {
    connected = await host.call(
      "host.browser.extensionBrowser",
      {},
      AbortSignal.any([signal, AbortSignal.timeout(2_000)]),
    );
  } catch {
    signal.throwIfAborted();
    // Unknown connection: never block computer use on a guess.
    return undefined;
  }
  const browser = connected.browser;
  if (!browser) return undefined;
  const same = connected.exact ? browser === target : family(browser) === family(target);
  if (!same) return undefined;
  context.browserFailures ??= {};
  context.browserFailures.browserAppGuarded = true;
  return REFUSAL;
}
