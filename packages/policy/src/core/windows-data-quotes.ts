// Quoted text another program only stores, prints or searches (a commit message, echoed text)
// is not a command. Owner 2026-12-05: Windows delete hints judge the program actually run, so
// `git commit -m "del old"` no longer reads as a delete.

/** A flag whose value is a message or a search pattern, never something run. */
const TEXT_FLAG =
  /^(?:-m|--message|-t|--title|-b|--body|--notes|--subject|[-–-―](?:message|pattern|simplematch))$/i;
/** Programs whose quoted arguments are text to print or search for. */
const TEXT_PROGRAM =
  /^(?:echo|write-(?:host|output|error|warning|verbose|information)|findstr|grep|rg|select-string|sls)$/i;
/** Text sent into a shell or an evaluator runs after all, so nothing is masked then. */
const PIPE_TO_SHELL = /\|\s*(?:cmd|powershell|pwsh|bash|sh|zsh|wsl|iex|invoke-expression)\b/i;
const SEPARATOR = /[;&|\r\n]/;

/** End of the quoted text that opens at `start`, or -1 when it never closes. */
function quoteEnd(command: string, start: number) {
  const quote = command[start];
  for (let index = start + 1; index < command.length; index++) {
    const char = command[index];
    if (quote === '"' && (char === "`" || char === "\\")) {
      index++;
      continue;
    }
    if (char !== quote) continue;
    // PowerShell writes a single quote inside single quotes by doubling it.
    if (quote === "'" && command[index + 1] === "'") {
      index++;
      continue;
    }
    return index;
  }
  return -1;
}

/**
 * The command with data-only quoted text blanked out (same length, so offsets and matched text
 * stay those of the original). Everything that could run stays: unquoted words, quotes after
 * `cmd /c`, `-Command`, `=` (git aliases, config values), ssh and any program not listed above.
 * An unclosed quote leaves the rest unmasked.
 */
export function maskWindowsDataQuotes(command: string): string {
  if (PIPE_TO_SHELL.test(command)) return command;
  const out = command.split("");
  let pieceStart = 0;
  for (let index = 0; index < command.length; index++) {
    const char = command[index] ?? "";
    if (SEPARATOR.test(char)) {
      pieceStart = index + 1;
      continue;
    }
    if (char !== '"' && char !== "'") continue;
    const end = quoteEnd(command, index);
    if (end < 0) break;
    const before = command.slice(pieceStart, index);
    const tokens = before.trim().split(/\s+/).filter(Boolean);
    const program = (tokens[0] ?? "").replace(/^@/, "").replace(/\.exe$/i, "");
    // `--message="…"` names its flag right before the quote; any other `=` stays unmasked.
    const flag = /\s$/.test(before) ? tokens.at(-1) : tokens.at(-1)?.replace(/[=:]$/, "");
    const data =
      (tokens.length > 1 && !!flag && TEXT_FLAG.test(flag) && /(?:\s|[=:])$/.test(before)) ||
      (tokens.length > 0 && TEXT_PROGRAM.test(program) && /\s$/.test(before));
    if (data) for (let at = index; at <= end; at++) out[at] = " ";
    index = end;
  }
  return out.join("");
}
