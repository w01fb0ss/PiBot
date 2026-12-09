// Keep commands with opaque execution or sensitive Windows path syntax on the one-time card.
import { win32 } from "node:path";
import { powershellSegments } from "../commands/powershell-segments.ts";
import { windowsLiteralPath, windowsLiteralToken } from "../commands/windows-approval-shape.ts";
import { containsPath } from "../paths/paths.ts";
import {
  type CommandPathScope,
  isWritableCommandPath,
  windowsProtectedCommandPath,
} from "./command-path-risk.ts";
import { maskWindowsDataQuotes } from "./windows-data-quotes.ts";

const WINDOWS_DELETE = /^(?:remove-item|ri|rm|rmdir|rd|del|erase)$/i;
const WINDOWS_DELETE_TEXT =
  /(?<![\w-])(?:remove-item|ri|rm|rmdir|rd|del|erase)(?![\w-])(?:[ \t]+(?:-recurse\b|-force\b|-[rf]+\b|\/[sq]\b))*|(?:\.|::)\s*delete\w*\s*\(|(?:\bforeach-object|(?<![\w%])%)\s+(?:-membername\s+)?["']?delete\w*\b/gi;
const WINDOWS_DOTNET_OR_FOREACH_DELETE =
  /(?:\.|::)\s*delete\w*\s*\(|(?:\bforeach-object|(?<![\w%])%)\s+(?:-membername\s+)?["']?delete\w*\b/i;
const WINDOWS_DYNAMIC_WRAPPER =
  /^(?:cmd|powershell|pwsh|iex|invoke-expression|invoke-command|icm|new-alias|set-alias|nal|sal|import-module|ipmo|start-process|saps|start-job|sajb|start-threadjob)$/i;
const WINDOWS_DIR_CHANGE = /^(?:cd|chdir|sl|set-location|pushd|push-location|popd|pop-location)$/i;
const WINDOWS_DIR_CHANGE_TEXT =
  /\b(?:cd|chdir|sl|set-location|pushd|push-location|popd|pop-location)\b/i;
const WINDOWS_PWD_ASSIGN =
  /\$(?:\{pwd\}|pwd)\s*[-+*/]?=(?!=)|\b(?:set-variable|sv|new-variable|nv|remove-variable|rv|clear-variable|clv)\b[^\r\n;|]*\bpwd\b/i;
const inlineType =
  /\badd-type\b(?!\s+[-\u2013-\u2015](?:path|literalpath|assemblyname)(?=[ :\t]))|\badd-type\b[^\r\n]*[-\u2013-\u2015](?:typedefinition|memberdefinition)(?=[\s:=])/i;
const dynamicExecution =
  /\b(?:invoke-expression|iex)\b|[-\u2013-\u2015](?:enc(?:odedcommand)?|encodedarguments)(?=$|[\s"'=:])|\[\s*(?:system\.management\.automation\.)?scriptblock\s*\]\s*::\s*create\b|\$\s*\(|(?:^|[;|\r\n])\s*[.&]\s*(?:\$|[(])|[-\u2013-\u2015]scriptblock(?=$|[\s:=])|--%/i;
const cmdExpansion = /\bcmd(?:\.exe)?\b[^\r\n]*?\/[ck]\s+[^\r\n]*(?:%[^%\s]+%|![^!\s]+!)/i;
const gitEnvironment = /(?:^|[;|&\r\n])\s*(?:(?:set|export)\s+"?|\$env:)?GIT_[a-z0-9_]+\s*=/i;

export type WindowsDeleteReason =
  | "windows_delete_variable"
  | "windows_delete_wildcard"
  | "windows_delete_piped"
  | "windows_delete_outside"
  | "windows_delete_protected"
  | "windows_delete_workplace_root"
  | "windows_delete_dynamic"
  | "windows_delete_unparsed";

export interface WindowsDeleteTargetEntry {
  path: string;
  recursive: boolean;
}

export type WindowsDeleteAnalysis =
  | { kind: "none" }
  | { kind: "blocked"; reason: WindowsDeleteReason }
  | { kind: "targets"; targets: WindowsDeleteTargetEntry[] };

function encodedShellArgument(command: string) {
  const launch = /\b(?:powershell|pwsh)(?:\.exe)?\b/i.exec(command);
  if (!launch) return false;
  const args = command.slice(launch.index + launch[0].length);
  for (const match of args.matchAll(
    /(?:^|[\s"'])(?:--?|[/\u2013-\u2015])([a-z]+)(?=$|[\s"'=:])/gi,
  )) {
    const flag = match[1]?.toLowerCase();
    if (flag && (flag === "ec" || "encodedcommand".startsWith(flag))) return true;
  }
  return false;
}

/** Blank single-quoted spans so PowerShell-literal text never triggers variable checks. */
function maskSingleQuotedText(command: string) {
  const out = command.split("");
  let quote = "";
  for (let index = 0; index < command.length; index++) {
    const char = command[index];
    if (quote === '"') {
      if (char === "`") index++;
      else if (char === '"') quote = "";
    } else if (quote === "'") {
      if (char === "'" && command[index + 1] === "'") {
        out[index] = " ";
        out[++index] = " ";
      } else if (char === "'") quote = "";
      else out[index] = " ";
    } else if (char === '"' || char === "'") quote = char;
  }
  return out.join("");
}

/** Forward-slash UNC is valid too, but the slashes in a URL scheme are not UNC. */
export function windowsNetworkOrDevicePath(text: string) {
  return /\\[\\/]|\/\\|(?<!:)\/\/|\bfile:\/\/(?=[^/])|\\(?:\?\?|device|global\?\?)\\/i.test(text);
}

export function windowsObfuscatedCommand(command: string) {
  const parsed = powershellSegments(command);
  return (
    parsed.tooLong ||
    parsed.unclosed ||
    command.includes("`") ||
    /(?:^|[\s"'=;(])[a-z]:(?![\\/])/i.test(command) ||
    dynamicExecution.test(command) ||
    gitEnvironment.test(command) ||
    encodedShellArgument(command) ||
    cmdExpansion.test(command) ||
    parsed.pieces.some(
      ({ separator, tokens }) =>
        separator === "&" && tokens.length > 0 && !windowsLiteralToken(tokens[0] ?? ""),
    ) ||
    inlineType.test(command)
  );
}

/**
 * `$PWD` / `$pwd` equals the command's initial `cwd` only when nothing in the command can change
 * the working directory or assign to `PWD`. `$HOME` and `$env:USERPROFILE` never qualify.
 */
export function canSubstituteWindowsPwd(command: string): boolean {
  if (windowsObfuscatedCommand(command)) return false;
  const masked = maskSingleQuotedText(command);
  if (WINDOWS_DIR_CHANGE_TEXT.test(masked) || WINDOWS_PWD_ASSIGN.test(masked)) return false;
  return true;
}

/**
 * Resolves a double-quoted or unquoted path token whose only variable is static `$PWD` / `${PWD}`.
 * Single-quoted strings are never expanded (PowerShell keeps them literal); any other `$` stays opaque.
 */
export function resolveWindowsStaticPwdToken(raw: string, cwd: string): string | undefined {
  if (!/^[a-z]:[\\/]/i.test(cwd) || /[$%`*?{}]/.test(cwd)) return undefined;
  const base = cwd.replace(/[\\/]+$/, "");
  const doubleQuoted = /^"([^"`]*)"$/.exec(raw);
  if (doubleQuoted?.[1] !== undefined) {
    const inner = doubleQuoted[1];
    if (!/(?:\$\{pwd\}|\$pwd)(?=[\\/]|$)/i.test(inner)) return undefined;
    const expanded = inner.replace(/(?:\$\{pwd\}|\$pwd)(?=[\\/]|$)/gi, base);
    return expanded.includes("$") ? undefined : expanded;
  }
  if (/^'/.test(raw) || raw.includes('"') || raw.includes("'")) return undefined;
  if (!/^(?:\$\{pwd\}|\$pwd)(?=[\\/]|$)/i.test(raw)) return undefined;
  const expanded = raw.replace(/^(?:\$\{pwd\}|\$pwd)(?=[\\/]|$)/i, base);
  return /[\s'"$`*?(){}@%]/.test(expanded) ? undefined : expanded;
}

/** Split PowerShell comma-separated argument lists outside quotes (`a.txt,b.txt` or `"a.txt",`). */
function splitCommaOperands(token: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quote = "";
  for (let i = 0; i < token.length; i++) {
    const char = token[i] ?? "";
    if (quote) {
      current += char;
      if (char === quote) {
        if (token[i + 1] === quote) current += token[++i];
        else quote = "";
      }
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      current += char;
    } else if (char === ",") {
      if (current) parts.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  if (current) parts.push(current);
  return parts;
}

function rawContainsVariable(token: string): boolean {
  const masked = maskSingleQuotedText(token);
  return masked.includes("$") || /%[^%\s]+%/.test(masked) || /^["']?~(?=[\\/"']|$)/.test(token);
}

/**
 * Inspects every delete in a Windows PowerShell command (single or compound). Only top-level
 * delete statements with explicit literal (or static `$PWD`) paths inside `cwd` can be verified;
 * everything else returns a specific plain-language reason so the approval card explains why.
 */
export function analyzeWindowsDeletes(
  command: string,
  cwd: string | undefined,
): WindowsDeleteAnalysis {
  const maskedData = maskWindowsDataQuotes(command);
  const scanMatches = [...maskedData.matchAll(WINDOWS_DELETE_TEXT)];
  if (!scanMatches.length) return { kind: "none" };
  if (WINDOWS_DOTNET_OR_FOREACH_DELETE.test(maskedData))
    return { kind: "blocked", reason: "windows_delete_dynamic" };
  if (windowsObfuscatedCommand(command))
    return { kind: "blocked", reason: "windows_delete_dynamic" };
  const { pieces, unclosed, tooLong } = powershellSegments(command);
  if (unclosed || tooLong) return { kind: "blocked", reason: "windows_delete_dynamic" };
  // Any script block, wrapper shell, alias setup or hidden delete outside top-level statement heads
  // stays blocked as dynamic.
  const staticPwd = !!cwd && canSubstituteWindowsPwd(command);
  let hasDirChange = false;
  let topLevelDeleteCount = 0;
  const targets: WindowsDeleteTargetEntry[] = [];
  for (const piece of pieces) {
    if (!piece.tokens.length) continue;
    const rawHead = piece.tokens[0] ?? "";
    const head = windowsLiteralToken(rawHead)?.replace(/\.exe$/i, "") ?? "";
    if (WINDOWS_DYNAMIC_WRAPPER.test(head))
      return { kind: "blocked", reason: "windows_delete_dynamic" };
    if (WINDOWS_DIR_CHANGE.test(head)) hasDirChange = true;
    // A script block (`{ Remove-Item ... }`) or command nested inside arguments cannot be proven.
    if (piece.tokens.some((token) => /[{}]/.test(maskSingleQuotedText(token))))
      return { kind: "blocked", reason: "windows_delete_dynamic" };
    if (!WINDOWS_DELETE.test(head)) continue;
    topLevelDeleteCount++;
    if (piece.afterPipeOrCall && piece.separator === "|")
      return { kind: "blocked", reason: "windows_delete_piped" };
    if (!cwd) return { kind: "blocked", reason: "windows_delete_unparsed" };
    let recursive = false;
    const rawOperands: string[] = [];
    const args = piece.tokens.slice(1);
    for (let i = 0; i < args.length; i++) {
      const arg = args[i] ?? "";
      if (/^-(?:recurse|r|rf|fr)$/i.test(arg) || /^\/s$/i.test(arg)) {
        recursive = true;
        continue;
      }
      if (/^-(?:force|f)$/i.test(arg) || /^\/[qf]$/i.test(arg)) continue;
      if (/^-(?:literalpath|path)$/i.test(arg)) {
        const next = args[++i];
        if (!next) return { kind: "blocked", reason: "windows_delete_unparsed" };
        rawOperands.push(...splitCommaOperands(next));
        continue;
      }
      const inlinePath = /^-(?:literalpath|path):(.+)$/i.exec(arg);
      if (inlinePath?.[1] !== undefined) {
        rawOperands.push(...splitCommaOperands(inlinePath[1]));
        continue;
      }
      if (/^[-/]/.test(arg)) return { kind: "blocked", reason: "windows_delete_unparsed" };
      rawOperands.push(...splitCommaOperands(arg));
    }
    if (!rawOperands.length) return { kind: "blocked", reason: "windows_delete_unparsed" };
    for (const token of rawOperands) {
      if (/[*?]/.test(token)) return { kind: "blocked", reason: "windows_delete_wildcard" };
      const expanded =
        windowsLiteralToken(token) ??
        (staticPwd ? resolveWindowsStaticPwdToken(token, cwd) : undefined);
      if (!expanded) {
        if (rawContainsVariable(token))
          return { kind: "blocked", reason: "windows_delete_variable" };
        return { kind: "blocked", reason: "windows_delete_unparsed" };
      }
      if (/[*?]/.test(expanded)) return { kind: "blocked", reason: "windows_delete_wildcard" };
      if (rawContainsVariable(token) && !staticPwd)
        return { kind: "blocked", reason: "windows_delete_variable" };
      if (windowsNetworkOrDevicePath(expanded))
        return { kind: "blocked", reason: "windows_delete_outside" };
      // Drive-relative (`C:foo`), provider (`HKCU:\...`), or relative targets after a `cd` cannot
      // be mapped safely to a single workspace location.
      const isAbsolute = /^[a-z]:[\\/]/i.test(expanded);
      if (!isAbsolute && hasDirChange)
        return { kind: "blocked", reason: "windows_delete_unparsed" };
      if (!windowsLiteralPath(expanded)) {
        // Distinguish `..` targeting the workspace root or leaving the workspace for clearer cards,
        // while never exempting any path containing `..`.
        if (windowsLiteralPath(expanded, true)) {
          const lexical = win32.resolve(cwd, expanded);
          if (containsPath(lexical, cwd, "win32"))
            return { kind: "blocked", reason: "windows_delete_workplace_root" };
          if (!containsPath(cwd, lexical, "win32"))
            return { kind: "blocked", reason: "windows_delete_outside" };
        }
        return { kind: "blocked", reason: "windows_delete_unparsed" };
      }
      const resolved = win32.resolve(cwd, expanded);
      targets.push({ path: resolved, recursive });
    }
  }
  // If the text scanner saw more delete words than top-level delete statements (e.g. buried inside
  // another command's arguments), treat as dynamic/hidden.
  if (topLevelDeleteCount === 0 || topLevelDeleteCount < scanMatches.length)
    return { kind: "blocked", reason: "windows_delete_dynamic" };
  return { kind: "targets", targets };
}

/** Classify why a resolved Windows delete path cannot be exempted under YOLO; undefined = safe. */
export function classifyWindowsDeletePath(
  path: string,
  protectedRoots: readonly string[],
  scope: CommandPathScope,
  cwd: string,
  commandHome?: string,
  ownRoots: readonly string[] = [],
): WindowsDeleteReason | undefined {
  const deleteProtected = commandHome ? [...protectedRoots, commandHome] : protectedRoots;
  if ([cwd, ...scope.writeRoots].some((root) => containsPath(path, root, "win32")))
    return "windows_delete_workplace_root";
  // The Bot's own folder lives inside the data directory; without `ownRoots` every delete there
  // counted as a protected one and auto-approve asked for each.
  if (
    windowsProtectedCommandPath(path, deleteProtected, ownRoots) ||
    scope.denyWriteRoots.some((root) => containsPath(root, path, "win32")) ||
    [...scope.denyWriteRoots, ...deleteProtected].some((root) => containsPath(path, root, "win32"))
  )
    return "windows_delete_protected";
  if (!containsPath(cwd, path, "win32") || !isWritableCommandPath(path, "win32", scope))
    return "windows_delete_outside";
  return undefined;
}

export function safeWindowsDeletePath(
  path: string,
  protectedRoots: readonly string[],
  scope: CommandPathScope,
  cwd?: string,
  commandHome?: string,
) {
  const deleteProtected = commandHome ? [...protectedRoots, commandHome] : protectedRoots;
  return (
    !windowsProtectedCommandPath(path, deleteProtected) &&
    isWritableCommandPath(path, "win32", scope) &&
    (!cwd || containsPath(cwd, path, "win32")) &&
    ![...(cwd ? [cwd] : []), ...scope.writeRoots, ...scope.denyWriteRoots, ...deleteProtected].some(
      (root) => containsPath(path, root, "win32"),
    )
  );
}
