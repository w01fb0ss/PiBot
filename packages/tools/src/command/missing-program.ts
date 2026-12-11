/*
 * Recognising "this program is not installed" from command output.
 *
 * Shell messages are localized: Chinese Windows PowerShell says 「无法将“x”项识别为 cmdlet…」 and
 * exits 1, so an English-only match never fired there. The Windows command wrapper in
 * packages/execution prints every PowerShell error as its message plus
 * `CategoryInfo: ObjectNotFound: (x:String) [], CommandNotFoundException` and
 * `FullyQualifiedErrorId: CommandNotFoundException`; those two lines are built from enum and
 * type names, so they read the same in every display language and carry the program name.
 * The message patterns stay as a fallback for output that did not pass through that wrapper.
 */

const DETECT = new RegExp(
  [
    "CommandNotFoundException",
    "command not found",
    "not recognized as the name of a cmdlet",
    // cmd.exe (reachable as `cmd /c …` inside PowerShell), English and Chinese.
    "is not recognized as an internal or external command",
    "不是内部或外部命令",
    // Chinese PowerShell; kept for output that skipped the wrapper's CategoryInfo line.
    "识别为 cmdlet",
  ].join("|"),
  "i",
);

// Debian/Ubuntu `/bin/sh` (`dash`), BusyBox `ash`, and POSIX `sh` report
// `<shell>: [<line>: ]<program>: not found` rather than `command not found`.
const POSIX_SH_NOT_FOUND =
  /^[ \t]*(?:(?:[^\s:]*[\\/])?(?:sh|dash|ash|ksh|mksh)|[^\s:]+\.sh):[ \t]+(?:\d+:[ \t]+)?(?:"([^"\r\n]+)"|'([^'\r\n]+)'|((?!\d+:)[^\s:]+)): not found[ \t]*\r?$/im;

// Each captures the program name; the language-independent CategoryInfo line goes first.
const NAME_PATTERNS = [
  // Anchor to `ObjectNotFound:` so Windows paths containing parentheses (e.g. `Program Files (x86)`) stay whole.
  /ObjectNotFound:\s*\(([^\r\n]+?):String\)\s*\[[^\]\r\n]*\],\s*CommandNotFoundException/g,
  // Fallback when a fragment omits the `ObjectNotFound:` prefix.
  /\(([^()\r\n]+):String\)\s*\[[^\]\r\n]*\],\s*CommandNotFoundException/g,
  /The term '([^'\r\n]+)' is not recognized/gi,
  /无法将\s*[“"'‘]([^”"'’\r\n]+)[”"'’]\s*项识别/g,
  /^[ \t]*'([^'\r\n]+)' (?:is not recognized as an internal or external command|不是内部或外部命令)/gim,
  // zsh: "zsh: command not found: x". Before bash's form, which would read "zsh" as the name.
  /command not found:[ \t]+(?:"([^"\r\n]+)"|'([^'\r\n]+)'|(\S+))/gi,
  // bash: "bash: x: command not found", "bash: line 1: x: command not found", "bash: -c: line 1: x: command not found"
  /^[ \t]*(?:[^\s:]+:[ \t]+)?(?:-c:[ \t]+)?(?:line \d+:[ \t]+)?(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s:]+)): command not found/gim,
  new RegExp(POSIX_SH_NOT_FOUND.source, "gim"),
];

export function looksLikeMissingProgram(
  output: string,
  exitCode: number | null,
  platform: "darwin" | "linux" | "win32",
): boolean {
  // 9009 is cmd.exe's own "not found" status; on other platforms it means nothing in particular.
  return (
    exitCode === 127 ||
    (platform === "win32" && exitCode === 9009) ||
    DETECT.test(output) ||
    POSIX_SH_NOT_FOUND.test(output)
  );
}

/**
 * The missing program's bare name, in the form the skill lookup accepts (no folder, no
 * Windows executable extension), or undefined when the output names none we can trust.
 */
export function missingProgramFromOutput(output: string): string | undefined {
  for (const pattern of NAME_PATTERNS) {
    for (const match of output.matchAll(pattern)) {
      const raw = match[1] ?? match[2] ?? match[3];
      if (!raw) continue;
      const cleaned = raw
        .trim()
        .replace(/^["'`‘“]+|["'`’”]+$/g, "")
        .trim();
      const base = (cleaned.split(/[/\\]/).at(-1) ?? "").replace(/\.(?:exe|cmd|bat|com|ps1)$/i, "");
      if (/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(base)) return base;
    }
  }
  return undefined;
}
