import {
  EXTENSION_TRUSTED_INPUT_VERSION,
  extensionVersionAtLeast,
  RpcError,
  RpcErrorCodes,
} from "@pibot/browser-contract/full";

export type ExtensionConnection = {
  browser: "chrome" | "edge" | "brave" | "chromium" | "firefox" | "ego";
  exact: boolean;
  version: string;
};
/** Steps the extension does through `chrome.debugger` (0.0.4.0 and later, never in Firefox). */
export type DebuggerStep = "keys" | "upload" | "wait_request";

const SUBMIT_KEYS = new Set(["enter", "return", "space"]);

/** Keys that can follow a link or submit a form, so they are approved like a click first. */
export function keysMaySubmit(params: Record<string, unknown>) {
  return Array.isArray(params.keys) && params.keys.some((key) => SUBMIT_KEYS.has(String(key)));
}

/**
 * The extension method for a host step, or why the connected extension cannot do it. Older
 * extensions drop methods they do not know (the call would only time out) and reject parameters
 * they do not know, so new behaviour goes out only as new methods to a version that has them.
 */
export function extensionStep(
  name: string,
  params: Record<string, unknown>,
  connection: ExtensionConnection | undefined,
):
  | { method: string; input: Record<string, unknown>; debuggerStep?: DebuggerStep }
  | { refuse: "update_required" | "unsupported"; step: DebuggerStep } {
  const modern = extensionVersionAtLeast(connection?.version, EXTENSION_TRUSTED_INPUT_VERSION);
  const debuggerStep: DebuggerStep | undefined =
    name === "keys"
      ? "keys"
      : name === "upload"
        ? "upload"
        : name === "wait" && params.for === "request"
          ? "wait_request"
          : undefined;
  if (debuggerStep && !modern) return { refuse: "update_required", step: debuggerStep };
  // Firefox has no chrome.debugger: its extension keeps the content-script abilities.
  if (debuggerStep && connection?.browser === "firefox")
    return { refuse: "unsupported", step: debuggerStep };
  if (name === "open") {
    const { userBrowser: _chosen, ...input } = params;
    return { method: "open", input };
  }
  if (name === "type" && modern) return { method: "fill", input: params };
  if (debuggerStep === "wait_request") {
    const { for: _for, value, ...rest } = params;
    if (typeof value !== "string")
      throw new RpcError(RpcErrorCodes.invalidParams, "browser_wait_value_required");
    return { method: "waitRequest", input: { ...rest, value }, debuggerStep };
  }
  return { method: name, input: params, ...(debuggerStep ? { debuggerStep } : {}) };
}

/** The refusal the model reads: update the extension, or this browser cannot do the step. */
export function stepRefusal(reason: "update_required" | "unsupported") {
  return new RpcError(
    RpcErrorCodes.unsupported,
    reason === "update_required"
      ? "browser_extension_update_required"
      : "browser_user_browser_step_unsupported",
  );
}
