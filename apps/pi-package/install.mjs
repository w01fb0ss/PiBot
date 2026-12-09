// Downloads and installs the Pi Bot desktop app for `pi install npm:pibot-desktop`.
//
// Run by npm as this package's `postinstall` (pi installs npm packages with a plain
// `npm install`), and imported by the extension for `/pibot` when the app is missing, e.g.
// after a package manager that skips install scripts. Plain Node, no dependencies: it runs
// before pi loads anything, on whatever Node pi was installed with.
//
// It only talks to https://pibot.space: the release manifest, the update feed that lists each
// installer's SHA-512 and size, and the installer itself. Nothing about this computer, pi or
// its sessions is sent. An installed Pi Bot is never replaced.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  accessSync,
  chmodSync,
  constants,
  copyFileSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const ORIGIN = "https://pibot.space";
const DOWNLOADS = `${ORIGIN}/downloads/`;
const APP_NAME = "Pi Bot";
const PACKAGE_DIR = dirname(fileURLToPath(import.meta.url));
/** Where the install script leaves its outcome for the extension to report at the next pi start. */
export const STATUS_FILE = join(PACKAGE_DIR, ".install-status.json");

class InstallError extends Error {
  /** @param {string} code @param {Record<string, string>} [detail] */
  constructor(code, detail = {}) {
    super(code);
    this.code = code;
    this.detail = detail;
  }
}

/** @param {string} command @param {string[]} args @param {{ timeout?: number }} [options] */
function run(command, args, options = {}) {
  return new Promise((resolve) => {
    let stdout = "";
    let child;
    try {
      child = spawn(command, args, { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    } catch {
      resolve({ code: -1, stdout: "" });
      return;
    }
    const timer = setTimeout(() => child.kill(), options.timeout ?? 60_000);
    child.stdout?.on("data", (chunk) => {
      stdout += chunk;
    });
    child.on("error", () => {
      clearTimeout(timer);
      resolve({ code: -1, stdout });
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, stdout });
    });
  });
}

function home() {
  return process.env.HOME || homedir();
}

/** The macOS build this machine should run; x64 Node under Rosetta still gets the arm64 app. */
async function macArch() {
  if (process.arch === "arm64") return "arm64";
  const translated = await run("sysctl", ["-n", "sysctl.proc_translated"]);
  return translated.stdout.trim() === "1" ? "arm64" : "x64";
}

/** Where an installed Pi Bot lives, if anywhere. */
export async function findInstalled() {
  if (process.platform === "darwin") {
    for (const dir of ["/Applications", join(home(), "Applications")]) {
      const path = join(dir, `${APP_NAME}.app`);
      if (existsSync(path)) return path;
    }
    const found = await run("mdfind", ["kMDItemCFBundleIdentifier == 'app.pibot.desktop'"], {
      timeout: 10_000,
    });
    return found.stdout.split("\n").find((line) => line.endsWith(".app")) || undefined;
  }
  if (process.platform === "win32") {
    const roots = [
      process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Programs"),
      process.env.ProgramFiles,
      process.env["ProgramFiles(x86)"],
    ].filter(Boolean);
    for (const root of roots) {
      const path = join(root, APP_NAME, `${APP_NAME}.exe`);
      if (existsSync(path)) return path;
    }
    // Installed to a folder the person picked: the app registers pibot:// on first start.
    const registered = await run("reg", ["query", "HKCU\\Software\\Classes\\pibot"], {
      timeout: 10_000,
    });
    return registered.code === 0 ? "registered" : undefined;
  }
  if (process.platform === "linux") {
    for (const path of [
      join(home(), "Applications", "Pi-Bot.AppImage"),
      join("/opt", APP_NAME, "pi-bot"),
      "/usr/bin/pi-bot",
    ]) {
      if (existsSync(path)) return path;
    }
    const handler = await run("xdg-mime", ["query", "default", "x-scheme-handler/pibot"], {
      timeout: 10_000,
    });
    return handler.code === 0 && handler.stdout.trim() ? "registered" : undefined;
  }
  return undefined;
}

/** @param {string} url @param {AbortSignal} signal */
async function fetchText(url, signal) {
  const response = await fetch(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
  });
  if (!response.ok) throw new InstallError("server", { status: String(response.status) });
  return response.text();
}

/**
 * The installer to fetch for this system: its URL from the release manifest and its SHA-512 and
 * size from the update feed the app's own updater trusts.
 * @param {AbortSignal} signal
 */
