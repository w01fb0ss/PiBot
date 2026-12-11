/**
 * `chrome.debugger` for the few steps a content script cannot do as trusted input: typing into
 * editors that ignore script input, shortcut keys, file uploads and waiting for a response.
 *
 * - Attached only to a Bot's own tab (the caller passes a tab from the Bot's group), only for
 *   one step, and detached when the step ends or after 15 s without activity.
 * - Only the commands below. Never Runtime.evaluate, never cookies, headers or bodies: a
 *   response is reported as its URL match and status code only.
 * - The user can end it from Chrome's "is debugging this browser" bar; that stops the step.
 * - Focus is emulated while attached: the Bot's window stays unfocused so the user keeps theirs,
 *   and an unfocused page drops key events. Detaching ends the emulation.
 */
const ALLOWED = new Set([
  "Input.dispatchKeyEvent",
  "Input.insertText",
  "DOM.getDocument",
  "DOM.querySelector",
  "DOM.setFileInputFiles",
  "Network.enable",
  "Network.disable",
  "Emulation.setFocusEmulationEnabled",
]);
const IDLE_MS = 15_000;

type Listener = (params: Record<string, unknown>) => void;
interface Session {
  listeners: Map<string, Set<Listener>>;
  cancel(reason: string): void;
}
const sessions = new Map<number, Session>();

function error(code: string, message: string): never {
  throw Object.assign(new Error(message), { code });
}

let wired = false;
function wire() {
  const api = chrome.debugger;
  if (wired || !api) return;
  wired = true;
  api.onEvent.addListener((source, method, params) => {
    const session = source.tabId === undefined ? undefined : sessions.get(source.tabId);
    for (const listener of session?.listeners.get(method) ?? []) listener(params ?? {});
  });
  api.onDetach.addListener((source, reason) => {
    const session = source.tabId === undefined ? undefined : sessions.get(source.tabId);
    session?.cancel(reason);
  });
}

export type DebuggerSend = (method: string, params?: Record<string, unknown>) => Promise<unknown>;
export type DebuggerOn = (method: string, listener: Listener) => () => void;

/** Whether this browser can do debugger steps at all (Firefox cannot). */
export function debuggerAvailable() {
  return chrome.debugger !== undefined;
}

/**
 * Runs one step with the debugger attached to `tabId`, then detaches. `budgetMs` extends the
 * idle limit for a step that waits on purpose (a request wait).
 */
export async function withDebugger<T>(
  tabId: number,
  step: (send: DebuggerSend, on: DebuggerOn) => Promise<T>,
  budgetMs = 0,
): Promise<T> {
  const api = chrome.debugger;
  if (!api)
    error("browser_user_browser_step_unsupported", "This browser has no debugger for this step");
  if (sessions.has(tabId)) error("browser_resource_busy", "Another step is using this tab");
  wire();
  const target = { tabId };
  try {
    await api.attach(target, "1.3");
  } catch {
    // Browser pages, the web store and tabs another debugger holds cannot be attached.
    error("browser_page_unavailable", "This page does not allow trusted input");
  }
  await api
    .sendCommand(target, "Emulation.setFocusEmulationEnabled", { enabled: true })
    .catch(() => {
      // Without it keys only reach a focused window; the other steps do not need it.
    });
  let stop: (reason: Error) => void = () => undefined;
  const stopped = new Promise<never>((_, reject) => {
    stop = reject;
  });
  // Nobody awaits `stopped` until the race below; keep an early rejection from being unhandled.
  stopped.catch(() => undefined);
  let idle: ReturnType<typeof setTimeout> | undefined;
  const touch = () => {
    clearTimeout(idle);
    idle = setTimeout(
      () => stop(Object.assign(new Error("The step went quiet"), { code: "browser_timeout" })),
      IDLE_MS + budgetMs,
    );
  };
  const session: Session = {
    listeners: new Map(),
    cancel: (reason) =>
      stop(
        reason === "canceled_by_user"
          ? Object.assign(new Error("Stopped in the browser"), { code: "browser_user_stopped" })
          : Object.assign(new Error("The tab went away"), { code: "browser_tab_closed" }),
      ),
  };
  sessions.set(tabId, session);
  const send: DebuggerSend = (method, params) => {
    if (!ALLOWED.has(method)) error("browser_invalid_method", "Debugger command not allowed");
    touch();
    return api.sendCommand(target, method, params);
  };
  const on: DebuggerOn = (method, listener) => {
    const set = session.listeners.get(method) ?? new Set();
    set.add(listener);
    session.listeners.set(method, set);
    return () => set.delete(listener);
  };
  touch();
  try {
    return await Promise.race([step(send, on), stopped]);
  } finally {
    clearTimeout(idle);
    sessions.delete(tabId);
    await api.detach(target).catch(() => {
      // Already detached: the user cancelled it, or the tab closed.
    });
  }
}
