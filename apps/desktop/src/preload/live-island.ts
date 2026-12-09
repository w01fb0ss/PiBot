import {
  AVATAR_COLORS,
  type AvatarEyes,
  type AvatarShape,
  avatarPaths,
  avatarShapes,
} from "@pibot/ui/avatar-paths";
import { ipcRenderer } from "electron";
import {
  type IslandState,
  IslandStateSchema,
  LIVE_ISLAND_ACTION,
  LIVE_ISLAND_READY,
  LIVE_ISLAND_STATE,
} from "../shared/live-island.ts";

// Live island page. The page itself has no script (CSP default-src 'none'); this sandboxed
// preload draws the pill with DOM APIs and textContent only, and sends clicks and the pill's
// size back to the process that owns the window. Nothing is exposed to the page's main world.

const SVG = "http://www.w3.org/2000/svg";
const EYES = new Set(["marks", "dot", "oval", "pixel", "sleepy"]);
const COLORS = new Set<string>(AVATAR_COLORS);
const WHEEL_STEP = 40;
const FLIP_GAP_MS = 320;
const TRACKPAD_STEP = 16;
const WHEEL_IDLE_MS = 180;
const DRAG_THRESHOLD = 4;
const mac = process.platform === "darwin";

let state: IslandState | undefined;
let currentKey: string | undefined;
let otherOffset = 0;
let otherFlipped = false;
/** Items already brought forward for an approval, so the user can still flip away from one. */
let announcedWaiting = new Set<string>();
let hovering = false;
let pointerDown = false;
let pendingRender = false;
let dragState: { pointerId: number; startX: number; startY: number; dragging: boolean } | undefined;
let dragRaf: number | undefined;
let suppressClick = false;
let suppressTimer: ReturnType<typeof setTimeout> | undefined;
let wheel = 0;
let lastFlip = -Infinity;
let lastWheel = -Infinity;
let wheelFlipped = false;
let flipped = false;
let ticker: ReturnType<typeof setInterval> | undefined;
let reported = "";

const send = (action: Record<string, unknown>) => ipcRenderer.send(LIVE_ISLAND_ACTION, action);

function face(avatar: IslandState["items"][number]["avatar"]) {
  const wrap = document.createElement("span");
  wrap.className = "face";
  if (avatar.image) {
    const image = document.createElement("img");
    image.src = avatar.image;
    image.alt = "";
    wrap.append(image);
    return wrap;
  }
  const shape = (Object.hasOwn(avatarShapes, avatar.shape) ? avatar.shape : "blob") as AvatarShape;
  const eyes = (EYES.has(avatar.eyes) ? avatar.eyes : "marks") as AvatarEyes;
  const color = COLORS.has(avatar.color) ? avatar.color : "violet";
  const paths = avatarPaths(shape, eyes, "working");
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "-8 -8 116 116");
  svg.setAttribute("aria-hidden", "true");
  const body = document.createElementNS(SVG, "path");
  body.setAttribute("d", paths.d);
  body.setAttribute("fill", `var(--avatar-${color})`);
  body.setAttribute("stroke", `var(--avatar-${color})`);
  body.setAttribute("stroke-width", "6");
  body.setAttribute("stroke-linejoin", "round");
  const eye = color === "gray" ? "var(--avatar-eye-gray)" : "var(--avatar-eye)";
  const fill = document.createElementNS(SVG, "path");
  fill.setAttribute("d", paths.fillD);
  fill.setAttribute("fill", eye);
  const stroke = document.createElementNS(SVG, "path");
  stroke.setAttribute("d", paths.strokeD);
  stroke.setAttribute("fill", "none");
  stroke.setAttribute("stroke", eye);
  stroke.setAttribute("stroke-width", String(paths.strokeW));
  stroke.setAttribute("stroke-linecap", "round");
  stroke.setAttribute("stroke-linejoin", "round");
  svg.append(body, fill, stroke);
  wrap.append(svg);
  return wrap;
}

