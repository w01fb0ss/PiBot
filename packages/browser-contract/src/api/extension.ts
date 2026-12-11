import type { Params, Result } from "@pibot/protocol-base";
import { BrowserHostMethods, IdSchema } from "@pibot/protocol-base";
import { z } from "zod";

const extensionMethodNames = [
  "open",
  "snapshot",
  "click",
  "type",
  "select",
  "upload",
  "scroll",
  "back",
  "tabs",
  "close",
  "screenshot",
  "wait",
  "keys",
] as const;
/**
 * Methods added in extension 0.0.4.0 that use `chrome.debugger`. They are new names rather than
 * new parameters of existing methods: an older extension parses each method's parameters
 * strictly and silently drops a method it does not know, so Pi Bot sends these (and `keys`,
 * `upload`) only after the extension's hello reported a version that has them.
 */
const trustedMethodNames = ["fill", "waitRequest"] as const;
const extensionRequestNames = [
  ...extensionMethodNames,
  ...trustedMethodNames,
  "inspect",
  "stop",
] as const;
export type ExtensionMethodName =
  | (typeof extensionMethodNames)[number]
  | (typeof trustedMethodNames)[number]
  | "inspect";
/** The first extension version with trusted input, keys, uploads and request waits. */
export const EXTENSION_TRUSTED_INPUT_VERSION = "0.0.4.0";
/** Dotted numeric versions ("0.0.3.6" < "0.0.4.0"); anything unparsable counts as oldest. */
export function extensionVersionAtLeast(version: string | undefined, minimum: string): boolean {
  if (!version || !/^\d+(?:\.\d+){0,3}$/.test(version)) return false;
  const have = version.split(".").map(Number);
  const want = minimum.split(".").map(Number);
  for (let index = 0; index < Math.max(have.length, want.length); index++) {
    const a = have[index] ?? 0;
    const b = want[index] ?? 0;
    if (a !== b) return a > b;
  }
  return true;
}
const hostMethod = (name: (typeof extensionMethodNames)[number]) =>
  BrowserHostMethods[`host.browser.${name}` as keyof typeof BrowserHostMethods];
type HostShaped = {
  [K in Exclude<
    ExtensionMethodName,
    "open" | "wait" | (typeof trustedMethodNames)[number]
  >]: (typeof BrowserHostMethods)[`host.browser.${K}`];
};
const typeMethod = BrowserHostMethods["host.browser.type"];
const waitMethod = BrowserHostMethods["host.browser.wait"];
const pageResult = BrowserHostMethods["host.browser.click"].result;
const extensionMethods = {
  ...(Object.fromEntries(
    extensionMethodNames.map((name) => [name, hostMethod(name)]),
  ) as unknown as HostShaped),
  // The extension also names the Bot's tab group, so open carries the Bot's display name.
  open: {
    params: z.strictObject({
      botId: IdSchema,
      groupId: IdSchema.optional(),
      // Every host.browser call carries the run; without it here every open was refused.
      runId: IdSchema.optional(),
      url: z.string().min(1).max(8192),
      newTab: z.boolean().optional(),
      botName: z.string().min(1).max(200).optional(),
    }),
    result: hostMethod("open").result,
  },
  // Unchanged since 0.0.3: request waits are their own method (waitRequest).
  wait: {
    params: waitMethod.params.extend({ for: z.enum(["load", "text", "ref"]) }),
    result: z.strictObject({ page: pageResult, matched: z.boolean() }),
  },
  /**
   * `type`, then the value read back; when it differs (rich editors ignore script input) the text
   * goes in again as trusted input through the debugger. `trusted` says the debugger was used.
   */
  fill: {
    params: typeMethod.params,
    // `verified` is absent when the field could not be read back (it navigated away, say).
    result: pageResult.extend({
      verified: z.boolean().optional(),
      trusted: z.boolean().optional(),
    }),
  },
  /** Waits for a response whose URL contains `value`; only the match and its status come back. */
  waitRequest: {
    params: z.strictObject({
      botId: IdSchema,
      groupId: IdSchema.optional(),
      runId: IdSchema.optional(),
      tab: z.string().optional(),
      value: z.string().min(1).max(1000),
      timeoutMs: z.number().int().min(100).max(25_000).optional(),
    }),
    result: z.strictObject({
      page: pageResult,
      matched: z.boolean(),
      status: z.number().int().min(0).max(999).optional(),
    }),
  },
  /**
   * What a click on (or Enter in) `ref` would do, so the host applies the site and submit
   * approvals before acting in the user's own browser: the link it follows, the form it submits.
   */
  inspect: {
    params: z.strictObject({
      botId: IdSchema,
      ref: z.string().regex(/^e[1-9][0-9]{0,6}$/),
      tab: z.string().optional(),
      /**
       * 0.0.4.0 and later: a click on a text field does not submit its form (only Enter does).
       * Never sent to older extensions, which reject unknown parameters.
       */
      action: z.enum(["click", "enter"]).optional(),
    }),
    result: z.strictObject({
      href: z.string().max(8192).nullable(),
      submits: z.boolean(),
      formAction: z.string().max(8192).nullable(),
      pageUrl: z.string().max(8192),
    }),
  },
};
export const ExtensionRequestSchema = z.strictObject({
  id: z.string().min(1).max(128),
  method: z.enum(extensionRequestNames),
  params: z.unknown(),
});
export const ExtensionResponseSchema = z
  .strictObject({
    id: z.string().min(1).max(128),
    result: z.unknown().optional(),
    error: z.strictObject({ code: z.string().max(64), message: z.string().max(1000) }).optional(),
  })
  .refine(
    (value) => (value.result === undefined) !== (value.error === undefined),
    "result or error is required",
  );
export const ExtensionEventSchema = z.strictObject({
  event: z.enum(["hello", "stop"]),
  payload: z.unknown(),
});
export const ExtensionHelloSchema = z.strictObject({
  version: z.string().min(1).max(32),
  browser: z.enum(["chrome", "edge", "firefox", "chromium"]),
});
export const ExtensionStopSchema = z.strictObject({
  botId: z.string().min(1),
  tab: z.string().optional(),
});
export const ExtensionMethods = extensionMethods;
export type ExtensionMethodParams = {
  [K in ExtensionMethodName]: Params<typeof ExtensionMethods, K>;
};
export type ExtensionMethodResults = {
  [K in ExtensionMethodName]: Result<typeof ExtensionMethods, K>;
};
export function parseExtensionParams<K extends ExtensionMethodName>(
  method: K,
  params: unknown,
): ExtensionMethodParams[K] {
  return ExtensionMethods[method].params.parse(params) as ExtensionMethodParams[K];
}