async function resolveRelease(signal) {
  let key;
  let feed;
  if (process.platform === "darwin") {
    key = `darwin-${await macArch()}`;
    feed = "latest-mac.yml";
  } else if (process.platform === "win32") {
    key = "win32-x64";
    feed = "latest.yml";
  } else if (process.platform === "linux" && process.arch === "x64") {
    key = "linux-x64";
    feed = "latest-linux.yml";
  } else {
    throw new InstallError("unsupported");
  }
  let manifest;
  try {
    manifest = JSON.parse(await fetchText(`${ORIGIN}/updates/stable.json`, signal));
  } catch (error) {
    if (error instanceof InstallError) throw error;
    throw new InstallError(signal.aborted ? "aborted" : "network");
  }
  const url = manifest?.downloads?.[key];
  const version = typeof manifest?.version === "string" ? manifest.version : "";
  if (typeof url !== "string" || !url.startsWith(DOWNLOADS) || !/^\d+\.\d+\.\d+$/.test(version))
    throw new InstallError("server", { status: "manifest" });
  const yml = await fetchText(`${ORIGIN}/updates/${feed}`, signal).catch((error) => {
    throw error instanceof InstallError ? error : new InstallError("network");
  });
  for (const match of yml.matchAll(/-\s+url:\s*(\S+)\s+sha512:\s*(\S+)\s+size:\s*(\d+)/g)) {
    if (match[1] === url) return { url, version, sha512: match[2], size: Number(match[3]) };
  }
  throw new InstallError("server", { status: "feed" });
}

/**
 * @param {{ url: string, sha512: string, size: number }} release
 * @param {string} dest
 * @param {AbortSignal} signal
 * @param {(done: number, total: number) => void} onProgress
 */
