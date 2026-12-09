// Owner 2026-12-06: with auto-approve on, an ordinary PowerShell command that uses variables
// (`$env:USERPROFILE`, `$n * 2`, `... | ForEach-Object { $_.Name }`) runs without a card. A variable
// can still hide what a command touches, because the Windows scan only reads the text: those uses
// keep the card. These checks only ever make a command ask; they never prove one safe.
import { powershellWriter } from "../commands/powershell-directories.ts";
import { powershellEnvAssignment } from "../commands/powershell-env-assignment.ts";
import { powershellSegments } from "../commands/powershell-segments.ts";

/** PowerShell verbs that change something outside the shell. */
const CHANGE_VERB =
  /^(?:add|backup|block|clear|close|compress|connect|copy|disable|disconnect|dismount|enable|expand|export|grant|import|initialize|install|invoke|lock|merge|mount|move|new|out|protect|publish|register|remove|rename|repair|reset|resize|restart|restore|resume|revoke|save|send|set|start|stop|submit|suspend|sync|unblock|uninstall|unlock|unprotect|unregister|update|write)-/;
/** Commands with one of those verbs that only build values, wait or print. */
const PURE_COMMAND =
  /^(?:new-object|new-timespan|new-guid|add-member|import-csv|set-strictmode|start-sleep|out-string|out-host|out-null|write-(?:output|host|verbose|debug|information|warning|error|progress))$/;
/** Aliases of change or launch commands that the verb test cannot see. */
const CHANGE_ALIAS =
  /^(?:iwr|irm|curl|wget|kill|spps|spsv|sasv|tee|epcsv|epal|ipal|ipmo|nmo|icm|ii|saps|start|sajb|nal|sal|nv|sv|rv|clv|ndr|rdr)$/;
const SHELL = /^(?:cmd|powershell|pwsh|wsl|bash|sh|wscript|cscript|mshta|rundll32|regsvr32)$/;
const DIRECTORY_CHANGE = /^(?:cd|chdir|sl|set-location|pushd|push-location)$/;

/** Running something other than the text itself: a job, an alias, a module, compiled code. */
const DYNAMIC_NAME =
  /\b(?:invoke-expression|invoke-command|invoke-item|start-process|start-job|start-threadjob|new-alias|set-alias|import-module|new-module|add-type|register-(?:objectevent|engineevent|wmievent)|set-psbreakpoint)\b/i;
