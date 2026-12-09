// Recognize the one assignment shape build commands use to point at a toolchain on Windows.

const TARGET = /^\$(?:env:([\p{L}\p{N}_]+)|\{env:([\p{L}\p{N}_]+)\})\s*\+?=\s*(.+)$/iu;
/** A literal (no interpolation) or the same environment variable read back. */
const OPERAND =
  /^\s*(?:"[^"$`]*"(?!")|'[^']*'(?!')|\$env:([\p{L}\p{N}_]+)(?![\p{L}\p{N}_:.\\/[(])|\$\{env:([\p{L}\p{N}_]+)\})/iu;

/**
 * `$env:JAVA_HOME = "D:\jdk"`, `$env:Path = "D:\jdk\bin;" + $env:Path` and `$env:Path += ";D:\x"`.
 * Setting a variable of this PowerShell session from literals changes no file and runs nothing;
 * it can only change which program a later bare name finds, which a plain path such as
 * `D:\x\tool.exe` could run just the same. Anything else on the right (another variable, a
 * subexpression, a method call, `"$env:A\bin"`) stays outside this shape, so it keeps its card.
 * Single-quoted text may arrive blanked by the caller; it is literal either way.
 */
export function powershellEnvAssignment(tokens: readonly string[]): boolean {
  const match = TARGET.exec(tokens.join(" "));
  if (!match) return false;
  const name = (match[1] ?? match[2] ?? "").toLowerCase();
  let rest = match[3] ?? "";
  for (;;) {
    const operand = OPERAND.exec(rest);
    if (!operand) return false;
    const variable = operand[1] ?? operand[2];
    if (variable !== undefined && variable.toLowerCase() !== name) return false;
    rest = rest.slice(operand[0].length);
    if (!rest.trim()) return true;
    const plus = /^\s*\+/.exec(rest);
    if (!plus) return false;
    rest = rest.slice(plus[0].length);
  }
}
