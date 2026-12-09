// Retain Windows danger hints and verify known targets before the stored Windows consent can release the call.

import { win32 } from "node:path";
import type { ApprovalFact } from "@pibot/protocol-base";
import { powershellDirectoryWrites } from "../commands/powershell-directories.ts";
import { windowsReadShape } from "../commands/windows-approval-shape.ts";
import { canonicalPath, expandHome } from "../paths/paths.ts";
import {
  windowsProtectedPathNames,
  windowsSystemDirectoryNames,
  windowsSystemTree,
} from "../paths/protected-paths.ts";
import {
  type CommandPathScope,
  commandLiteralPaths,
  isWritableCommandPath,
  verifiedCommandPaths,
  windowsProtectedCommandPath,
} from "./command-path-risk.ts";

import type { PathContext } from "./types.ts";
import {
  analyzeWindowsDeletes,
  canSubstituteWindowsPwd,
  classifyWindowsDeletePath,
  type WindowsDeleteAnalysis,
  type WindowsDeleteReason,
  windowsNetworkOrDevicePath,
  windowsObfuscatedCommand,
} from "./windows-command-exceptions.ts";
import { maskWindowsDataQuotes } from "./windows-data-quotes.ts";

const MAX_FRAGMENTS = 16;
const MAX_FRAGMENT_LENGTH = 160;
const boundary = /[\\\s"'`;&|(){}=:%]/;
const escapePattern = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Conservative text hints only: no shell interpretation, readonly proof or permission grant. */
export function scanWindowsCommand(
  command: string,
  protectedRoots: readonly string[] = [],
  scope: CommandPathScope = { writeRoots: [], denyWriteRoots: [] },
  verifiedPaths: ReadonlySet<string> = new Set(),
  directoryWrites?: Awaited<ReturnType<typeof powershellDirectoryWrites>>,
  verifiedDelete = false,
  ownRoots: readonly string[] = [],
  readShape = false,
) {
  const fragments = new Set<string>();
  // Windows' own trees named by a command whose shape only reads: not danger by themselves, but
  // only a full read proof may release them, so the caller keeps them apart from `fragments`.
  const systemReads = new Set<string>();
  const systemTreeNames = new Set(windowsSystemDirectoryNames());
  let privilegeEscalation = false;
  const add = (value: string) => {
    if (fragments.size < MAX_FRAGMENTS) fragments.add(value.slice(0, MAX_FRAGMENT_LENGTH));
  };
  for (const match of command.matchAll(
    /\b(?:sudo|runas)(?:\.exe)?\b|[-\u2013-\u2015]verb\s*(?:[:=]\s*)?["']?runas\b/gi,
  )) {
    privilegeEscalation = true;
    add(match[0]);
  }
  if (!verifiedDelete) {
    // A delete is the program run, not the word inside a commit message or echoed text. A .NET
    // `Delete` call (`$_.Delete()`, `[IO.File]::Delete(…)`, `% Delete`) deletes just the same.
    for (const match of maskWindowsDataQuotes(command).matchAll(
      /(?<![\w-])(?:remove-item|ri|rm|rmdir|rd|del|erase)(?![\w-])(?:[ \t]+(?:-recurse\b|-force\b|-[rf]+\b|\/[sq]\b))*|(?:\.|::)\s*delete\w*\s*\(|(?:\bforeach-object|(?<![\w%])%)\s+(?:-membername\s+)?["']?delete\w*\b/gi,
    ))
      add(match[0]);
  }
  // Slash folding preserves offsets so fragments remain the exact text shown by the caller.
  const folded = command.replaceAll("/", "\\");
  const paths = commandLiteralPaths(command);
  const systemNames = windowsProtectedPathNames();
  for (const name of [...systemNames, ".git", ...protectedRoots]) {
    const needle = name.replaceAll("/", "\\").replace(/\\+$/, "");
    if (!needle) continue;
    let pathIndex = 0;
    for (const match of folded.matchAll(new RegExp(escapePattern(needle), "gi"))) {
      const start = match.index;
      const end = start + needle.length;
      if (
        (start === 0 || boundary.test(folded[start - 1] ?? "")) &&
        (end === folded.length || boundary.test(folded[end] ?? ""))
      ) {
        while (paths[pathIndex] && (paths[pathIndex]?.end ?? 0) <= start) pathIndex++;
        const literal = paths[pathIndex];
        if (
          (systemNames.includes(name) ||
            (protectedRoots.includes(name) &&
              !!literal &&
              !windowsProtectedCommandPath(literal.path, protectedRoots, ownRoots))) &&
          literal &&
          literal.start <= start &&
          literal.end >= end &&
          verifiedPaths.has(literal.path) &&
          isWritableCommandPath(literal.path, "win32", scope)
        )
          continue;
        if (
          readShape &&
          (systemTreeNames.has(name) || (protectedRoots.includes(name) && windowsSystemTree(name)))
        ) {
          if (systemReads.size < MAX_FRAGMENTS)
            systemReads.add(command.slice(start, end).slice(0, MAX_FRAGMENT_LENGTH));
          continue;
        }
        add(command.slice(start, end));
      }
    }
  }
  for (const match of command.matchAll(
    /%(?:systemroot|windir|programfiles(?:\(x86\))?|programdata)%|\$env:(?:systemroot|windir|programfiles|programdata)\b/gi,
  ))
    add(match[0]);
  if (directoryWrites) {
    for (const path of directoryWrites.writes)
      if (
        !isWritableCommandPath(path, "win32", scope) ||
        windowsProtectedCommandPath(path, protectedRoots, ownRoots)
      )
        add(path);
    if (directoryWrites.unknownWrite) add("unknown_command_directory");
  }
  return { privilegeEscalation, fragments: [...fragments], systemReads: [...systemReads] };
}

export async function prepareWindowsCommandScan(
  command: string,
  options: {
    protectedRoots: readonly string[];
    /** The Bot's own work folder, exempt from the data-directory root (see the predicate). */
    ownRoots?: readonly string[];
    /** The Bot's command-home directory, always protected against deletion. */
    commandHome?: string;
    scope: CommandPathScope;
    writePaths?: readonly string[];
    cwd: string | undefined;
    context: PathContext | undefined;
  },
) {
  const { protectedRoots, scope, cwd, context, commandHome } = options;
  const ownRoots = options.ownRoots ?? [];
  const needsConfirmation =
    windowsNetworkOrDevicePath(command) ||
    (cwd !== undefined && windowsNetworkOrDevicePath(cwd)) ||
    options.writePaths?.some(windowsNetworkOrDevicePath) === true ||
    windowsObfuscatedCommand(command);
  const pathContext = context && !needsConfirmation && cwd ? { ...context, cwd } : undefined;
  const staticPwd = !needsConfirmation && !!cwd && canSubstituteWindowsPwd(command);
  const readShape = !needsConfirmation ? windowsReadShape(command) : undefined;
  const directoryChecks = new Map<string, Promise<boolean>>();
  const directoryWrites =
    cwd && !readShape
      ? await powershellDirectoryWrites(
          command,
          cwd,
          (path) => {
            const pending = directoryChecks.get(path);
            if (pending) return pending;
            const checked = verifyWindowsDirectory(
              path,
              scope,
              protectedRoots,
              ownRoots,
              pathContext,
            );
            directoryChecks.set(path, checked);
            return checked;
          },
          { staticPwd },
        )
      : undefined;
  const declaredWrites = options.writePaths?.map((path) =>
    expandHome(path, context?.home ?? cwd ?? ""),
  );
  const deleteAnalysis = analyzeWindowsDeletes(command, cwd);
  const deletePaths =
    deleteAnalysis.kind === "targets" ? deleteAnalysis.targets.map((entry) => entry.path) : [];
  const writes = new Set([
    ...(directoryWrites?.writes ?? []),
    ...(declaredWrites ?? []),
    ...deletePaths,
  ]);
  const verifiedPaths =
    context && !needsConfirmation
      ? await verifiedCommandPaths(command, scope, context)
      : new Set<string>();
  const confirmed = await checkWindowsWrites(writes, deleteAnalysis, {
    protectedRoots,
    ownRoots,
    commandHome,
    cwd,
    scope,
    context: pathContext,
  });
  const mappedDrive =
    context && !context.fs.canonicalize && !needsConfirmation
      ? await usesMappedDrive(command, cwd, declaredWrites, context)
      : false;
  const scan = scanWindowsCommand(
    command,
    protectedRoots,
    scope,
    verifiedPaths,
    directoryWrites,
    confirmed.verifiedDelete,
    ownRoots,
    !!readShape,
  );
  return {
    privilegeEscalation: scan.privilegeEscalation,
    fragments: [...new Set([...scan.fragments, ...confirmed.fragments])].slice(0, MAX_FRAGMENTS),
    deleteReason: confirmed.deleteReason,
    systemReads: scan.systemReads,
    needsConfirmation,
    mappedDrive,
    facts: confirmed.facts,
    readShape,
  };
}

async function verifyWindowsDirectory(
  path: string,
  scope: CommandPathScope,
  protectedRoots: readonly string[],
  ownRoots: readonly string[],
  context: PathContext | undefined,
) {
  if (!context || !/^[a-z]:[\\/]/i.test(path)) return false;
  const normalized = win32.normalize(path);
  const writable = (value: string) =>
    isWritableCommandPath(value, "win32", scope) &&
    !windowsProtectedCommandPath(value, protectedRoots, ownRoots);
  if (!writable(normalized)) return false;
  try {
    const resolved = await canonicalPath(path, context);
    // Check the raw spelling before using the normalized path for later relative operands.
    // A parent traversal through a junction can land somewhere other than its lexical target.
    return (
      resolved.exists &&
      /^[a-z]:[\\/]/i.test(resolved.path) &&
      writable(resolved.path) &&
      (!path.split(/[\\/]/).includes("..") || win32.relative(normalized, resolved.path) === "")
    );
  } catch {
    context.signal.throwIfAborted();
    // A directory whose identity could not be checked still needs per-call confirmation.
    return false;
  }
}

/** A command runs the drive spelling it was given, so a mapped drive needs the network-drive gate. */
async function usesMappedDrive(
  command: string,
  cwd: string | undefined,
  writes: readonly string[] | undefined,
  context: PathContext,
) {
  const drives = new Set(
    [...commandLiteralPaths(command).map((entry) => entry.path), cwd, ...(writes ?? [])]
      .filter((path): path is string => typeof path === "string" && /^[a-z]:[\\/]/i.test(path))
      .map((path) => win32.parse(win32.normalize(path)).root.toUpperCase()),
  );
  const mapped = await Promise.all(
    [...drives].map(async (drive) => {
      try {
        const target = await canonicalPath(drive, context);
        return !target.exists || win32.normalize(target.path).toUpperCase() !== drive;
      } catch {
        // Without a real drive identity the command keeps its per-call confirmation.
        context.signal.throwIfAborted();
        return true;
      }
    }),
  );
  return mapped.some(Boolean);
}

async function checkWindowsWrites(
  paths: ReadonlySet<string>,
  deleteAnalysis: WindowsDeleteAnalysis,
  options: {
    protectedRoots: readonly string[];
    ownRoots: readonly string[];
    commandHome?: string;
    cwd: string | undefined;
    scope: CommandPathScope;
    context?: PathContext;
  },
) {
  const { protectedRoots, ownRoots, commandHome, cwd, scope, context } = options;
  const facts: ApprovalFact[] = [];
  const fragments: string[] = [];
  const resolvedByKey = new Map<string, string>();
  const keyOf = (value: string) => win32.normalize(value).toLowerCase();
  if (!context) {
    return {
      facts,
      fragments,
      verifiedDelete: false,
      deleteReason:
        deleteAnalysis.kind === "blocked"
          ? deleteAnalysis.reason
          : deleteAnalysis.kind === "targets"
            ? ("windows_delete_unparsed" as WindowsDeleteReason)
            : undefined,
    };
  }
  for (const path of paths) {
    context.signal.throwIfAborted();
    if (facts.length + fragments.length >= 32) {
      fragments.push("unknown_command_directory");
      break;
    }
    if (windowsProtectedCommandPath(path, protectedRoots, ownRoots)) {
      fragments.push(path.slice(0, MAX_FRAGMENT_LENGTH));
      continue;
    }
    try {
      const resolved = await canonicalPath(path, context);
      resolvedByKey.set(keyOf(path), resolved.path);
      if (
        windowsNetworkOrDevicePath(resolved.path) ||
        windowsProtectedCommandPath(resolved.path, protectedRoots, ownRoots)
      ) {
        fragments.push(path.slice(0, MAX_FRAGMENT_LENGTH));
        continue;
      }
      facts.push({ kind: "write", value: resolved.path });
    } catch {
      // An unreadable target cannot rule out a junction into a protected directory.
      context.signal.throwIfAborted();
      fragments.push("unknown_command_directory");
    }
  }
  if (deleteAnalysis.kind === "none") {
    return { facts, fragments, verifiedDelete: false, deleteReason: undefined };
  }
  if (deleteAnalysis.kind === "blocked") {
    return { facts, fragments, verifiedDelete: false, deleteReason: deleteAnalysis.reason };
  }
  if (!cwd) {
    return {
      facts,
      fragments,
      verifiedDelete: false,
      deleteReason: "windows_delete_unparsed" as WindowsDeleteReason,
    };
  }
  // Every delete target in the command (both lexical spelling and canonical realpath) must stay
  // strictly inside this command's writable work folder and outside every protected root.
  for (const entry of deleteAnalysis.targets) {
    const lexicalFailure = classifyWindowsDeletePath(
      entry.path,
      protectedRoots,
      scope,
      cwd,
      commandHome,
      ownRoots,
    );
    if (lexicalFailure) {
      return { facts, fragments, verifiedDelete: false, deleteReason: lexicalFailure };
    }
    const canonical = resolvedByKey.get(keyOf(entry.path));
    if (!canonical) {
      return {
        facts,
        fragments,
        verifiedDelete: false,
        deleteReason: "windows_delete_unparsed" as WindowsDeleteReason,
      };
    }
    const canonicalFailure = classifyWindowsDeletePath(
      canonical,
      protectedRoots,
      scope,
      cwd,
      commandHome,
      ownRoots,
    );
    if (canonicalFailure) {
      return { facts, fragments, verifiedDelete: false, deleteReason: canonicalFailure };
    }
  }
  return { facts, fragments, verifiedDelete: true, deleteReason: undefined };
}
