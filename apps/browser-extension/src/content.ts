const REF_ROLES = new Set([
  "button",
  "link",
  "textbox",
  "searchbox",
  "combobox",
  "listbox",
  "option",
  "checkbox",
  "radio",
  "switch",
  "slider",
  "spinbutton",
  "tab",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "treeitem",
  "textarea",
  "PopUpButton",
]);
const STATES = ["checked", "selected", "expanded", "disabled", "required", "invalid", "pressed"];
// A form field has no text of its own (textContent is ""), so without this every input was listed
// as "" and a Bot could not tell a code box from the search box. What a field contains is never
// used as its name: it can hold what the person typed.
function fieldName(element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement) {
  const labelledBy = (element.getAttribute("aria-labelledby") ?? "")
    .split(/\s+/)
    .map((id) => (id ? document.getElementById(id)?.innerText : undefined))
    .filter(Boolean)
    .join(" ");
  const labels = Array.from(element.labels ?? [])
    .map((label) => label.innerText)
    .join(" ");
  const placeholder = "placeholder" in element ? element.placeholder : "";
  return [labelledBy, labels, placeholder, element.title].find((text) => text?.trim()) ?? "";
}
function named(element: Element): string {
  const label = element.getAttribute("aria-label");
  const name =
    label ||
    (element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement
      ? fieldName(element)
      : element.textContent?.trim() || element.getAttribute("title")) ||
    "";
  return name.trim().replace(/\s+/g, " ");
}
/** The ARIA role a screen reader would announce: explicit, else the element's implicit one. */
function roleOf(element: Element): string | undefined {
  const explicit = element.getAttribute("role")?.split(" ")[0];
  if (explicit) return explicit;
  if (element instanceof HTMLAnchorElement)
    return element.hasAttribute("href") ? "link" : undefined;
  if (element instanceof HTMLButtonElement) return "button";
  if (element instanceof HTMLTextAreaElement) return "textbox";
  if (element instanceof HTMLSelectElement) return element.multiple ? "listbox" : "combobox";
  if (element instanceof HTMLInputElement) {
    if (element.type === "hidden") return undefined;
    const byType: Record<string, string> = {
      checkbox: "checkbox",
      radio: "radio",
      range: "slider",
      number: "spinbutton",
      search: "searchbox",
      button: "button",
      submit: "button",
      reset: "button",
      image: "button",
    };
    return byType[element.type] ?? "textbox";
  }
  return undefined;
}
/**
 * Controls a site draws itself (a div or span with a pointer cursor, a tab stop or an onclick),
 * such as a custom agreement checkbox or a "send code" link, have no role and would otherwise be
 * invisible. Same rules as the Bot browser's snapshot, minus listener detection, which content
 * scripts cannot do: only visible ones in the viewport, the control itself and not every child
 * that inherits its cursor, and a bounded walk so a large page stays cheap.
 */
