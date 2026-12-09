import { basename, dirname } from "node:path";
import type { SandboxBlockItem } from "../core/types.ts";

/**
 * Programs that answer "which processes are running / which hold this file". Some of them cannot
 * see the rest of the computer from inside the command sandbox, and their "nothing found" reads
 * like a real answer that a Bot then trusts before deleting or stopping something.
 *
 * - Linux: bubblewrap gives every command its own PID namespace and /proc, so all of these see
 *   only the sandbox's own processes, silently (exit 0, or 1 for "no match").
 * - macOS: ps and top are set-uid programs the sandbox refuses to start, and killall's process
 *   sysctl is refused; a pipeline (`ps aux | grep node`) hides that. pgrep and pkill ask sysmond,
 *   whose refusal Seatbelt reports itself (sandbox-violations.ts). lsof and fuser are not listed:
 *   measured 2026-12-06 through this layer they list the user's other processes (661 pids in vs 656
 *   outside) and find a file another process holds open; only their metadata probes of files in
 *   protected locations are refused, and those are dropped as noise in sandbox-violations.ts.
 * - Windows: commands never run in this sandbox (approval-gated direct runs), so process tools see
 *   everything and nothing is reported.
 */
const BLIND: Partial<Record<NodeJS.Platform, ReadonlySet<string>>> = {
  linux: new Set(["ps", "pgrep", "pkill", "pidof", "killall", "top", "htop", "lsof", "fuser"]),
  darwin: new Set(["ps", "top", "killall"]),
};
const NAMES = "ps|pgrep|pkill|pidof|killall|top|htop|lsof|fuser";
/** At a command position, optionally after a path and the usual prefix wrappers. */
const INVOKED = new RegExp(
  String.raw`(?:^|[|;&(\n` +
    "`" +
    String.raw`]|\$\()\s*(?:(?:sudo|env|nice|nohup|time|command|exec|xargs|watch|timeout)\s+(?:-\S+\s+(?:\d+\s+)?)*(?:\d+[smhd]?\s+)?)*(?:\S*\/)?(${NAMES})(?=[\s|;&)]|$)`,
  "g",
);
/**
 * A program as scripts pass argv: a quoted absolute path anywhere (`'/usr/sbin/lsof'`), or a bare
 * quoted name as a list element (`['ps', '-A']`), so `grep 'top' notes.txt` is not one.
 */
const QUOTED = new RegExp(
  String.raw`["']\/[\w./-]*\/(${NAMES})["']|[[(,]\s*["'](${NAMES})["']\s*[,\])]`,
  "g",
);
/** Where the system keeps the macOS set-uid process tools a refused start names. */
const SYSTEM_BIN = new Set(["/bin", "/usr/bin", "/usr/sbin"]);

export const PROCESS_LIST_RULE = "process_list";

function item(program: string): SandboxBlockItem {
  return { kind: "other", rule: PROCESS_LIST_RULE, target: program };
}

/** Process tools this sandboxed command runs that cannot see the processes outside it. */
export function processInspectionItems(
  command: string,
  platform: NodeJS.Platform,
): SandboxBlockItem[] {
  const blind = BLIND[platform];
  if (!blind) return [];
  const found = new Set<string>();
  for (const pattern of [INVOKED, QUOTED])
    for (const match of command.matchAll(pattern)) {
      const name = match[1] ?? match[2];
      if (name && blind.has(name)) found.add(name);
    }
  return [...found].slice(0, 3).map(item);
}

/**
 * The shell's "/bin/ps: Operation not permitted" names the program, which the output-hint path
 * would otherwise offer as a folder to make writable.
 */
export function refusedProcessTool(
  path: string,
  platform: NodeJS.Platform,
): SandboxBlockItem | undefined {
  const name = basename(path);
  return platform === "darwin" && SYSTEM_BIN.has(dirname(path)) && BLIND.darwin?.has(name)
    ? item(name)
    : undefined;
}