/** `& $x`, `. $x`, `& "…"`, `& { … }`: a call whose target is not a plain program name. */
const DYNAMIC_CALL = /(?:^|[;|&\r\n{(=,])\s*([.&])\s*([$("'{[])/g;
const SPLAT = /(?<![\w@`])@[\p{L}_]/u;
/** A variable followed by a path separator builds a location from a value the scan cannot read. */
const VARIABLE_PATH = /\$(?:\{[^}]*\}|[\p{L}\p{N}_?:]+)[\\/]/u;
/** `env:` as a provider path reads the environment just as `$env:` does. */
const ENV_PROVIDER = /(?<![$\w{])env:/i;
const METHOD_CALL = /[\p{L}\p{N}_)\]}]\s*\.\s*([\p{L}_][\p{L}\p{N}_]*)\s*\(/gu;
const STATIC_MEMBER = /\[\s*([\w.]+)\s*\]\s*::\s*[\p{L}_][\p{L}\p{N}_]*\s*(\(|[-+*/]?=(?!=))?/gu;
/**
 * A member named by text or a variable (`$x.'Delete'()`, `$x.$m()`, `$t::Delete(…)`,
 * `% $m`) is a call the method checks below cannot read.
 */
const DYNAMIC_MEMBER =
  /[\p{L}\p{N}_)\]}]\s*\.\s*(?:'[^']*'|"[^"]*"|\$[\p{L}\p{N}_:]+)\s*\(|[\p{L}\p{N}_)\]}]\.\s*\(|(?:\$[\p{L}\p{N}_]+|\))\s*::|(?:\bforeach-object\b|(?<![\w%])%)\s+(?:-membername\s+)?[$("']/iu;
/** Setting a member can change a real object (`$file.IsReadOnly = $false`, `.LastWriteTime = …`). */
const MEMBER_ASSIGNMENT = /[\p{L}\p{N}_)\]}]\s*\.\s*[\p{L}_][\p{L}\p{N}_]*\s*[-+*/]?=(?!=)/u;

/** Methods that only compute a value from the object they are called on. */
const PURE_METHOD = new Set([
  "tostring",
  "toupper",
  "tolower",
  "toupperinvariant",
  "tolowerinvariant",
  "trim",
  "trimstart",
  "trimend",
  "split",
  "replace",
  "substring",
  "contains",
  "containskey",
  "containsvalue",
  "startswith",
  "endswith",
  "indexof",
  "indexofany",
  "lastindexof",
  "padleft",
  "padright",
  "equals",
  "compareto",
  "gettype",
  "gethashcode",
  "tochararray",
  "toarray",
  "normalize",
  "match",
  "matches",
  "ismatch",
  "adddays",
  "addhours",
  "addminutes",
  "addseconds",
  "addmilliseconds",
  "addmonths",
  "addyears",
  "toshortdatestring",
  "tolongdatestring",
  "toshorttimestring",
  "tolongtimestring",
  "touniversaltime",
  "tolocaltime",
]);
/** .NET types whose static methods only compute values. */
const PURE_TYPE =
  /^(?:system\.)?(?:math|string|char|int|int16|int32|int64|uint16|uint32|uint64|long|short|byte|sbyte|double|single|float|decimal|bool|boolean|datetime|timespan|guid|convert|version|bitconverter|regex|text\.regularexpressions\.regex)$/;

const VARIABLE = /\$(?:\{([^}]*)\}|([\p{L}\p{N}_?^$]+(?::[\p{L}\p{N}_-]*)?))/gu;
/** Variables holding a location the scan cannot read: the environment and the shell's folders. */
const LOCATION_VARIABLE = /^(?:env:.*|home|pwd|pshome|profile|psscriptroot|pscommandpath)$/;
/** Variables that reach the shell's own machinery, or another scope or provider. */
const OPAQUE_VARIABLE =
  /^(?:executioncontext|psdefaultparametervalues|psmoduleautoloadingpreference|pscmdlet|[\p{L}_][\p{L}\p{N}_-]*:.*)$/u;
const PRINTER = /^(?:write-output|echo|write-host|out-host|out-string)$/;
/** Pipeline tails that only format or filter what they receive, with no script block. */
const FORMAT_TAIL =
  /^(?:select-object|select|sort-object|sort|measure-object|measure|group-object|group|format-(?:table|list|wide)|ft|fl|fw|out-string|out-host|out-null|write-output|write-host|select-string|sls|convertto-json|convertto-csv)$/;
const REDIRECT = /^(?:\d|\*)?>>?/;
const ASSIGNMENT = /^[-+*/]?=$/;

/** The command with single-quoted text blanked: PowerShell never expands a variable inside it. */
function maskSingleQuotes(command: string) {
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

/** The name a token runs as where PowerShell expects a command. */
function commandName(token: string) {
  return token
    .replace(/^[({@]+/, "")
    .replace(/[)};]+$/, "")
    .replace(/\.exe$/i, "")
    .toLowerCase();
}

/** Tokens where PowerShell expects a command: a statement head, or right after `{`, `(` or `=`. */
function commandPositions(tokens: readonly string[]) {
  return tokens.flatMap((token, index) =>
    index === 0 || /[{(=]$/.test(tokens[index - 1] ?? "") || /^[({]/.test(token)
      ? [{ index, name: commandName(token) }]
      : [],
  );
}

function variableKind(braced: string | undefined, plain: string | undefined) {
  // `${…}` may name a provider path: `${c:\windows\win.ini}` reads that file.
  if (braced !== undefined && !/^(?:env:)?[\p{L}\p{N}_]+$/u.test(braced)) return "opaque";
  const name = (braced ?? plain ?? "").toLowerCase();
  if (LOCATION_VARIABLE.test(name)) return "location";
  if (OPAQUE_VARIABLE.test(name)) return "opaque";
  return "value";
}

/**
 * A write cmdlet inside a script block or subexpression (`… | ForEach-Object { Set-Content … }`):
 * the Windows write scan reads targets only at statement heads, so it never checks this one.
 */
export function windowsHiddenWrite(command: string) {
  const { pieces } = powershellSegments(maskSingleQuotes(command));
  return pieces.some(({ tokens }) =>
    commandPositions(tokens).some(({ index, name }) => index > 0 && powershellWriter.test(name)),
  );
}

/**
 * A call whose target the text scan cannot read. `& "D:\tools\gradle.bat"` names a literal
 * program as plainly as `D:\tools\gradle.bat` does, so only an interpolating double-quoted
 * target (`$`, a backtick, `$(…)`) counts; single-quoted text never expands. Dot-sourcing keeps
 * the card: it can redefine what later names in the same shell mean.
 */
function dynamicCall(masked: string) {
  for (const match of masked.matchAll(DYNAMIC_CALL)) {
    const quote = match[2];
    if (match[1] !== "&" || (quote !== '"' && quote !== "'")) return true;
    const start = (match.index ?? 0) + match[0].length;
    const end = masked.indexOf(quote, start);
    // An unclosed or doubled (escaped) quote is not a plain literal.
    if (end < 0 || masked[end + 1] === quote) return true;
    if (quote === '"' && /[$`]/.test(masked.slice(start, end))) return true;
  }
  return false;
}

/** The first `=` of a token outside double-quoted text (single quotes arrive blanked). */
function unquotedEquals(token: string) {
  let quoted = false;
  for (let index = 0; index < token.length; index++) {
    const char = token[index];
    if (quoted && char === "`") index++;
    else if (char === '"') quoted = !quoted;
    else if (char === "=" && !quoted) return index;
  }
  return -1;
}

/** Whether a location variable in this statement piece is only shown, not used or stored. */
function locationShown(tokens: readonly string[], index: number, at: number, head: string) {
  if (!/^["$]/.test(tokens[0] ?? "") && !PRINTER.test(head)) return false;
  const assignment = tokens.findIndex((token) => ASSIGNMENT.test(token));
  if (assignment >= 0 && index > assignment) return false;
  // `$x=$env:Y` in one token stores it; `$env:X='y'` assigns to it, which is fine. An `=` inside
  // printed text (`echo "JAVA_HOME=$env:JAVA_HOME"`) is part of the text, not an assignment.
  const equals = unquotedEquals(tokens[index] ?? "");
  return equals < 0 || equals > at;
}

/** Whether a scanned write's variables can only be values, never its target. */
function writeValuesOnly(tokens: readonly string[]) {
  return tokens.every(
    (token, at) =>
      at === 0 || !token.includes("$") || /^-(?:value|inputobject)$/i.test(tokens[at - 1] ?? ""),
  );
}

/**
 * Whether a command's variables keep it from YOLO. A variable is fine when it holds a plain value
 * (`$n * 2`, `$_.Name`, `$PSVersionTable`) or an environment value that is only shown. It keeps
 * the card when it can run code (`& $x`, a method that is not a plain computation), stands for a
 * location (`$env:APPDATA\x`, `cd $x`, `Get-ChildItem $env:TEMP`, stored in a variable or piped
 * on), or feeds a command that changes something (`Expand-Archive a.zip $d`, `Set-Content $p x`).
 * Deletes are the delete scan's, which runs on every command first.
 */
export function windowsOpaqueVariables(command: string, options: { staticPwd?: boolean } = {}) {
  let masked = maskSingleQuotes(command);
  if (!masked.includes("$")) return false;
  // When the command cannot change directory or assign PWD, standalone `$PWD` / `${PWD}` path
  // references equal the verified initial `cwd`; `$HOME` and `$env:USERPROFILE` never qualify.
  if (options.staticPwd)
    masked = masked.replace(/(?:\$\{pwd\}|\$pwd)(?=[\\/"'\s;|)]|$)/gi, "C:\\__pibot_pwd__");
  if (!masked.includes("$")) return false;
  if (DYNAMIC_NAME.test(command) || dynamicCall(masked) || SPLAT.test(masked)) return true;
  if (DYNAMIC_MEMBER.test(command)) return true;
  if (VARIABLE_PATH.test(masked) || ENV_PROVIDER.test(masked) || MEMBER_ASSIGNMENT.test(masked))
    return true;
  for (const match of masked.matchAll(METHOD_CALL))
    if (!PURE_METHOD.has((match[1] ?? "").toLowerCase())) return true;
  for (const match of masked.matchAll(STATIC_MEMBER)) {
    const call = match[2];
    if (call && (call !== "(" || !PURE_TYPE.test((match[1] ?? "").toLowerCase()))) return true;
  }
  const { pieces, unclosed } = powershellSegments(masked);
  if (unclosed) return true;
  let locationFlows = false;
  for (const { tokens, separator } of pieces) {
    const continues = separator === "|" || separator === "&";
    if (!continues) locationFlows = false;
    if (!tokens.length) continue;
    // `$env:Path = "D:\jdk\bin;" + $env:Path` reads the variable only to extend it.
    if (!continues && powershellEnvAssignment(tokens)) continue;
    const positions = commandPositions(tokens);
    const head = positions[0]?.name ?? "";
    if (locationFlows && !FORMAT_TAIL.test(head)) return true;
    if (!tokens.some((token) => token.includes("$"))) continue;
    for (const { index, name } of positions) {
      if (SHELL.test(name) || CHANGE_ALIAS.test(name) || DIRECTORY_CHANGE.test(name)) return true;
      const write = powershellWriter.test(name);
      if (!write && !(CHANGE_VERB.test(name) && !PURE_COMMAND.test(name))) continue;
      if (index > 0 || !write || !writeValuesOnly(tokens)) return true;
    }
    const redirect = tokens.findIndex((token) => REDIRECT.test(token));
    if (
      redirect >= 0 &&
      tokens.slice(redirect).some((token) => token.includes("$") && !/\$null$/i.test(token))
    )
      return true;
    for (const [index, token] of tokens.entries())
      for (const match of token.matchAll(VARIABLE)) {
        const kind = variableKind(match[1], match[2]);
        if (kind === "opaque") return true;
        if (kind !== "location") continue;
        if (!locationShown(tokens, index, match.index, head)) return true;
        locationFlows = true;
      }
  }
  return false;
}
