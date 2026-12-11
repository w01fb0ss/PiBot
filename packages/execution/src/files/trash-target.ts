import { lstat, opendir, realpath } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import {
  checkedRoot,
  matchesPathSpelling,
  missing,
  samePathSpelling,
  within,
} from "../core/paths.ts";
import { ExecError, type FileContext } from "../core/types.ts";
import { verifyWorkspace } from "../sandbox/workspace.ts";

/**
 * Dependency and build-cache directories that commonly hold thousands of generated files.
 * Moving them to the OS Trash clogs the Recycle Bin / Trash; Bots should use run_command
 * (with normal command confirmation) for bulk dependency or build-artifact cleanup. Only names
 * nothing else uses: "build", "dist" or "target" may hold a person's own work, and refusing those
 * would push the Bot to a permanent delete.
 */
export const BULK_TEMP_DIR_NAMES: ReadonlySet<string> = new Set([
  "node_modules",
  ".venv",
  "venv",
  ".next",
  "__pycache__",
]);

/** Maximum directory entries scanned before refusing to stuff the OS Trash. */
export const MAX_TRASH_DIRECTORY_ENTRIES = 20_000;
const MAX_SCAN_DEPTH = 64;

export type TrashTargetInspection =
  | { ok: true; path: string; kind: "file" | "directory" }
  | { ok: false; reason: "bulk_temp_directory"; name: string; path: string }
  | { ok: false; reason: "directory_too_large"; name: string; path: string; limit: number };

async function exceedsEntryLimit(
  root: string,
  limit: number,
  signal: AbortSignal,
): Promise<boolean> {
  const stack: { dir: string; depth: number }[] = [{ dir: root, depth: 0 }];
  let count = 0;
  while (stack.length > 0) {
    signal.throwIfAborted();
    const next = stack.pop();
    if (!next) break;
    let directory: Awaited<ReturnType<typeof opendir>>;
    try {
      directory = await opendir(next.dir, { bufferSize: 128 });
    } catch (error) {
      signal.throwIfAborted();
      // Unreadable or vanished subdirectories should not hide a permission error from the OS Trash.
      if (error instanceof Error && "code" in error) continue;
      throw error;
    }
    try {
      for await (const entry of directory) {
        signal.throwIfAborted();
        count++;
        if (count > limit) return true;
        // Dirent.isDirectory() is false for symbolic links, so links are never followed.
        if (entry.isDirectory()) {
          if (next.depth + 1 > MAX_SCAN_DEPTH) return true;
          stack.push({ dir: join(next.dir, entry.name), depth: next.depth + 1 });
        }
      }
    } finally {
      await directory.close().catch(() => {
        // The iterator already closed the handle on normal completion.
      });
    }
  }
  return false;
}

/**
 * Verifies a local trash target before calling the host's OS Trash port:
 * rejects missing paths, symlinks, root directories, readonly overlaps, known bulk
 * dependency/build-cache directories, and directories exceeding the entry limit.
 */
export async function inspectTrashTarget(
  options: FileContext & { path: string },
): Promise<TrashTargetInspection> {
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(20_000)]);
  signal.throwIfAborted();
  await verifyWorkspace(options.rootIdentities, signal);
  const lexical = resolve(options.cwd, options.path);
  let info: Awaited<ReturnType<typeof lstat>>;
  try {
    info = await lstat(lexical);
  } catch (error) {
    signal.throwIfAborted();
    if (missing(error)) throw new ExecError("file_not_found");
    throw error;
  }
  if (info.isSymbolicLink()) throw new ExecError("outside_workplace", "write_path_alias");
  if (!info.isFile() && !info.isDirectory()) throw new ExecError("invalid_input");
  const canonical = await realpath(lexical);
  if (!(await matchesPathSpelling(lexical, canonical)))
    throw new ExecError("outside_workplace", "write_path_alias");
  if (options.expectedPath && !samePathSpelling(canonical, options.expectedPath))
    throw new ExecError("outside_workplace");
  const denied = options.denyWriteRoots ?? [];
  if (
    denied.some(
      (root) =>
        within(root, canonical) ||
        within(canonical, root) ||
        within(root, lexical) ||
        within(lexical, root),
    )
  )
    throw new ExecError("outside_workplace", "write_path_protected");
  const canonicalRoots = await Promise.all(
    options.writeRoots.map((root) => checkedRoot(resolve(options.cwd, root))),
  );
  // Target must sit strictly inside an approved root and never equal or contain any root.
  const strictlyInside = canonicalRoots.some(
    (root) => within(root, canonical) && !samePathSpelling(root, canonical),
  );
  const containsRoot = canonicalRoots.some((root) => within(canonical, root));
  if (!strictlyInside || containsRoot)
    throw new ExecError("outside_workplace", "write_path_outside_root");

  if (info.isDirectory()) {
    const name = basename(canonical);
    if (BULK_TEMP_DIR_NAMES.has(name.toLowerCase()))
      return { ok: false, reason: "bulk_temp_directory", name, path: canonical };
    if (await exceedsEntryLimit(canonical, MAX_TRASH_DIRECTORY_ENTRIES, signal))
      return {
        ok: false,
        reason: "directory_too_large",
        name,
        path: canonical,
        limit: MAX_TRASH_DIRECTORY_ENTRIES,
      };
  }
  return { ok: true, path: canonical, kind: info.isDirectory() ? "directory" : "file" };
}
