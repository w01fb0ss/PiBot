// Pi Bot's own folders inside the OS temp folder, and how a refused read there is reported. One
// table for temp-boundary.ts (which hides them), the read path (sandbox-violations.ts) and the
// write path (sandbox-block.ts), so the three cannot disagree about whose folder is whose.
import { join, relative, sep } from "node:path";
import { within } from "../core/paths.ts";
import type { ViolationContext, ViolationItem } from "./sandbox-violations.ts";
import { CREDENTIAL_STORES } from "./sensitive-paths.ts";

/** office-convert's mkdtemp folder: the document being converted sits inside. */
export const OFFICE_CONVERT_DIR = /^office-convert-[A-Za-z0-9]{6}$/;
/** Per-user parent of external agents' private temp folders (`/private/tmp/pibot-a<uid>`). */
export const AGENT_TEMP_PARENT = /^pibot-a\d+$/;

/** One command's or job's private temp folder (`pibot-run-*`, `pibot-job-*`, office-convert). */
export function isRunTempNamespace(name: string) {
  return /^pibot-(?:run|job)-/.test(name) || OFFICE_CONVERT_DIR.test(name);
}

/**
 * Anything Pi Bot keeps straight in the OS temp folder: every run's private folder plus the agent
 * temp parent and the SRT socket folders. Another run's entry here is never this command's to read
 * or to open on a card.
 */
export function isPiBotTempNamespace(name: string) {
  return name.startsWith("pibot-") || isRunTempNamespace(name);
}

/** macOS per-user system temp folder (`$TMPDIR` outside the sandbox), hidden by commandTempBoundary. */
const DARWIN_USER_TEMP = /^(\/(?:private\/)?var\/folders\/[^/]+\/[^/]+\/T)(?:\/|$)/;
const DARWIN_USER_TEMP_ROOT = /^\/(?:private\/)?var\/folders\/[^/]+\/[^/]+\/T$/;

/**
 * A refused read inside OS temp that is not another run's folder: `system_temp` (or `shared_temp`
 * for the agent temp parent itself), never `protected_read`, which vetoes a user-confirmed run
 * outside isolation. `undefined` leaves the read to the protected/credential classification.
 */
export function tempReadItem(path: string, context: ViolationContext): ViolationItem | undefined {
  const stores = CREDENTIAL_STORES[context.platform] ?? [];
  for (const home of context.homes)
    for (const store of stores) if (within(join(home, ...store.split("/")), path)) return undefined;
  const darwinTemp = context.platform === "darwin" ? DARWIN_USER_TEMP.exec(path)?.[1] : undefined;
  const roots = [...new Set([...(context.tempRoots ?? []), ...(darwinTemp ? [darwinTemp] : [])])];
  const matched = roots.find((root) => within(root, path));
  if (!matched) return undefined;
  const isTempDenyRoot = (entry: string) =>
    roots.includes(entry) ||
    (context.platform === "darwin" && DARWIN_USER_TEMP_ROOT.test(entry)) ||
    roots.some(
      (root) =>
        within(root, entry) && entry !== root && AGENT_TEMP_PARENT.test(relative(root, entry)),
    );
  // If a real protected root (Pi Bot dataDir, browser profile, credential store) also covers this
  // path, keep it as protected_read rather than treating it as shared OS temp.
  if (context.denyRead.some((deny) => !isTempDenyRoot(deny) && within(deny, path)))
    return undefined;
  if (path !== matched) {
    const rel = relative(matched, path);
    const first = rel.split(sep)[0] ?? "";
    if (isPiBotTempNamespace(first)) {
      // Probing the agent temp parent itself (`/private/tmp/pibot-a<uid>`) is not reading another
      // run's files; anything inside another run's folder (pibot-*, office-convert-*) stays a
      // protected_read.
      if (rel === first && AGENT_TEMP_PARENT.test(first))
        return { item: { kind: "other", rule: "shared_temp", target: "sandbox" }, strong: false };
      return undefined;
    }
  }
  // Reading macOS `$TMPDIR` (`/private/var/folders/.../T`) or other entries under shared OS temp
  // stays denied inside the sandbox, but must not be tagged `protected_read` (which is for
  // browser profiles / Pi Bot data and vetoes offering a user-confirmed run outside isolation).
  return { item: { kind: "other", rule: "system_temp", target: "sandbox" }, strong: false };
}
