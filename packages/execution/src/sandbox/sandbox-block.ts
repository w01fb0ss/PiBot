import { existsSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { SandboxRuntimeConfig } from "@anthropic-ai/sandbox-runtime";
// The SDK's own tables (pinned 0.0.81): naming them twice would let the two drift apart.
import {
  DANGEROUS_FILES,
  DEPENDENCY_DIRECTORIES,
  getDangerousDirectories,
} from "@anthropic-ai/sandbox-runtime/dist/sandbox/sandbox-utils.js";
import { within } from "../core/paths.ts";
import type { SandboxBlock, SandboxBlockItem, SandboxBlockKind } from "../core/types.ts";
import { refusedProcessTool } from "./process-inspection.ts";
import { isPiBotTempNamespace } from "./sandbox-temp-items.ts";
import { violationItems } from "./sandbox-violations.ts";

const MAX_ITEMS = 8;
const OWN_DESCRIPTOR = /^\/(?:dev\/(?:fd\/\d+|stdin|stdout|stderr)|proc\/(?:self|\d+)\/fd\/\d+)$/;
const CHROMIUM_SINGLETON = /^Singleton(?:Socket|Lock|Cookie)$/;
/** Commands that launch Chromium / Electron (which abort with SIGTRAP=133 on Seatbelt mach-register). */
const CHROMIUM_COMMAND =
  /\b(?:electron|remotion|chromium|playwright|puppeteer)\b|Chrome(?: for Testing)?\.app|Electron\.app/i;
const dangerousFiles = new Set<string>(DANGEROUS_FILES);
const dangerousDirectories = getDangerousDirectories();
const dependencyDirectories = new Set<string>(DEPENDENCY_DIRECTORIES);

/** Output may name a path that was never created; canonicalize its deepest existing ancestor. */
function canonical(path: string) {
  let existing = path;
  const rest: string[] = [];
  while (!existsSync(existing)) {
    const parent = dirname(existing);
    if (parent === existing) return path;
    rest.unshift(basename(existing));
    existing = parent;
  }
  try {
    return join(realpathSync(existing), ...rest);
  } catch {
    return path;
  }
}

const GLOB = /[*?[\]{}]/;
/** Literal grant/deny roots only; glob entries are SRT-anchored rules handled by mandatoryRule. */
function literalPaths(entries: unknown): string[] {
  if (!Array.isArray(entries)) return [];
  return entries.flatMap((entry) => {
    if (typeof entry === "string") return GLOB.test(entry) ? [] : [entry];
    if (!entry || typeof entry !== "object" || !("path" in entry) || typeof entry.path !== "string")
      return [];
    const literal = "literal" in entry && entry.literal === true;
    return literal || !GLOB.test(entry.path) ? [entry.path] : [];
  });
}

/** A rule SRT applies beneath the command's directory regardless of the write grant. */
function mandatoryRule(
  path: string,
  cwd: string,
): { kind: SandboxBlockKind; rule: string } | undefined {
  if (!within(cwd, path)) return undefined;
  const segments = relative(cwd, path).split(sep).filter(Boolean);
  // Protected names inside a dependency folder are writable.
  let inDependency = false;
  for (const [index, segment] of segments.entries()) {
    const rest = segments.slice(index).join("/");
    if (segment === ".git" && /^\.git\/(?:hooks(?:\/|$)|config$)/.test(rest))
      return {
        kind: "git_resource",
        rule: rest.startsWith(".git/hooks") ? ".git/hooks" : ".git/config",
      };
    const directory = dangerousDirectories.find(
      (name) => rest === name || rest.startsWith(`${name}/`),
    );
    if (directory && !inDependency) return { kind: "protected_name", rule: directory };
    if (dependencyDirectories.has(segment)) inDependency = true;
  }
  const last = segments.at(-1);
  return last && dangerousFiles.has(last) && !inDependency
    ? { kind: "protected_name", rule: last }
    : undefined;
}

function classifyPath(
  path: string,
  cwd: string,
  allowWrite: readonly string[],
  denyWrite: readonly string[],
  platform?: NodeJS.Platform,
  profileCwd = cwd,
  tempRoots: readonly string[] = [],
): SandboxBlockItem | undefined {
  // Seatbelt's mandatory literal .git/hooks rule also pins its parent against creation.
  if (platform === "darwin" && path === join(profileCwd, ".git"))
    return { kind: "git_resource", rule: ".git/hooks", target: path };
  const mandatory = mandatoryRule(path, cwd);
  if (mandatory) return { ...mandatory, target: path };
  if (denyWrite.some((root) => within(root, path)))
    return {
      kind: path.split(sep).includes(".git") ? "git_resource" : "protected_path",
      rule: "explicit_deny",
      target: path,
    };
  if (!allowWrite.some((root) => within(root, path))) {
    // Pi Bot's own temp folders sit in the system temp folder (pibot-a<uid> holds every external
    // agent's private TMPDIR, pibot-run-/pibot-job-/office-convert- every command's and every
    // conversion's). This command's own folder is
    // in allowWrite above; anything else there belongs to other runs, so opening it on a card would
    // hand them over. Never a path to allow, only one plain rule.
    if (
      tempRoots.some(
        (root) =>
          within(root, path) &&
          path !== root &&
          isPiBotTempNamespace(relative(root, path).split(sep)[0] ?? ""),
      )
    )
      return { kind: "other", rule: "shared_temp", target: "sandbox" };
    // A file straight in the system temp folder (Apple's diff writes /tmp//diff.XXXXXXXX whatever
    // TMPDIR says), that folder itself, or a nonexistent subfolder / Chromium SingletonSocket
    // under it (/tmp/.org.chromium.Chromium.XXXXXX/SingletonSocket). As a write target the only
    // existing root a card could open is the whole shared folder, where other runs keep their
    // private temp folders; so it is never named as a path to allow, only as one plain rule. The
    // target is a placeholder the chat hides.
    if (
      tempRoots.some((root) => {
        if (path === root || dirname(path) === root) return true;
        if (!within(root, path)) return false;
        const first = relative(root, path).split(sep)[0] ?? "";
        return (
          !!first && (!existsSync(join(root, first)) || CHROMIUM_SINGLETON.test(basename(path)))
        );
      })
    )
      return { kind: "other", rule: "system_temp", target: "sandbox" };
    return { kind: "outside_workplace_write", rule: "write_root", target: path };
  }
  // Writable and no deny rule: an ordinary permission error, not the sandbox.
  return undefined;
}

/**
 * Only paths that match this call's own deny rules count: a denial message alone may be a real
 * file permission problem, and calling that a sandbox block would invite a needless bypass.
 * `violations` are the sandbox's own reports: they need no such match, and the strong
 * ones (protected reads, keychain, refused hosts) count even when the command exited 0.
 */
export function classifySandboxBlock(input: {
  candidates: readonly string[];
  signals?: readonly {
    kind: "network" | "system_service" | "local_service" | "other";
    rule: string;
    target: string;
  }[];
  violations?: readonly string[];
  /** Loopback ports a local service answers on, for the port-only Seatbelt socket reports. */
  listening?: ReadonlySet<number>;
  /** Credential tools that ran without the user's login (credential-tools.ts); always strong. */
  credentials?: readonly SandboxBlockItem[];
  /** Process tools that cannot see outside the sandbox (process-inspection.ts); always strong. */
  processes?: readonly SandboxBlockItem[];
  /** The user's and the Bot's homes, for `~/…` names of credential stores. */
  homes?: readonly string[];
  /** Exit 0: only strong violation evidence is a block; output hints are not collected then. */
  succeeded?: boolean;
  /** Command exit code when known (133 = 128 + SIGTRAP on POSIX shells). */
  exitCode?: number | null;
  /** Completed external-agent turns can ignore the repeated login-keychain metadata probe. */
  quietLoginKeychainMetadata?: boolean;
  command?: string;
  cwd: string;
  profileCwd?: string;
  config: SandboxRuntimeConfig;
  platform?: NodeJS.Platform;
}): SandboxBlock | undefined {
  const cwd = canonical(input.cwd);
  const allowWrite = literalPaths(input.config.filesystem?.allowWrite).map(canonical);
  const denyWrite = literalPaths(input.config.filesystem?.denyWrite).map(canonical);
  // The real paths of /tmp and the OS temp folder (/private/tmp, /private/var/folders/…/T).
  const tempRoots =
    (input.platform ?? process.platform) === "win32"
      ? []
      : [...new Set(["/tmp", tmpdir()].map(canonical))];
  const items: SandboxBlockItem[] = [];
  const seen = new Set<string>();
  const push = (item: SandboxBlockItem) => {
    if (items.length >= MAX_ITEMS || seen.has(`${item.kind}\0${item.target}`)) return;
    seen.add(`${item.kind}\0${item.target}`);
    items.push(item);
  };
  for (const item of input.credentials ?? []) push(item);
  for (const item of input.processes ?? []) push(item);
  if (input.violations?.length) {
    const found = violationItems(input.violations, {
      homes: [...new Set((input.homes ?? []).map(canonical))],
      denyRead: literalPaths(input.config.filesystem?.denyRead).map(canonical),
      tempRoots,
      platform: input.platform ?? process.platform,
      ...(input.quietLoginKeychainMetadata ? { quietLoginKeychainMetadata: true } : {}),
      classifyWrite: (path) =>
        classifyPath(
          canonical(path),
          cwd,
          allowWrite,
          denyWrite,
          input.platform,
          input.profileCwd,
          tempRoots,
        ),
      ...(input.listening ? { listening: input.listening } : {}),
    });
    // Reads first: a missing login explains the rest of a failure better than a cache write.
    const order = (kind: SandboxBlockKind) => (kind.endsWith("_read") ? 0 : 1);
    for (const { item, strong } of found.sort((a, b) => order(a.item.kind) - order(b.item.kind)))
      if (strong || !input.succeeded) push(item);
  }
  if (input.succeeded) return items.length ? { kinds: kindsOf(items), items } : undefined;
  for (const candidate of input.candidates) {
    // `~` in output is the Bot's own HOME, not a path this call can attribute reliably.
    if (candidate.startsWith("~/")) continue;
    // The command's own descriptor (`diff <(…)` reads /dev/fd/11) is never what was refused, and
    // canonicalizing it here would resolve this process's descriptor instead. Apple's diff copies
    // such an operand to /tmp//diff.XXXXXXXX whatever TMPDIR says and then names the operand in
    // the error, so on macOS it stands for that system temp write; elsewhere it names nothing.
    if (OWN_DESCRIPTOR.test(candidate)) {
      if ((input.platform ?? process.platform) === "darwin")
        push({ kind: "other", rule: "system_temp", target: "sandbox" });
      continue;
    }
    const path = canonical(isAbsolute(candidate) ? resolve(candidate) : resolve(cwd, candidate));
    const refused = refusedProcessTool(path, input.platform ?? process.platform);
    if (refused) {
      push(refused);
      continue;
    }
    const item = classifyPath(
      path,
      cwd,
      allowWrite,
      denyWrite,
      input.platform,
      input.profileCwd,
      tempRoots,
    );
    if (item) push(item);
  }
  // Path-less signals come from fixed patterns of a command that failed inside the sandbox.
  // mach-register is a macOS Seatbelt rule: on Linux the same Chromium crash text ("No usable
  // sandbox", SIGTRAP) has another cause, and naming Mach ports there would mislead the person.
  for (const signal of input.signals ?? [])
    if (signal.rule !== "mach_register" || input.platform === "darwin") push(signal);
  // The macOS pasteboard service is not reachable from the sandbox and its tools print nothing.
  const pasteboard = /(?:^|[|;&(]\s*)(?:\S*\/)?(pbcopy|pbpaste)(?=\s|$)/.exec(
    input.command ?? "",
  )?.[1];
  if (input.platform === "darwin" && pasteboard)
    push({ kind: "system_service", rule: "pasteboard", target: pasteboard });
  // Electron / Chromium abort with SIGTRAP (bash exit 133 = 128 + 5) when Seatbelt denies
  // mach-register; macOS may fold duplicate kernel reports so catch the crash signature too.
  if (
    input.platform === "darwin" &&
    input.exitCode === 133 &&
    CHROMIUM_COMMAND.test(input.command ?? "")
  )
    push({ kind: "system_service", rule: "mach_register", target: "sandbox" });
  if (!items.length) return undefined;
  return { kinds: kindsOf(items), items };
}

/**
 * A write into a temp folder shared with other runs (the system temp folder or Pi Bot's own temp
 * namespaces). It is never turned into a path a card opens: the only root to open would be the
 * shared folder itself.
 */
export function isSharedTempItem(item: SandboxBlockItem) {
  return item.rule === "system_temp" || item.rule === "shared_temp";
}

const kindsOf = (items: readonly SandboxBlockItem[]) => [
  ...new Set(items.map((item) => item.kind)),
];