function elapsed(startedAt: number, labels: IslandState["labels"]) {
  const seconds = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
  const [template, count] =
    seconds < 60
      ? [labels.seconds, seconds]
      : seconds < 3600
        ? [labels.minutes, Math.floor(seconds / 60)]
        : [labels.hours, Math.floor(seconds / 3600)];
  return template.replace("{count}", String(count));
}

function arrow(label: string, d: string, step: number) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "arrow";
  button.setAttribute("aria-label", label);
  button.title = label;
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("d", d);
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "2.4");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  svg.append(path);
  button.append(svg);
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    flip(step);
  });
  return button;
}

function currentIndex(items: IslandState["items"]) {
  const index = items.findIndex((item) => item.key === currentKey);
  return index < 0 ? 0 : index;
}

function flip(step: number) {
  if (!state || state.items.length < 2) return;
  if (state.guard) {
    flipOthers(step);
    return;
  }
  const count = state.items.length;
  const next = (currentIndex(state.items) + step + count) % count;
  currentKey = state.items[next]?.key;
  flipped = true;
  render();
}

function flipOthers(step: number) {
  if (!state || state.items.length < 2) return;
  const count = state.items.length;
  otherOffset = (((otherOffset + step) % count) + count) % count;
  otherFlipped = true;
  render();
}

function statusTooltip(row: HTMLElement, label: string, ...parts: HTMLElement[]) {
  let tooltip: HTMLElement | undefined;
  row.addEventListener("pointermove", () => {
    const host = document.getElementById("host");
    if (
      !host ||
      tooltip?.isConnected ||
      dragState?.dragging ||
      !parts.some((part) => part.scrollWidth > part.clientWidth)
    )
      return;
    // A DOM tooltip leaves with its row, even when the pointer stays still during a flip.
    tooltip = document.createElement("div");
    tooltip.className = "tooltip";
    tooltip.setAttribute("aria-hidden", "true");
    tooltip.textContent = label;
    host.append(tooltip);
    report(host);
  });
  row.addEventListener("pointerleave", () => {
    tooltip?.remove();
    tooltip = undefined;
    const host = document.getElementById("host");
    if (host) report(host);
  });
}

function fullRow(current: IslandState) {
  const items = current.items;
  const index = currentIndex(items);
  const item = items[index];
  if (!item) return [];
  currentKey = item.key;
  const pill = document.createElement("div");
  pill.className = "pill full";
  pill.setAttribute("role", "button");
  pill.setAttribute("aria-label", item.open);
  pill.addEventListener("click", () => {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    send({ kind: "open", key: item.key });
  });
  const details = document.createElement("span");
  details.className = flipped ? "details flip" : "details";
  const text = document.createElement("span");
  text.className = "text";
  const name = document.createElement("b");
  name.textContent = item.name;
  const sep = document.createElement("span");
  sep.className = "sep";
  sep.textContent = " · ";
  text.append(name, sep, document.createTextNode(item.text));
  details.append(text);
  const label = `${item.name} · ${item.text}`;
  if (item.runner) {
    const runner = document.createElement("span");
    runner.className = "runner";
    const divider = document.createElement("span");
    divider.className = "sep";
    divider.textContent = "· ";
    runner.append(divider, document.createTextNode(item.runner));
    details.append(runner);
    pill.setAttribute("aria-description", item.runner);
    statusTooltip(details, `${label} · ${item.runner}`, text, runner);
  } else {
    statusTooltip(details, label, text);
  }
  const time = document.createElement("span");
  time.className = "time";
  time.dataset.started = String(item.startedAt);
  time.textContent = elapsed(item.startedAt, current.labels);
  pill.append(face(item.avatar), details, time);
  if (items.length > 1) {
    const nav = document.createElement("span");
    nav.className = "nav";
    const arrows = document.createElement("span");
    arrows.className = "arrows";
    arrows.append(
      arrow(current.labels.previous, "M6 15l6-6 6 6", -1),
      arrow(current.labels.next, "M6 9l6 6 6-6", 1),
    );
    const position = document.createElement("span");
    position.className = "index";
    position.textContent = `${index + 1}/${items.length}`;
    nav.append(arrows, position);
    pill.append(nav);
  }
  if (items.length < 2) return [pill];
  // The next busy Bot peeks out under the pill, so it reads as a stack you can flip.
  const peek = document.createElement("div");
  peek.className = "peek";
  peek.setAttribute("aria-hidden", "true");
  return [pill, peek];
}

