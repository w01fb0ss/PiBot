import type { HostCall } from "@pibot/brain/kit";
import {
  type BrowserHostMethods,
  type BrowserTarget,
  RpcError,
  RpcErrorCodes,
} from "@pibot/browser-contract/full";

type Candidate = { role: string; name: string; ref: string; line: string };

// Both snapshot formats: the Bot browser's `  - button "Save" [ref=e5]` (JSON-quoted names) and
// the extension's `button "Save" [ref=e5]`.
const LINE = /^\s*(?:-\s+)?(\S+)(?:\s+"((?:[^"\\]|\\.)*)")?.*?\[ref=(e[1-9][0-9]{0,6})\]/;
const plain = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase();

function unquote(value: string | undefined) {
  if (value === undefined) return "";
  try {
    return JSON.parse(`"${value}"`) as string;
  } catch {
    // The extension does not escape names; the raw text is the name.
    return value;
  }
}

export function snapshotCandidates(tree: string): Candidate[] {
  const out: Candidate[] = [];
  for (const line of tree.split("\n")) {
    const match = LINE.exec(line);
    if (match)
      out.push({
        role: (match[1] ?? "").toLowerCase(),
        name: unquote(match[2]),
        ref: match[3] as string,
        line: line.trim().slice(0, 300),
      });
  }
  return out;
}

// A Bot names a text field "textbox" whatever its input type; sites use number inputs for codes
// and search inputs for search, so these roles answer for each other.
const TEXT_ENTRY = new Set(["textbox", "searchbox", "spinbutton", "textarea"]);
const sameKind = (role: string, wanted: string) =>
  role === wanted || (TEXT_ENTRY.has(role) && TEXT_ENTRY.has(wanted));

/**
 * The one element a target names. Role must match (text-entry roles count as one); `name` prefers an exact
 * (case- and space-insensitive) name and falls back to containment; `text` is containment.
 * No match or several matches is an error carrying candidates, so the model picks a ref.
 */
export function matchTarget(candidates: readonly Candidate[], target: BrowserTarget) {
  const role = target.role?.toLowerCase();
  let pool = role ? candidates.filter((item) => sameKind(item.role, role)) : [...candidates];
  if (target.name) {
    const wanted = plain(target.name);
    const exact = pool.filter((item) => plain(item.name) === wanted);
    pool = exact.length ? exact : pool.filter((item) => plain(item.name).includes(wanted));
  }
  if (target.text) {
    const wanted = plain(target.text);
    pool = pool.filter((item) => plain(item.name).includes(wanted));
  }
  if (pool.length === 1) return (pool[0] as Candidate).ref;
  // Candidates: the ambiguous matches, else elements sharing a word with the target, else the role.
  const words = [target.name, target.text].flatMap((word) =>
    word ? [plain(word).split(" ")[0] ?? ""] : [],
  );
  const sameRole = candidates.filter((item) => !role || sameKind(item.role, role));
  const related = sameRole.filter((item) => words.some((word) => plain(item.name).includes(word)));
  const near = pool.length ? pool : related.length ? related : sameRole;
  throw new RpcError(
    RpcErrorCodes.invalidParams,
    pool.length ? "browser_target_ambiguous" : "browser_target_not_found",
    { candidates: near.slice(0, 12).map((item) => item.line) },
  );
}

/** A fresh snapshot of the tab, then the target's ref in it (the snapshot renews the refs). */
export async function resolveTarget(
  host: HostCall<typeof BrowserHostMethods>,
  scope: { botId: string; runId?: string; tab?: string },
  target: BrowserTarget,
  signal: AbortSignal,
) {
  const snapshot = await host.call(
    "host.browser.snapshot",
    { ...scope, maxChars: 100_000 },
    signal,
  );
  return matchTarget(snapshotCandidates(snapshot.tree), target);
}
