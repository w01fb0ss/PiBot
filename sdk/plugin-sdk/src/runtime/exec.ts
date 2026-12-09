// Generic runner and temp-file helpers for pinned plugin binaries.
// Spawns without a shell, rebuilds a minimal environment with proxy forwarding, bounds stdout,
// discards stderr, enforces timeout and tears down the entire process group on abort.
import { spawn } from "node:child_process";
import { lstat, mkdir, readFile, realpath, unlink } from "node:fs/promises";
import { join, win32 } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { type InstalledPinnedBinary, isPathWithin } from "./install.ts";

const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_STDOUT = 1024 * 1024;
const KILL_GRACE_MS = 3_000;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const WINDOWS_PASSTHROUGH = [
  "SystemRoot",
  "windir",
  "SystemDrive",
  "USERPROFILE",
  "LOCALAPPDATA",
  "APPDATA",
  "PATHEXT",
  "COMSPEC",
] as const;

const PROXY_VARS = ["HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY", "NO_PROXY"] as const;

export const pinnedTempDir = (stateDir: string) => join(stateDir, "tmp");
export const pinnedConfigDir = (stateDir: string) => join(stateDir, "config");

export function buildPinnedBinaryEnvironment(options: {
  platform: NodeJS.Platform;
  stateDir: string;
  extraEnv?: Readonly<Record<string, string>>;
  includeUnixSbin?: boolean;
  sourceEnv?: NodeJS.ProcessEnv;
}): NodeJS.ProcessEnv {
  const sourceEnv = options.sourceEnv ?? process.env;
  const env: NodeJS.ProcessEnv = { ...options.extraEnv };
  for (const name of PROXY_VARS) {
    const value = sourceEnv[name] ?? sourceEnv[name.toLowerCase()];
    if (value) {
      env[name] = value;
      if (options.platform !== "win32") env[name.toLowerCase()] = value;
    }
  }
  if (options.platform === "win32") {
    const keys = new Map(Object.keys(sourceEnv).map((k) => [k.toUpperCase(), k]));
    for (const name of WINDOWS_PASSTHROUGH) {
      const value = sourceEnv[name] ?? sourceEnv[keys.get(name.toUpperCase()) ?? name];
      if (value) env[name] = value;
    }
    const root = env.SystemRoot ?? env.windir;
    if (root) env.PATH = [win32.join(root, "System32"), root].join(";");
    env.TEMP = pinnedTempDir(options.stateDir);
    env.TMP = pinnedTempDir(options.stateDir);
  } else {
    if (sourceEnv.HOME) env.HOME = sourceEnv.HOME;
    env.PATH = options.includeUnixSbin ? "/usr/bin:/bin:/usr/sbin:/sbin" : "/usr/bin:/bin";
    env.TMPDIR = pinnedTempDir(options.stateDir);
  }
  return env;
}

async function ensurePrivateDir(path: string) {
  await mkdir(path, { recursive: true, mode: 0o700 });
  const info = await lstat(path);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("runtime_state_changed");
}

export interface PinnedRunResult {
  exitCode: number | null;
  stdout: string;
  timedOut: boolean;
  overflow: boolean;
}