function guardButton(label: string, primary: boolean, action: Record<string, unknown>) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = primary ? "guard-btn primary" : "guard-btn";
  button.textContent = label;
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    send({ kind: "guard", action });
  });
  return button;
}

function guardRows(current: IslandState) {
  const guard = current.guard;
  if (!guard) return [];
  const nodes: HTMLElement[] = [];
  for (const row of guard.rows) {
    const pill = document.createElement("div");
    pill.className = `pill guard ${row.mode}`;
    const dot = document.createElement("span");
    dot.className = "guard-dot";
    const text = document.createElement("span");
    text.className = "guard-text";
    text.textContent = row.text;
    statusTooltip(text, row.text, text);
    pill.append(face(row.avatar), dot, text);
    if (row.showEscHint) {
      const hint = document.createElement("span");
      hint.className = "guard-hint";
      hint.textContent = guard.labels.escHint;
      pill.append(hint);
    }
    if (row.canPause)
      pill.append(guardButton(guard.labels.pause, false, { kind: "pause", botId: row.botId }));
    if (row.canResume)
      pill.append(guardButton(guard.labels.resume, false, { kind: "resume", botId: row.botId }));
    const stop = guardButton(guard.labels.stop, true, { kind: "stop", botId: row.botId });
    stop.title = guard.labels.hint;
    pill.append(stop);
    nodes.push(pill);
    if (row.confirm) {
      const ask = document.createElement("div");
      ask.className = "guard-confirm";
      const question = document.createElement("span");
      question.className = "guard-text";
      question.textContent = row.confirm.text;
      statusTooltip(question, row.confirm.text, question);
      ask.append(
        question,
        guardButton(guard.labels.skip, false, {
          kind: "foreground",
          requestId: row.confirm.requestId,
          allow: false,
        }),
        guardButton(row.confirm.allowLabel ?? guard.labels.allow, true, {
          kind: "foreground",
          requestId: row.confirm.requestId,
          allow: true,
        }),
      );
      nodes.push(ask);
    }
  }
  if (current.items.length > 0) {
    const count = current.items.length;
    otherOffset = ((otherOffset % count) + count) % count;
    const rotated = [...current.items.slice(otherOffset), ...current.items.slice(0, otherOffset)];
    const summary = rotated.map((item) => `${item.name} ${item.text}`).join(" · ");
    const lineText = current.labels.othersWorking
      .replace("{count}", String(count))
      .replace("{summary}", summary);
    const others = document.createElement("div");
    others.className = "guard-others";
    const text = document.createElement("span");
    text.className = otherFlipped ? "guard-others-text flip" : "guard-others-text";
    text.textContent = lineText;
    const leading = rotated[0];
    if (leading) {
      text.setAttribute("role", "button");
      text.setAttribute("aria-label", leading.open);
      text.addEventListener("click", (event) => {
        event.stopPropagation();
        send({ kind: "open", key: leading.key });
      });
    }
    statusTooltip(text, lineText, text);
    others.append(text);
    if (count > 1) {
      const cycle = document.createElement("button");
      cycle.type = "button";
      cycle.className = "guard-cycle";
      cycle.textContent = current.labels.cycle;
      cycle.setAttribute("aria-label", current.labels.next);
      cycle.addEventListener("click", (event) => {
        event.stopPropagation();
        flipOthers(1);
      });
      others.append(cycle);
    }
    nodes.push(others);
  }
  return nodes;
}

