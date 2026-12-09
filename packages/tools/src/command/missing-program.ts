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

// Each captures the program name; the language-independent CategoryInfo line goes first.
const NAME_PATTERNS = [
  // Greedy up to the last `:String)` so a full path with a drive colon stays whole.
  /\(([^()\r\n]+):String\)\s*\[[^\]\r\n]*\],\s*CommandNotFoundException/,
  /The term '([^'\r\n]+)' is not recognized/i,
  /无法将\s*[“"'‘]([^”"'’\r\n]+)[”"'’]\s*项识别/,
  /^'([^'\r\n]+)' (?:is not recognized as an internal or external command|不是内部或外部命令)/im,
  // zsh: "zsh: command not found: x". Before bash's form, which would read "zsh" as the name.
  /command not found:[ \t]+(\S+)/i,
  // bash: "bash: x: command not found", "bash: line 1: x: command not found"
  /^(?:[^\s:]+:[ \t]+)?(?:line \d+:[ \t]+)?([^\s:]+): command not found/im,
];

export function looksLikeMissingProgram(
  output: string,
  exitCode: number | null,
  platform: "darwin" | "linux" | "win32",
): boolean {
  // 9009 is cmd.exe's own "not found" status; on other platforms it means nothing in particular.
  return exitCode === 127 || (platform === "win32" && exitCode === 9009) || DETECT.test(output);
}

/**
 * The missing program's bare name, in the form the skill lookup accepts (no folder, no
 * Windows executable extension), or undefined when the output names none we can trust.
 */
export function missingProgramFromOutput(output: string): string | undefined {
  for (const pattern of NAME_PATTERNS) {
    const raw = pattern.exec(output)?.[1];
    if (!raw) continue;
    const base = (raw.trim().split(/[/\\]/).at(-1) ?? "").replace(
      /\.(?:exe|cmd|bat|com|ps1)$/i,
      "",
    );
    if (/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(base)) return base;
  }
  return undefined;
}