async function download(release, dest, signal, onProgress) {
  // A stalled connection aborts after a minute without data; a slow one may take as long as it needs.
  const idle = new AbortController();
  let timer = setTimeout(() => idle.abort(), 60_000);
  const both = AbortSignal.any([signal, idle.signal]);
  try {
    const response = await fetch(release.url, { signal: both });
    if (!response.ok || !response.body)
      throw new InstallError("server", { status: String(response.status) });
    if (!response.url.startsWith(DOWNLOADS))
      throw new InstallError("server", { status: "redirect" });
    const hash = createHash("sha512");
    let done = 0;
    const meter = new Transform({
      transform(chunk, _encoding, callback) {
        clearTimeout(timer);
        timer = setTimeout(() => idle.abort(), 60_000);
        done += chunk.length;
        if (done > release.size) {
          callback(new InstallError("corrupt"));
          return;
        }
        hash.update(chunk);
        onProgress(done, release.size);
        callback(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(response.body), meter, createWriteStream(dest), {
      signal: both,
    });
    if (done !== release.size || hash.digest("base64") !== release.sha512)
      throw new InstallError("corrupt");
  } catch (error) {
    if (error instanceof InstallError) throw error;
    if (signal.aborted) throw new InstallError("aborted");
    throw new InstallError("network");
  } finally {
    clearTimeout(timer);
  }
}

/** @param {string} path */
function writable(path) {
  try {
    accessSync(path, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/** @param {string} dmg @param {string} work */
async function installMac(dmg, work) {
  const mount = join(work, "mount");
  mkdirSync(mount);
  const attached = await run(
    "hdiutil",
    ["attach", "-nobrowse", "-readonly", "-noautoopen", "-mountpoint", mount, dmg],
    { timeout: 120_000 },
  );
  if (attached.code !== 0) throw new InstallError("install");
  try {
    const app = readdirSync(mount).find((name) => name.endsWith(".app"));
    if (!app) throw new InstallError("install");
    // /Applications for an administrator; otherwise the person's own Applications folder.
    const dir = writable("/Applications") ? "/Applications" : join(home(), "Applications");
    mkdirSync(dir, { recursive: true });
    const target = join(dir, `${APP_NAME}.app`);
    if (existsSync(target)) return target;
    const staged = join(dir, `.${APP_NAME}.app.partial`);
    rmSync(staged, { recursive: true, force: true });
    const copied = await run("ditto", [join(mount, app), staged], { timeout: 600_000 });
    if (copied.code !== 0) {
      rmSync(staged, { recursive: true, force: true });
      throw new InstallError("install");
    }
    renameSync(staged, target);
    return target;
  } finally {
    await run("hdiutil", ["detach", mount, "-force"], { timeout: 60_000 });
  }
}

/** @param {string} exe */
async function installWindows(exe) {
  // The assisted installer's silent mode installs for this user only, without elevation.
  const result = await run(exe, ["/S"], { timeout: 600_000 });
  if (result.code !== 0 || !process.env.LOCALAPPDATA) throw new InstallError("install");
  const target = join(process.env.LOCALAPPDATA, "Programs", APP_NAME, `${APP_NAME}.exe`);
  if (!existsSync(target)) throw new InstallError("install");
  return target;
}

/** Desktop entries quote Exec arguments and escape these characters inside the quotes. */
function desktopQuote(path) {
  return `"${path.replace(/[\\"`$]/g, (char) => `\\${char}`)}"`;
}

/** @param {string} appImage @param {string} version */
async function installLinux(appImage, version) {
  // Ubuntu 24.04+ stops AppImages from using Chromium's sandbox; the .deb ships the profile it needs.
  try {
    if (
      readFileSync("/proc/sys/kernel/apparmor_restrict_unprivileged_userns", "utf8").trim() === "1"
    )
      throw new InstallError("needs_deb", {
        url: `${DOWNLOADS}${version}/PiBot-${version}-linux-amd64.deb`,
      });
  } catch (error) {
    if (error instanceof InstallError) throw error;
    // No such setting on this kernel: AppImages run normally.
  }
  const dir = join(home(), "Applications");
  mkdirSync(dir, { recursive: true });
  const target = join(dir, "Pi-Bot.AppImage");
  if (existsSync(target)) return target;
  const staged = `${target}.partial`;
  copyFileSync(appImage, staged);
  chmodSync(staged, 0o755);
  renameSync(staged, target);
  // A menu entry that also claims pibot://, so /pibot and sign-in links reach the app. The name
  // matches the one Electron registers for this executable.
  const apps = join(process.env.XDG_DATA_HOME || join(home(), ".local", "share"), "applications");
  mkdirSync(apps, { recursive: true });
  writeFileSync(
    join(apps, "pi-bot.desktop"),
    [
      "[Desktop Entry]",
      "Type=Application",
      `Name=${APP_NAME}`,
      `Exec=${desktopQuote(target)} %U`,
      "Terminal=false",
      "Categories=Utility;Development;",
      "MimeType=x-scheme-handler/pibot;",
      "",
    ].join("\n"),
  );
  await run("xdg-mime", ["default", "pi-bot.desktop", "x-scheme-handler/pibot"]);
  await run("update-desktop-database", [apps]);
  return target;
}

/** @param {string} path */
export function launch(path) {
  if (path === "registered") return;
  const [command, args] =
    process.platform === "darwin" ? ["open", [path]] : [path, /** @type {string[]} */ ([])];
  try {
    spawn(command, args, { detached: true, stdio: "ignore", windowsHide: false }).unref();
  } catch {
    // Installed but not started: /pibot or the app menu opens it.
  }
}

/**
 * Installs Pi Bot unless it is already on this computer.
 * @param {{ signal?: AbortSignal, onProgress?: (done: number, total: number) => void, open?: boolean }} [options]
 * @returns {Promise<{ state: "installed" | "already", path: string, version?: string }>}
 */
export async function installPiBot(options = {}) {
  const signal = options.signal ?? new AbortController().signal;
  const existing = await findInstalled();
  if (existing) return { state: "already", path: existing };
  const release = await resolveRelease(signal);
  const work = mkdtempSync(join(tmpdir(), "pibot-install-"));
  try {
    const file = join(work, release.url.slice(release.url.lastIndexOf("/") + 1));
    await download(release, file, signal, options.onProgress ?? (() => {}));
    const path =
      process.platform === "darwin"
        ? await installMac(file, work)
        : process.platform === "win32"
          ? await installWindows(file)
          : await installLinux(file, release.version);
    if (options.open !== false) launch(path);
    return { state: "installed", path, version: release.version };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** @param {unknown} error */
export function failureOf(error) {
  return error instanceof InstallError
    ? { code: error.code, detail: error.detail }
    : { code: "install", detail: {} };
}

/** @param {Record<string, unknown>} status */
export function writeStatus(status) {
  try {
    writeFileSync(STATUS_FILE, `${JSON.stringify({ ...status, at: new Date().toISOString() })}\n`);
  } catch {
    // Read-only package folder: the extension then simply offers the install at the next start.
  }
}

export function readStatus() {
  try {
    return JSON.parse(readFileSync(STATUS_FILE, "utf8"));
  } catch {
    return undefined;
  }
}

/**
 * npm runs this file as `postinstall`. Inside this repository (a workspace package, not under
 * node_modules), in CI, or with PIBOT_DESKTOP_NO_APP=1 it does nothing. A failure never fails
 * `pi install`: the extension reports it at the next pi start and /pibot can retry.
 */
async function postinstall() {
  if (!PACKAGE_DIR.split(sep).includes("node_modules")) return;
  if (process.env.CI || process.env.PIBOT_DESKTOP_NO_APP === "1") {
    writeStatus({ state: "skipped" });
    return;
  }
  let shown = -1;
  try {
    const result = await installPiBot({
      onProgress(done, total) {
        const percent = Math.floor((done / total) * 10) * 10;
        if (percent === shown) return;
        shown = percent;
        process.stderr.write(`Pi Bot: downloading ${percent}%\n`);
      },
    });
    writeStatus({ ...result, reported: false });
  } catch (error) {
    writeStatus({ state: "failed", ...failureOf(error), reported: false });
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await postinstall();
