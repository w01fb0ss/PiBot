import { keyComboEvents, keyComboTypes } from "@pibot/browser-contract";
import { debuggerAvailable, withDebugger } from "./debugger.ts";

type Page = { tab: string; url: string; title: string; loading: boolean; blocked: never[] };
export interface StepTools {
  callContent(
    tabId: number,
    method: string,
    params: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
  pageOf(tabId: number): Promise<Page>;
  settled(tabId: number, ms?: number): Promise<unknown>;
}

function error(code: string, message: string): never {
  throw Object.assign(new Error(message), { code });
}
const mac = () => /Mac/i.test(navigator.userAgent);
const same = (read: unknown, wanted: string) =>
  typeof read === "string" &&
  read.replace(/\s+/g, " ").trim() === wanted.replace(/\s+/g, " ").trim();

/**
 * `type`, then read the value back. Editors that ignore script input (rich text, some
 * frameworks) get the text again as trusted input through the debugger. Enter comes last, so the
 * check sees the field before a submit clears it.
 */
async function fill(tools: StepTools, tabId: number, params: Record<string, unknown>) {
  const ref = String(params.ref);
  const text = String(params.text);
  await tools.callContent(tabId, "type", { ref, text });
  let read = (await tools.callContent(tabId, "readValue", { ref })).value;
  let verified = read === null || read === undefined ? undefined : same(read, text);
  let trusted = false;
  if (verified === false && debuggerAvailable()) {
    // focusEdit refuses password, one-time-code and card fields, like `type` does.
    await tools.callContent(tabId, "focusEdit", { ref });
    await withDebugger(tabId, async (send) => {
      if (text) await send("Input.insertText", { text });
      else
        for (const type of ["rawKeyDown", "keyUp"])
          await send("Input.dispatchKeyEvent", {
            type,
            key: "Delete",
            code: "Delete",
            windowsVirtualKeyCode: 46,
          });
    });
    trusted = true;
    read = (await tools.callContent(tabId, "readValue", { ref })).value;
    verified = read === null || read === undefined ? undefined : same(read, text);
  }
  if (params.submit === true) await tools.callContent(tabId, "submit", { ref });
  return {
    ...(await tools.pageOf(tabId)),
    ...(verified === undefined ? {} : { verified }),
    ...(trusted ? { trusted: true } : {}),
  };
}

async function keys(tools: StepTools, tabId: number, params: Record<string, unknown>) {
  const combo = (params.keys as string[]).map(String);
  const typing = keyComboTypes(combo, mac());
  // Checked before attaching: secret fields never receive Bot keystrokes.
  if (params.ref) await tools.callContent(tabId, "focus", { ref: params.ref, typing });
  else if (typing && (await tools.callContent(tabId, "activeSecret", {})).secret === true)
    error("browser_secret_field", "Password, code and card fields are refused");
  await withDebugger(tabId, async (send) => {
    for (const event of keyComboEvents(combo, mac()))
      await send("Input.dispatchKeyEvent", { ...event });
  });
  await new Promise((resolve) => setTimeout(resolve, 200));
  await tools.settled(tabId);
  return tools.pageOf(tabId);
}

async function upload(tools: StepTools, tabId: number, params: Record<string, unknown>) {
  const paths = (params.paths as string[]).map(String);
  const nonce = crypto.randomUUID();
  // The page marks its own file input so the debugger can find exactly that node.
  await tools.callContent(tabId, "markFile", { ref: params.ref, nonce });
  try {
    await withDebugger(tabId, async (send) => {
      const { root } = (await send("DOM.getDocument", { depth: 0 })) as {
        root: { nodeId: number };
      };
      const { nodeId } = (await send("DOM.querySelector", {
        nodeId: root.nodeId,
        selector: `input[type="file"][data-pibot-upload="${nonce}"]`,
      })) as { nodeId: number };
      if (!nodeId) error("browser_ref_not_found", "The file input was not found");
      await send("DOM.setFileInputFiles", { nodeId, files: paths });
    });
  } finally {
    await tools.callContent(tabId, "unmarkFile", { nonce }).catch(() => {
      // The page navigated away and the mark went with it.
    });
  }
  return tools.pageOf(tabId);
}

async function waitRequest(tools: StepTools, tabId: number, params: Record<string, unknown>) {
  const fragment = String(params.value);
  const timeoutMs = Number(params.timeoutMs ?? 10_000);
  const seen = await withDebugger(
    tabId,
    async (send, on) => {
      let off: () => void = () => undefined;
      const result = new Promise<{ matched: boolean; status?: number }>((resolve) => {
        const timer = setTimeout(() => resolve({ matched: false }), timeoutMs);
        off = on("Network.responseReceived", (event) => {
          // Only the URL (to match) and the status code are read from the event.
          const response = event.response as { url?: unknown; status?: unknown } | undefined;
          if (typeof response?.url !== "string" || !response.url.includes(fragment)) return;
          clearTimeout(timer);
          const status = typeof response.status === "number" ? Math.trunc(response.status) : -1;
          resolve({ matched: true, ...(status >= 0 && status <= 999 ? { status } : {}) });
        });
      });
      await send("Network.enable", {});
      try {
        return await result;
      } finally {
        off();
        await send("Network.disable", {}).catch(() => undefined);
      }
    },
    timeoutMs,
  );
  return { page: await tools.pageOf(tabId), ...seen };
}

/** The 0.0.4.0 steps; Pi Bot sends them only to an extension whose hello names that version. */
export function trustedStep(
  tools: StepTools,
  name: string,
  tabId: number,
  params: Record<string, unknown>,
): Promise<unknown> | undefined {
  if (name === "fill") return fill(tools, tabId, params);
  if (name === "keys") return keys(tools, tabId, params);
  if (name === "upload") return upload(tools, tabId, params);
  if (name === "waitRequest") return waitRequest(tools, tabId, params);
  return undefined;
}
