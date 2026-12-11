import type { BrowserExtensionStatusSchema } from "@pibot/browser-contract";
import {
  type BrowserBlocked,
  type BrowserRules,
  browserPrivateNetworkHost,
  EXTENSION_TRUSTED_INPUT_VERSION,
  extensionVersionAtLeast,
  RpcError,
  RpcErrorCodes,
} from "@pibot/browser-contract/full";
import type { Logger } from "@pibot/observability";
import type { z } from "zod";
import {
  type ExtensionConnection,
  extensionStep,
  keysMaySubmit,
  stepRefusal,
} from "./extension-steps.ts";
import { approvedPrivateOrigin } from "./network.ts";
import { uploadPaths } from "./page/upload-paths.ts";
import type { BrowserGuard } from "./types.ts";

export type UserBrowserId = "chrome" | "edge" | "brave" | "chromium" | "firefox";

/** What the desktop provides for the user's own browser. */
export interface UserBrowser {
  browserId?(): UserBrowserId | undefined;
  record?(input: {
    botId: string;
    runId?: string;
    browser: UserBrowserId | "unknown";
    action: string;
    domain: string;
  }): Promise<void>;
  /** Which browser and extension version said hello, when one is connected. */
  connection?(): ExtensionConnection | undefined;
  /**
   * The extension connected before with a version that predates its new permission and could
   * not be reached now: the browser most likely disabled it until the user allows it again.
   */
  needsApproval?(): boolean;
  /** The connected extension, if one said hello. */
  extension():
    | { call(method: string, params: unknown, signal?: AbortSignal): Promise<unknown> }
    | undefined;
  /** The system default browser is one the extension supports. */
  supported(): boolean;
  ensureConnected?(signal?: AbortSignal): Promise<boolean>;
  /** `createNavigationCheck` bound to this machine's address policy. */
  navigation(
    rules: BrowserRules,
    href: string,
    request: {
      submit: boolean;
      site(domain: string): boolean;
      allowSubmit(domain: string): boolean;
    },
  ): Promise<BrowserBlocked | undefined>;
  /**
   * The extension went away mid-run: one grey line in the topic, then the Bot browser. With a
   * reason, the extension cannot do this step (too old, or waiting for the user's approval) and
   * the model finishes it with computer use instead.
   */
  fallback(botId: string, runId?: string, reason?: "update_required" | "needs_approval"): void;
  /** The user pressed stop on the toolbar for this Bot (consumed once). */
  takeStop?(botId: string): boolean;
  status(): Promise<Omit<z.infer<typeof BrowserExtensionStatusSchema>, "preference">>;
  register(enabled: boolean, options?: { explicit?: boolean; takeOver?: boolean }): Promise<void>;
}

type Page = {
  tab: string;
  url: string;
  title: string;
  loading: boolean;
  blocked: BrowserBlocked[];
};
const ROUTED = new Set([
  "open",
  "snapshot",
  "click",
  "type",
  "select",
  "scroll",
  "back",
  "tabs",
  "close",
  "screenshot",
  "wait",
  "sleeping",
  "keys",
  "upload",
]);
const NAVIGATING = new Set(["open", "click", "type", "select", "back", "keys"]);
const unavailable = () =>
  new RpcError(RpcErrorCodes.unsupported, "browser_user_browser_unavailable");
const hostOf = (href: string) => {
  try {
    return new URL(href).hostname.toLowerCase();
  } catch {
    return "";
  }
};

/**
 * Routes a Bot's page action to the user's browser when the run's rules ask for it and the
 * extension is there. The user's browser cannot be intercepted like the Bot browser's session, so
 * the same verdicts are asked up front: the address before opening it, the link before following
 * it, the form before submitting it; a page that still lands somewhere not allowed is left again.
 * Returns `undefined` to let the Bot browser handle the call.
 */