function avatarsRow(current: IslandState) {
  const pill = document.createElement("div");
  pill.className = "pill avatars";
  const item = current.items[currentIndex(current.items)];
  if (item) {
    pill.setAttribute("role", "button");
    pill.setAttribute("aria-label", item.open);
    pill.addEventListener("click", () => {
      if (suppressClick) {
        suppressClick = false;
        return;
      }
      send({ kind: "open", key: item.key });
    });
  }
  for (const item of current.items) pill.append(face(item.avatar));
  const dot = document.createElement("span");
  dot.className = "dot";
  const count = document.createElement("span");
  count.className = "count";
  count.textContent = current.labels.working.replace("{count}", String(current.items.length));
  pill.append(dot, count);
  return [pill];
}

function report(host: HTMLElement) {
  const box = host.getBoundingClientRect();
  const width = Math.ceil(box.width);
  const height = Math.ceil(box.height);
  const key = `${width}x${height}`;
  if (!width || !height || key === reported) return;
  reported = key;
  send({ kind: "size", width, height });
}

function resetDrag(host?: HTMLElement | null) {
  if (dragRaf !== undefined) {
    cancelAnimationFrame(dragRaf);
    dragRaf = undefined;
  }
  if (suppressTimer !== undefined) {
    clearTimeout(suppressTimer);
    suppressTimer = undefined;
  }
  if (dragState?.dragging && host) {
    try {
      host.releasePointerCapture(dragState.pointerId);
    } catch {
      // Capture may already have been released when the pointer left or the window hid.
    }
  }
  dragState = undefined;
  suppressClick = false;
  delete document.body.dataset.dragging;
}

function render() {
  const host = document.getElementById("host");
  if (!host || !state) return;
  document.documentElement.dataset.theme = state.theme;
  document.documentElement.style.setProperty("--island-opacity", String(state.opacity / 100));
  // The pill's own width decides the window's; main still clamps the window to the work area.
  document.documentElement.style.setProperty("--island-room", `${window.screen.availWidth}px`);
  if (pointerDown) {
    // Replacing `.pill` between pointerdown and pointerup causes Chromium to drop the click event.
    pendingRender = true;
    return;
  }
  pendingRender = false;
  // Computer-use is always top-priority and stays pinned above concurrent Bots.
  const waiting = state.items.some((item) => item.waiting);
  const rows = state.guard
    ? guardRows(state)
    : state.mode === "avatars" && !hovering && !waiting
      ? avatarsRow(state)
      : fullRow(state);
  host.replaceChildren(...rows);
  flipped = false;
  otherFlipped = false;
  report(host);
  if (state.guard) {
    if (ticker) {
      clearInterval(ticker);
      ticker = undefined;
    }
    return;
  }
  ticker ??= setInterval(() => {
    if (!state) return;
    for (const time of document.querySelectorAll<HTMLElement>(".time"))
      time.textContent = elapsed(Number(time.dataset.started), state.labels);
  }, 1000);
}

ipcRenderer.on(LIVE_ISLAND_STATE, (_event, raw: unknown) => {
  if (raw === null) {
    state = undefined;
    otherOffset = 0;
    otherFlipped = false;
    hovering = false;
    pointerDown = false;
    pendingRender = false;
    resetDrag(document.getElementById("host"));
    wheel = 0;
    clearInterval(ticker);
    ticker = undefined;
    document.getElementById("host")?.replaceChildren();
    return;
  }
  const parsed = IslandStateSchema.safeParse(raw);
  if (!parsed.success) return;
  if (state?.mode !== parsed.data.mode) hovering = false;
  state = parsed.data;
  // A new approval comes to the front once; flipping to another item afterwards is kept.
  const waiting = state.items.filter((item) => item.waiting).map((item) => item.key);
  const fresh = waiting.find((key) => !announcedWaiting.has(key));
  if (fresh) currentKey = fresh;
  announcedWaiting = new Set(waiting);
  render();
});