/** Runs a verified pinned binary directly without a shell inside its private state folder. */
export async function runPinnedBinary(options: {
  installed: InstalledPinnedBinary;
  args: readonly string[];
  platform: NodeJS.Platform;
  signal: AbortSignal;
  extraEnv?: Readonly<Record<string, string>>;
  includeUnixSbin?: boolean;
  timeoutMs?: number;
  maxStdoutBytes?: number;
  sourceEnv?: NodeJS.ProcessEnv;
}): Promise<PinnedRunResult> {
  const root = await realpath(options.installed.runtimeRoot);
  const binary = await realpath(options.installed.binary);
  if (!isPathWithin(root, binary, options.platform)) throw new Error("install_changed");
  await ensurePrivateDir(options.installed.stateDir);
  await ensurePrivateDir(pinnedConfigDir(options.installed.stateDir));
  await ensurePrivateDir(pinnedTempDir(options.installed.stateDir));

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxStdout = options.maxStdoutBytes ?? DEFAULT_MAX_STDOUT;
  const bounded = AbortSignal.any([options.signal, AbortSignal.timeout(timeoutMs)]);
  bounded.throwIfAborted();

  const child = spawn(binary, [...options.args], {
    cwd: options.installed.stateDir,
    env: buildPinnedBinaryEnvironment({
      platform: options.platform,
      stateDir: options.installed.stateDir,
      extraEnv: options.extraEnv,
      includeUnixSbin: options.includeUnixSbin,
      sourceEnv: options.sourceEnv,
    }),
    detached: options.platform !== "win32",
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });

  const chunks: Buffer[] = [];
  let size = 0;
  let overflow = false;
  let killTimer: ReturnType<typeof setTimeout> | undefined;
  const kill = (name: NodeJS.Signals) => {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
    try {
      if (options.platform === "win32") child.kill(name);
      else process.kill(-child.pid, name);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    }
  };
  const stop = () => {
    kill("SIGTERM");
    killTimer ??= setTimeout(() => kill("SIGKILL"), KILL_GRACE_MS);
  };
  child.stdout.on("data", (chunk: Buffer) => {
    size += chunk.length;
    if (size > maxStdout) {
      overflow = true;
      stop();
      return;
    }
    chunks.push(chunk);
  });
  // Discard stderr so terminal art, local paths or notices never reach the model or logs.
  child.stderr.resume();
  bounded.addEventListener("abort", stop, { once: true });

  try {
    const exitCode = await new Promise<number | null>((resolve, reject) => {
      child.once("error", () => reject(new Error("runtime_spawn_failed")));
      child.once("close", (code) => resolve(code));
    });
    options.signal.throwIfAborted();
    return {
      exitCode,
      stdout: Buffer.concat(chunks, Math.min(size, maxStdout)).toString("utf8"),
      timedOut: bounded.aborted,
      overflow,
    };
  } finally {
    bounded.removeEventListener("abort", stop);
    clearTimeout(killTimer);
    child.stdout.destroy();
    child.stderr.destroy();
  }
}

/** Validates that a file lives inside `<stateDir>/tmp`, is a regular <= maxBytes file, and has PNG magic bytes. */
export async function readVerifiedTempPng(options: {
  filePath: unknown;
  stateDir: string;
  platform: NodeJS.Platform;
  signal: AbortSignal;
  maxBytes?: number;
}): Promise<{ path: string; base64: string } | undefined> {
  const maxBytes = options.maxBytes ?? 1024 * 1024;
  if (
    typeof options.filePath !== "string" ||
    !options.filePath.trim() ||
    options.filePath.length > 4096
  )
    return undefined;
  const tmpRoot = await realpath(pinnedTempDir(options.stateDir)).catch(() => undefined);
  if (!tmpRoot) return undefined;
  const info = await lstat(options.filePath).catch(() => undefined);
  if (!info?.isFile() || info.isSymbolicLink() || info.size <= 0 || info.size > maxBytes)
    return undefined;
  const realFile = await realpath(options.filePath).catch(() => undefined);
  if (!realFile || !isPathWithin(tmpRoot, realFile, options.platform)) return undefined;
  const bytes = await readFile(realFile, { signal: options.signal });
  if (bytes.length < PNG_MAGIC.length || bytes.length > maxBytes) return undefined;
  if (!bytes.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) return undefined;
  return { path: realFile, base64: bytes.toString("base64") };
}

/** Best-effort deletion of a verified temporary file inside the plugin's state temp directory. */
export async function removeTempFile(filePath: string): Promise<void> {
  await unlink(filePath).catch(() => undefined);
}

/** Abortable delay helper so plugin modules stay free of direct Node timer imports. */
export async function delay(ms: number, signal: AbortSignal): Promise<void> {
  await sleep(ms, undefined, { signal });
}