export function createExtensionRoute(user: UserBrowser, guard: BrowserGuard, logger: Logger) {
  const privateLanes = new Map<string, string>();
  // Runs that chose the user's browser with `browser_open userBrowser:true`: their later page
  // actions go to the extension even when the settings prefer the Bot browser.
  const userLanes = new Map<string, string>();
  return async (
    method: string,
    params: Record<string, unknown>,
    rules: BrowserRules | undefined,
    signal?: AbortSignal,
  ): Promise<{ value: unknown } | undefined> => {
    const name = method.replace(/^host\.browser\./, "");
    if (!ROUTED.has(name) || !rules) return undefined;
    const chosen = name === "open" && params.userBrowser === true;
    if (!rules.userBrowser && !chosen && !userLanes.size) return undefined;
    // An explicit open chooses its backend. A private grant alone must not move an existing
    // public extension tab or replay its refs/forms in a different browser.
    const lane = JSON.stringify([params.groupId ?? null, params.botId]);
    const run = typeof params.runId === "string" ? params.runId : "";
    if (privateLanes.has(lane) && privateLanes.get(lane) !== run) privateLanes.delete(lane);
    if (userLanes.has(lane) && userLanes.get(lane) !== run) userLanes.delete(lane);
    const botId = String(params.botId);
    if (name === "open") {
      let privateOpen = false;
      try {
        const parsed = new URL(String(params.url));
        privateOpen =
          !!browserPrivateNetworkHost(parsed.hostname) || approvedPrivateOrigin(rules, parsed);
      } catch {
        /* The ordinary URL boundary reports malformed input. */
      }
      if (privateOpen) {
        if (privateLanes.size >= 256) privateLanes.delete(privateLanes.keys().next().value ?? "");
        privateLanes.set(lane, run);
        userLanes.delete(lane);
        return undefined;
      }
      privateLanes.delete(lane);
      if (chosen) {
        if (!user.extension()) {
          // Starting the browser only helps when its native host is registered (preference on).
          if (rules.userBrowser) await user.ensureConnected?.(signal);
          if (!user.extension()) {
            if (user.needsApproval?.()) {
              user.fallback(botId, run || undefined, "needs_approval");
              throw new RpcError(RpcErrorCodes.unsupported, "browser_extension_needs_approval");
            }
            // Never the Bot browser: it has none of the user's logins, so that would be wrong.
            throw unavailable();
          }
        }
        if (userLanes.size >= 256) userLanes.delete(userLanes.keys().next().value ?? "");
        userLanes.set(lane, run);
      } else userLanes.delete(lane);
    } else if (privateLanes.get(lane) === run) return undefined;
    const inLane = userLanes.get(lane) === run;
    if (!inLane && (!rules.userBrowser || !user.supported())) return undefined;
    if (!user.extension() && !inLane && !(await user.ensureConnected?.(signal))) {
      // No extension reached us: the Bot browser takes this action, and the run's topic shows the
      // install card once (the brain keeps one notice per conversation).
      user.fallback(botId, typeof params.runId === "string" ? params.runId : undefined);
      return undefined;
    }
    const extension = user.extension();
    if (!extension) {
      if (!inLane) return undefined;
      userLanes.delete(lane);
      throw unavailable();
    }
    const step = extensionStep(name, params, user.connection?.());
    if ("refuse" in step) {
      if (step.refuse === "update_required")
        user.fallback(botId, run || undefined, "update_required");
      throw stepRefusal(step.refuse);
    }
    if (user.takeStop?.(botId))
      throw new RpcError(RpcErrorCodes.invalidParams, "browser_user_stopped");
    // Taking over, temporary reads and logins stay in the Bot browser (their own windows).
    if ("screenshotId" in params)
      throw new RpcError(RpcErrorCodes.invalidParams, "browser_click_ref_required");
    const verdict = (href: string, submit: boolean) =>
      user.navigation(rules, href, {
        submit,
        site: (domain) => guard.site(botId, { domain, url: href }, rules),
        allowSubmit: (domain) => guard.submit(botId, { domain, url: href }, rules),
      });
    const call = (inner: string, input: unknown) => extension.call(inner, input, signal);
    const record = (action: string, url: unknown) =>
      user
        .record?.({
          botId,
          ...(typeof params.runId === "string" ? { runId: params.runId } : {}),
          browser: user.browserId?.() ?? "unknown",
          action,
          domain: typeof url === "string" ? hostOf(url) : "",
        })
        .catch((error) =>
          logger.warn(
            `browser.user_browser_record_failed botId=${botId} error=${error instanceof Error ? error.name : "unknown"}`,
          ),
        );
    const current = async (): Promise<Page> => {
      const { tabs } = (await call("tabs", { botId })) as {
        tabs: { tab: string; url: string; title: string; active: boolean }[];
      };
      const tab = tabs.find((item) => item.active) ?? tabs.at(-1);
      return {
        tab: tab?.tab ?? "t1",
        url: tab?.url ?? "",
        title: tab?.title ?? "",
        loading: false,
        blocked: [],
      };
    };
    const refused = async (entry: BrowserBlocked) => {
      // The first refusal can ask for the target's run grant. After approval, require a new
      // explicit open; a click/ref or form from the extension cannot be replayed safely here.
      if (entry.kind === "private" && approvedPrivateOrigin(rules, new URL(entry.url)))
        throw new RpcError(RpcErrorCodes.unsupported, "browser_private_open_required");
      logger.info(
        JSON.stringify({ module: "browser-extension", event: "blocked", kind: entry.kind, botId }),
      );
      const page = await current();
      return {
        value:
          name === "wait"
            ? { page: { ...page, blocked: [entry] }, matched: false }
            : { ...page, blocked: [entry] },
      };
    };
    try {
      if (name === "sleeping") {
        const page = await current();
        return { value: { url: page.url || null } };
      }
      if (name === "open") {
        const entry = await verdict(String(params.url), false);
        if (entry) return refused(entry);
      }
      if (name === "keys" && keysMaySubmit(params) && !params.ref)
        throw new RpcError(RpcErrorCodes.invalidParams, "browser_keys_ref_required");
      if (
        (name === "click" ||
          (name === "type" && params.submit === true) ||
          (name === "keys" && keysMaySubmit(params))) &&
        params.ref
      ) {
        const target = (await call("inspect", {
          botId,
          ref: params.ref,
          ...(params.tab ? { tab: params.tab } : {}),
          // Without it an older extension counts a click into a search box as a form submit.
          ...(name === "click" &&
          extensionVersionAtLeast(user.connection?.()?.version, EXTENSION_TRUSTED_INPUT_VERSION)
            ? { action: "click" }
            : {}),
        })) as {
          href: string | null;
          submits: boolean;
          formAction: string | null;
          pageUrl: string;
        };
        if (name === "click" && target.href) {
          const entry = await verdict(target.href, false);
          if (entry) return refused(entry);
        }
        if (target.submits && target.formAction) {
          const entry = await verdict(target.formAction, true);
          if (entry) return refused(entry);
        }
      }
      let input = step.input;
      if (name === "upload") {
        // The same boundary as the Bot browser's upload: resolved files inside the read roots.
        const files = await uploadPaths(params.paths as string[], rules);
        if (!guard.upload(botId, { paths: files }, rules))
          throw new RpcError(RpcErrorCodes.invalidParams, "browser_upload_denied");
        input = { ...input, paths: files };
      }
      const before = NAVIGATING.has(name) || step.debuggerStep ? (await current()).url : "";
      // Every debugger attach is recorded with what it was for, beside the other actions, before
      // it happens: a step the user stops in the browser was still attached.
      if (step.debuggerStep) await record(step.debuggerStep, before);
      let value = await call(step.method, input);
      if (step.method === "fill") {
        // `trusted`: the extension typed through the debugger; recorded, not returned.
        const { trusted, ...page } = value as { trusted?: boolean };
        if (trusted) await record("type_trusted", before);
        value = page;
      }
      if (!step.debuggerStep && NAVIGATING.has(name))
        await record(name, (value as { url?: unknown }).url);
      if (!NAVIGATING.has(name)) return { value };
      // A script redirect or a click the inspection could not foresee: leave a page that our
      // rules would not have let the Bot browser open, and say so like the Bot browser does.
      const page = value as Page;
      if (page?.url && hostOf(page.url) !== hostOf(before)) {
        const entry = await verdict(page.url, false);
        if (entry) {
          await call("back", { botId }).catch(() => undefined);
          return refused(entry);
        }
      }
      return { value };
    } catch (error) {
      if (error instanceof RpcError && error.message === "browser_extension_disconnected") {
        if (inLane) {
          userLanes.delete(lane);
          throw unavailable();
        }
        user.fallback(botId, typeof params.runId === "string" ? params.runId : undefined);
        return undefined;
      }
      throw error;
    }
  };
}
