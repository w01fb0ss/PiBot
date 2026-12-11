/**
 * `browser_keys` names → Chrome DevTools `Input.dispatchKeyEvent` events. Shared by the Bot
 * browser (Electron's debugger) and the extension (`chrome.debugger`), so both press the same
 * keys the same way.
 */
export interface KeyEvent {
  type: "rawKeyDown" | "keyDown" | "keyUp" | "char";
  key: string;
  code: string;
  windowsVirtualKeyCode: number;
  modifiers: number;
  text?: string;
  /** macOS editing commands: Chrome does not run Cmd+A/C/V/X/Z for synthetic key events. */
  commands?: string[];
}

const ALT = 1;
const CTRL = 2;
const META = 4;
const SHIFT = 8;

const NAMED: Readonly<Record<string, { key: string; code: string; vk: number; text?: string }>> = {
  enter: { key: "Enter", code: "Enter", vk: 13, text: "\r" },
  return: { key: "Enter", code: "Enter", vk: 13, text: "\r" },
  tab: { key: "Tab", code: "Tab", vk: 9 },
  escape: { key: "Escape", code: "Escape", vk: 27 },
  esc: { key: "Escape", code: "Escape", vk: 27 },
  backspace: { key: "Backspace", code: "Backspace", vk: 8 },
  delete: { key: "Delete", code: "Delete", vk: 46 },
  space: { key: " ", code: "Space", vk: 32, text: " " },
  home: { key: "Home", code: "Home", vk: 36 },
  end: { key: "End", code: "End", vk: 35 },
  pageup: { key: "PageUp", code: "PageUp", vk: 33 },
  pagedown: { key: "PageDown", code: "PageDown", vk: 34 },
  arrowup: { key: "ArrowUp", code: "ArrowUp", vk: 38 },
  up: { key: "ArrowUp", code: "ArrowUp", vk: 38 },
  arrowdown: { key: "ArrowDown", code: "ArrowDown", vk: 40 },
  down: { key: "ArrowDown", code: "ArrowDown", vk: 40 },
  arrowleft: { key: "ArrowLeft", code: "ArrowLeft", vk: 37 },
  left: { key: "ArrowLeft", code: "ArrowLeft", vk: 37 },
  arrowright: { key: "ArrowRight", code: "ArrowRight", vk: 39 },
  right: { key: "ArrowRight", code: "ArrowRight", vk: 39 },
};
const MAC_COMMANDS: Readonly<Record<string, string>> = {
  a: "selectAll",
  c: "copy",
  x: "cut",
  v: "paste",
  z: "undo",
};

function modifierOf(name: string, mac: boolean): number {
  switch (name) {
    case "cmd":
    case "command":
      // The model writes Mac shortcuts; elsewhere the same shortcut uses Ctrl.
      return mac ? META : CTRL;
    case "meta":
      return META;
    case "ctrl":
    case "control":
      return CTRL;
    case "alt":
    case "option":
      return ALT;
    case "shift":
      return SHIFT;
    default:
      return 0;
  }
}

function keyOf(name: string, shift: boolean) {
  const named = NAMED[name];
  if (named) return named;
  const fn = /^f([1-9]|1[0-2])$/.exec(name);
  if (fn) {
    const number = Number(fn[1]);
    return { key: `F${number}`, code: `F${number}`, vk: 111 + number };
  }
  const char = shift ? name.toUpperCase() : name;
  const upper = name.toUpperCase();
  if (/^[A-Z]$/.test(upper))
    return { key: char, code: `Key${upper}`, vk: upper.charCodeAt(0), text: char };
  if (/^[0-9]$/.test(name))
    return { key: name, code: `Digit${name}`, vk: name.charCodeAt(0), text: name };
  return { key: name, code: "", vk: 0, text: name };
}

/**
 * The events for one combination, e.g. ["cmd", "a"] or ["enter"]: modifiers go down first, the
 * main key is pressed and released, then the modifiers come up in reverse. Printable keys only
 * insert text without Ctrl/Cmd/Alt, as on a real keyboard.
 */
export function keyComboEvents(keys: readonly string[], mac: boolean): KeyEvent[] {
  const modifierNames = keys.filter((key) => modifierOf(key, mac) !== 0);
  const main = keys.filter((key) => modifierOf(key, mac) === 0);
  let modifiers = 0;
  const events: KeyEvent[] = [];
  for (const name of modifierNames) {
    const bit = modifierOf(name, mac);
    modifiers |= bit;
    const key = bit === META ? "Meta" : bit === CTRL ? "Control" : bit === ALT ? "Alt" : "Shift";
    const vk = bit === META ? 91 : bit === CTRL ? 17 : bit === ALT ? 18 : 16;
    events.push({
      type: "rawKeyDown",
      key,
      code: `${key}Left`,
      windowsVirtualKeyCode: vk,
      modifiers,
    });
  }
  const shortcut = (modifiers & (CTRL | META | ALT)) !== 0;
  for (const name of main) {
    const { key, code, vk, text } = keyOf(name, (modifiers & SHIFT) !== 0);
    const command = mac && modifiers === META ? MAC_COMMANDS[name.toLowerCase()] : undefined;
    const typed = text !== undefined && !shortcut;
    events.push({
      type: typed ? "keyDown" : "rawKeyDown",
      key,
      code,
      windowsVirtualKeyCode: vk,
      modifiers,
      ...(typed ? { text } : {}),
      ...(command ? { commands: [command] } : {}),
    });
    events.push({ type: "keyUp", key, code, windowsVirtualKeyCode: vk, modifiers });
  }
  for (const name of [...modifierNames].reverse()) {
    const bit = modifierOf(name, mac);
    modifiers &= ~bit;
    const key = bit === META ? "Meta" : bit === CTRL ? "Control" : bit === ALT ? "Alt" : "Shift";
    const vk = bit === META ? 91 : bit === CTRL ? 17 : bit === ALT ? 18 : 16;
    events.push({ type: "keyUp", key, code: `${key}Left`, windowsVirtualKeyCode: vk, modifiers });
  }
  return events;
}

/** Whether the combination could insert characters (refused in password and code fields). */
export function keyComboTypes(keys: readonly string[], mac: boolean): boolean {
  return keyComboEvents(keys, mac).some((event) => event.text !== undefined && event.text !== "\r");
}
