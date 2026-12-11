import type { HostCall } from "@pibot/brain/kit";
import {
  type BrowserHostMethods,
  type BrowserTarget,
  RpcError,
  RpcErrorCodes,
} from "@pibot/browser-contract/full";

type Candidate = { role: string; name: string; ref: string; line: string };

// Bot browser lines start with `- ` and JSON-quote names right before `[ref=eN]`:
//   `  - button "Save" [ref=e5] disabled`
const BOT_LINE = /^\s*-\s+(\S+)(?:\s+"((?:[^"\\]|\\.)*)")?\s+\[ref=(e[1-9][0-9]{0,6})\](?:\s|$)/;
// Extension lines omit `- `, leave names unescaped, and place `[ref=eN]` at the end:
//   `button "Save" [disabled] [ref=e5]`
const EXT_QUOTED =
  /^\s*(\S+)\s+"(.*)"(?:\s+\[[a-z]+(?:\s+[a-z]+)*\])?\s+\[ref=(e[1-9][0-9]{0,6})\]\s*$/;
const EXT_BARE = /^\s*(\S+)(?:\s+\[[a-z]+(?:\s+[a-z]+)*\])?\s+\[ref=(e[1-9][0-9]{0,6})\]\s*$/;
const plain = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase();

function unquote(value: string | undefined) {
  if (value === undefined) return "";
  try {
    return JSON.parse(`"${value}"`) as string;
  } catch {
    return value;
  }
}

function parseLine(line: string): Candidate | undefined {
  const bot = BOT_LINE.exec(line);
  if (bot) {
    return {
      role: (bot[1] ?? "").toLowerCase(),
      name: unquote(bot[2]),
      ref: bot[3] as string,
      line: line.trim().slice(0, 300),
    };
  }
  // A Bot-browser line without a real `[ref=...]` after its name must not match text inside quotes.
  if (/^\s*-\s+/.test(line)) return undefined;
  const ext = EXT_QUOTED.exec(line);
  if (ext) {
    return {
      role: (ext[1] ?? "").toLowerCase(),
      name: ext[2] ?? "",
      ref: ext[3] as string,
      line: line.trim().slice(0, 300),
    };
  }
  const bare = EXT_BARE.exec(line);
  if (bare) {
    return {
      role: (bare[1] ?? "").toLowerCase(),
      name: "",
      ref: bare[2] as string,
      line: line.trim().slice(0, 300),
    };
  }
  return undefined;
}

export function snapshotCandidates(tree: string): Candidate[] {
  const out: Candidate[] = [];
  for (const line of tree.split(/\r?\n/)) {
    const parsed = parseLine(line);
    if (parsed) out.push(parsed);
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
  const role = target.role?.trim().toLowerCase() || undefined;
  const wantedName = target.name ? plain(target.name) : "";
  const wantedText = target.text ? plain(target.text) : "";
  let pool = role ? candidates.filter((item) => sameKind(item.role, role)) : [...candidates];
  if (wantedName) {
    const exact = pool.filter((item) => plain(item.name) === wantedName);
    pool = exact.length ? exact : pool.filter((item) => plain(item.name).includes(wantedName));
  }
  if (wantedText) {
    pool = pool.filter((item) => plain(item.name).includes(wantedText));
  }
  if (pool.length === 1) return (pool[0] as Candidate).ref;
  // Candidates: the ambiguous matches, else elements sharing a word with the target, else the role.
  const words = [wantedName, wantedText].flatMap((value) => (value ? value.split(" ") : []));
  const sameRole = candidates.filter((item) => !role || sameKind(item.role, role));
  const related = words.length
    ? sameRole.filter((item) => words.some((word) => plain(item.name).includes(word)))
    : [];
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
