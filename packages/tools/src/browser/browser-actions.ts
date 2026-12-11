import type { ComputerStepAction } from "@pibot/protocol-base";
import type { BrowserElement, BrowserToolInput } from "../runtime/tool-runtime.ts";

export function describe(
  input: BrowserToolInput,
): { target: string; action: ComputerStepAction } | undefined {
  switch (input.tool) {
    case "browser_open": {
      const subject = safeHost(input.args.url);
      return { target: `open ${subject}`, action: { kind: "open", subject } };
    }
    case "browser_click": {
      const subject =
        "ref" in input.args
          ? input.args.ref
          : "target" in input.args
            ? targetLabel(input.args)
            : "screenshot point";
      return { target: `click ${subject}`, action: { kind: "click", subject } };
    }
    case "browser_type":
      return {
        target: `type ${input.args.text.length} chars → ${targetLabel(input.args)}${input.args.submit ? " + Enter" : ""}`,
        action: {
          kind: "type",
          subject: targetLabel(input.args),
          chars: input.args.text.length,
          ...(input.args.submit ? { submit: true } : {}),
        },
      };
    case "browser_select":
      return {
        target: `select ${targetLabel(input.args)}`,
        action: { kind: "select", subject: targetLabel(input.args) },
      };
    case "browser_scroll":
      return {
        target: `scroll ${input.args.direction}`,
        action: { kind: "scroll", direction: input.args.direction },
      };
    case "browser_back":
      return { target: "back", action: { kind: "back" } };
    case "browser_close":
      return {
        target: `close ${input.args.tab}`,
        action: { kind: "close_tab", subject: input.args.tab },
      };
    case "browser_screenshot":
      return { target: "screenshot", action: { kind: "screenshot" } };
    default:
      return undefined;
  }
}

export const PICTURED_ACTIONS: ReadonlySet<BrowserToolInput["tool"]> = new Set([
  "browser_open",
  "browser_click",
  "browser_type",
  "browser_select",
  "browser_scroll",
  "browser_back",
]);

/** A ref, or the role and name the model gave; page text, so kept short and on one line. */
function targetLabel(args: BrowserElement): string {
  if (args.ref) return args.ref;
  const target = args.target;
  const label = [target?.role, target?.name ?? target?.text].filter(Boolean).join(" ");
  // Step subjects must be plain text (no control characters).
  return [...label]
    .map((char) => (char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 ? " " : char))
    .join("")
    .slice(0, 80);
}

export function safeHost(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return "page";
  }
}