function customClickables(listed: ReadonlySet<Element>): HTMLElement[] {
  const found: HTMLElement[] = [];
  const walk = document.createTreeWalker(document.body ?? document, NodeFilter.SHOW_ELEMENT);
  let seen = 0;
  for (
    let node = walk.nextNode();
    node && ++seen <= 5000 && found.length < 80;
    node = walk.nextNode()
  ) {
    const element = node as HTMLElement;
    if (
      !(element instanceof HTMLElement) ||
      listed.has(element) ||
      /^(SCRIPT|STYLE|INPUT|TEXTAREA|SELECT|OPTION|BUTTON|A|BODY|HTML)$/.test(element.tagName) ||
      element.isContentEditable ||
      element.closest("button,a[href]")
    )
      continue;
    const style = getComputedStyle(element);
    const pointer = style.cursor === "pointer";
    if (!pointer && element.tabIndex < 0 && !element.hasAttribute("onclick")) continue;
    const parent = element.parentElement;
    if (
      pointer &&
      element.tabIndex < 0 &&
      !element.hasAttribute("onclick") &&
      parent &&
      getComputedStyle(parent).cursor === "pointer"
    )
      continue;
    const box = element.getBoundingClientRect();
    if (
      !box.width ||
      !box.height ||
      style.visibility !== "visible" ||
      style.display === "none" ||
      style.pointerEvents === "none" ||
      box.bottom <= 0 ||
      box.right <= 0 ||
      box.top >= innerHeight ||
      box.left >= innerWidth
    )
      continue;
    found.push(element);
  }
  return found;
}
function snapshot() {
  let next = 1;
  const lines: string[] = [];
  const listed = new Set<Element>();
  // Refs from an earlier snapshot would let a stale element answer a new ref.
  for (const old of Array.from(document.querySelectorAll<HTMLElement>("[data-pibot-ref]")))
    delete old.dataset.pibotRef;
  for (const element of Array.from(
    document.querySelectorAll<Element>("button,a,input,textarea,select,[role]"),
  )) {
    const role = roleOf(element);
    if (!role || !REF_ROLES.has(role)) continue;
    const ref = `e${next++}`;
    (element as HTMLElement).dataset.pibotRef = ref;
    listed.add(element);
    const states = STATES.filter((state) => element.getAttribute(`aria-${state}`) === "true").join(
      " ",
    );
    lines.push(
      `${role} "${named(element).slice(0, 500)}"${states ? ` [${states}]` : ""} [ref=${ref}]`,
    );
  }
  for (const element of customClickables(listed)) {
    const ref = `e${next++}`;
    element.dataset.pibotRef = ref;
    const own = (
      element.getAttribute("aria-label") ??
      element.getAttribute("title") ??
      element.innerText ??
      ""
    ).trim();
    // An icon-only control (a drawn checkbox) is named by the text around it.
    const name = (own || (element.parentElement?.innerText ?? "").trim())
      .replace(/\s+/g, " ")
      .slice(0, 200);
    lines.push(`clickable "${name}" [ref=${ref}]`);
  }
  return {
    tree: lines.join("\n"),
    text: (document.body.innerText ?? "").slice(0, 200_000),
    refs: lines.length,
  };
}
function byRef(ref: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-pibot-ref="${CSS.escape(ref)}"]`);
  if (!element)
    throw Object.assign(new Error("Element was not found"), { code: "browser_ref_not_found" });
  return element;
}
function input(element: HTMLElement, text: string) {
  element.focus();
  const inserted = document.execCommand("insertText", false, text);
  if (!inserted) {
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
      const setter = Object.getOwnPropertyDescriptor(element.constructor.prototype, "value")?.set;
      setter?.call(element, text);
    } else element.textContent = text;
    element.dispatchEvent(
      new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }),
    );
  }
}
/** Password, one-time-code and card fields never receive Bot input, trusted or not. */
function secretField(element: Element | null) {
  return (
    element instanceof HTMLInputElement &&
    (element.type === "password" ||
      /(password|one-time-code|cc-number|cc-csc|cc-exp)/i.test(element.autocomplete || ""))
  );
}
function refuseSecret(element: Element | null) {
  if (secretField(element))
    throw Object.assign(new Error("Password, code and card fields are refused"), {
      code: "browser_secret_field",
    });
}
function submitFrom(element: HTMLElement) {
  const form = element.closest("form");
  if (form) form.requestSubmit();
  else
    for (const type of ["keydown", "keypress", "keyup"])
      element.dispatchEvent(
        new KeyboardEvent(type, { key: "Enter", code: "Enter", bubbles: true }),
      );
}
function click(element: HTMLElement) {
  const rect = element.getBoundingClientRect();
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"])
    element.dispatchEvent(
      new MouseEvent(type, {
        bubbles: true,
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height / 2,
        button: 0,
      }),
    );
  element.click();
}
async function action(method: string, params: Record<string, unknown>) {
  if (method === "snapshot") return snapshot();
  if (method === "back") {
    history.back();
    return {};
  }
  if (method === "click") {
    click(byRef(String(params.ref)));
    return snapshot();
  }
  if (method === "inspect") {
    const element = byRef(String(params.ref));
    const link = element.closest("a[href]") as HTMLAnchorElement | null;
    const href = link && !/^javascript:/i.test(link.getAttribute("href") ?? "") ? link.href : null;
    const control = element as HTMLButtonElement | HTMLInputElement;
    const form = "form" in control ? control.form : element.closest("form");
    const submitter =
      (element instanceof HTMLButtonElement && (element.type || "submit") === "submit") ||
      (element instanceof HTMLInputElement && ["submit", "image"].includes(element.type));
    // A text field submits its form on Enter; the host asks only when `type` sends Enter.
    const textEntry =
      element instanceof HTMLInputElement &&
      !["button", "checkbox", "radio"].includes(element.type);
    const submits = !!form && (submitter || (textEntry && params.action !== "click"));
    // A button's formAction property falls back to the page address; only its own attribute
    // overrides the form's action.
    const action =
      submitter && element.hasAttribute("formaction")
        ? (element as HTMLButtonElement).formAction
        : form
          ? form.action
          : "";
    return {
      href,
      submits,
      formAction: submits ? action || location.href : null,
      pageUrl: location.href,
    };
  }
  if (method === "type") {
    const element = byRef(String(params.ref));
    refuseSecret(element);
    input(element, String(params.text));
    if (params.submit === true) submitFrom(element);
    return snapshot();
  }
  // The steps below serve the background's trusted (debugger) input; none reads page content
  // beyond the one field the Bot just typed into.
  if (method === "readValue") {
    const element = byRef(String(params.ref));
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)
      return { value: element.value };
    return { value: element.isContentEditable ? element.innerText : null };
  }
  if (method === "focusEdit") {
    const element = byRef(String(params.ref));
    refuseSecret(element);
    element.focus();
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)
      element.select();
    else if (element.isContentEditable) {
      const range = document.createRange();
      range.selectNodeContents(element);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
    return {};
  }
  if (method === "focus") {
    const element = byRef(String(params.ref));
    if (params.typing === true) refuseSecret(element);
    element.focus();
    return {};
  }
  if (method === "activeSecret") return { secret: secretField(document.activeElement) };
  if (method === "submit") {
    submitFrom(byRef(String(params.ref)));
    return {};
  }
  if (method === "markFile") {
    const element = byRef(String(params.ref));
    if (!(element instanceof HTMLInputElement) || element.type !== "file")
      throw Object.assign(new Error("Not a file input"), { code: "browser_not_file_input" });
    element.setAttribute("data-pibot-upload", String(params.nonce));
    return {};
  }
  if (method === "unmarkFile") {
    for (const element of Array.from(
      document.querySelectorAll(`[data-pibot-upload="${CSS.escape(String(params.nonce))}"]`),
    ))
      element.removeAttribute("data-pibot-upload");
    return {};
  }
  if (method === "select") {
    const element = byRef(String(params.ref));
    if (!(element instanceof HTMLSelectElement))
      throw Object.assign(new Error("Not a select"), { code: "browser_ref_not_found" });
    element.value = String(params.value);
    element.dispatchEvent(new Event("change", { bubbles: true }));
    return snapshot();
  }
  if (method === "scroll") {
    window.scrollBy({
      top:
        params.direction === "down"
          ? Number(params.amount ?? 600)
          : params.direction === "up"
            ? -Number(params.amount ?? 600)
            : 0,
      left:
        params.direction === "right"
          ? Number(params.amount ?? 600)
          : params.direction === "left"
            ? -Number(params.amount ?? 600)
            : 0,
    });
    return snapshot();
  }
  if (method === "upload")
    throw Object.assign(new Error("File chooser requires host mediation"), {
      code: "browser_upload_unsupported",
    });
  if (method === "wait") {
    const deadline = Date.now() + Number(params.timeoutMs ?? 5000);
    while (Date.now() < deadline) {
      const current = snapshot();
      if (params.for === "text" && current.text.includes(String(params.value)))
        return { ...current, matched: true };
      if (
        params.for === "ref" &&
        document.querySelector(`[data-pibot-ref="${CSS.escape(String(params.value))}"]`)
      )
        return { ...current, matched: true };
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return { ...snapshot(), matched: false };
  }
  return snapshot();
}
chrome.runtime.onMessage.addListener(
  (raw: unknown, _sender: { id?: string }, sendResponse: (value: unknown) => void) => {
    const message =
      typeof raw === "object" && raw !== null
        ? (raw as { method?: string; [key: string]: unknown })
        : {};
    void action(message.method ?? "snapshot", message)
      .then(sendResponse)
      .catch((failure: unknown) => {
        const known = failure as { code?: unknown; message?: unknown };
        sendResponse({
          error: {
            code: typeof known.code === "string" ? known.code : "browser_internal",
            message: typeof known.message === "string" ? known.message : "Page operation failed",
          },
        });
      });
    return true;
  },
);