window.addEventListener("DOMContentLoaded", () => {
  const host = document.getElementById("host");
  const releasePointer = () => {
    const active = dragState;
    dragState = undefined;
    if (dragRaf !== undefined) {
      cancelAnimationFrame(dragRaf);
      dragRaf = undefined;
    }
    if (active?.dragging) {
      send({ kind: "drag", phase: "end" });
      if (host) {
        try {
          host.releasePointerCapture(active.pointerId);
        } catch {
          // Capture may already have been released by the browser.
        }
      }
      delete document.body.dataset.dragging;
      if (host) report(host);
      if (suppressTimer !== undefined) clearTimeout(suppressTimer);
      suppressTimer = setTimeout(() => {
        suppressClick = false;
        suppressTimer = undefined;
      }, 0);
    }
    if (!pointerDown) return;
    pointerDown = false;
    if (pendingRender) queueMicrotask(render);
  };
  host?.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    pointerDown = true;
    if (
      event.target instanceof Element &&
      event.target.closest(".pill") &&
      !event.target.closest(".nav, .arrow, .guard-btn, .guard-cycle, .guard-confirm")
    ) {
      dragState = {
        pointerId: event.pointerId,
        startX: event.screenX,
        startY: event.screenY,
        dragging: false,
      };
    }
  });
  window.addEventListener("pointermove", (event) => {
    if (!dragState || event.pointerId !== dragState.pointerId) return;
    if (!dragState.dragging) {
      if (
        Math.hypot(event.screenX - dragState.startX, event.screenY - dragState.startY) <
        DRAG_THRESHOLD
      )
        return;
      dragState.dragging = true;
      suppressClick = true;
      if (host) {
        try {
          host.setPointerCapture(dragState.pointerId);
        } catch {
          // Pointer may have ended before capture could attach.
        }
      }
      document.body.dataset.dragging = "true";
      for (const tip of document.querySelectorAll(".tooltip")) tip.remove();
      send({ kind: "drag", phase: "start" });
    }
    if (dragRaf === undefined) {
      dragRaf = requestAnimationFrame(() => {
        dragRaf = undefined;
        if (dragState?.dragging) send({ kind: "drag", phase: "move" });
      });
    }
  });
  window.addEventListener("pointerup", releasePointer);
  window.addEventListener("pointercancel", releasePointer);
  window.addEventListener("blur", releasePointer);
  // Resizing or showing a window under a stationary cursor can synthesize mouseenter.
  host?.addEventListener("pointermove", () => {
    if (hovering || dragState?.dragging || state?.guard || state?.mode !== "avatars") return;
    hovering = true;
    render();
  });
  host?.addEventListener("mouseleave", () => {
    if (dragState?.dragging) return;
    hovering = false;
    wheel = 0;
    lastWheel = -Infinity;
    if (!state?.guard && state?.mode === "avatars") render();
  });
  window.addEventListener("wheel", onWheel, { passive: true });
  ipcRenderer.send(LIVE_ISLAND_READY);
});
window.addEventListener("pagehide", () => {
  resetDrag(document.getElementById("host"));
  if (ticker) clearInterval(ticker);
  ticker = undefined;
});

function onWheel(event: WheelEvent) {
  if (event.ctrlKey || dragState?.dragging || !state || state.items.length < 2) return;
  const mode = event.deltaMode;
  const delta =
    mac && Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
  if (!delta) return;
  if (event.timeStamp - lastWheel >= WHEEL_IDLE_MS) {
    wheel = 0;
    wheelFlipped = false;
  }
  lastWheel = event.timeStamp;
  // On macOS the wheel stream continues through momentum after the fingers leave the trackpad.
  if (mac && wheelFlipped) return;
  if (wheel && Math.sign(wheel) !== Math.sign(delta)) wheel = 0;
  const unit =
    mode === WheelEvent.DOM_DELTA_LINE ? 16 : mode === WheelEvent.DOM_DELTA_PAGE ? WHEEL_STEP : 1;
  wheel += delta * unit;
  const now = performance.now();
  if (
    Math.abs(wheel) < (mac ? TRACKPAD_STEP : WHEEL_STEP) ||
    (!mac && now - lastFlip < FLIP_GAP_MS)
  )
    return;
  flip(wheel > 0 ? 1 : -1);
  wheel = 0;
  wheelFlipped = true;
  lastFlip = now;
}
