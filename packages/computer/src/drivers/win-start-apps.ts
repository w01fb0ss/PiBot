import { execFile } from "node:child_process";
import { windowsPackagedAppId } from "../core/windows-app-id.ts";

/*
 * The names the Start menu shows for packaged apps. Cua names a packaged app by its package's
 * manifest DisplayName ("Windows 计算器", "Windows Calculator") while the Start menu, and so the
 * user and the model, call it by the app's own name ("计算器", "Calculator"); a model that used the
 * Start-menu name was refused as "identity could not be confirmed". Windows answers this itself
 * (Get-StartApps), keyed by the AppUserModelID, so a name is only ever attached to the AUMID the
 * OS gave it — never matched by a file name or a path another installation could also use.
 *
 * The query runs in a child PowerShell like the other host queries of this driver (process paths,
 * frame hosts), so it never blocks the Electron main thread.
 */

const QUERY_TIMEOUT_MS = 8000;
// The Start menu changes when an app is installed or removed; a miss only means the Cua name is
// used, so a few minutes is fresh enough.
const CACHE_MS = 5 * 60_000;
const EMPTY_RETRY_MS = 60_000;
const MAX_APPS = 4000;

/**
 * Both fields as Base64 of their UTF-8 bytes: on a Chinese (code page 936) system a redirected
 * PowerShell writes in the OEM code page and the names would arrive garbled.
 */
const SCRIPT = [
  "$ErrorActionPreference='SilentlyContinue'",
  "$u=[Text.Encoding]::UTF8",
  "foreach ($a in Get-StartApps) {",
  "  if ($a.AppID -and $a.Name) { [Convert]::ToBase64String($u.GetBytes([string]$a.AppID)) + ' ' + [Convert]::ToBase64String($u.GetBytes([string]$a.Name)) }",
  "}",
].join("\n");

export function parseStartApps(stdout: string): Map<string, string> {
  const names = new Map<string, string>();
  for (const line of stdout.split(/\r?\n/)) {
    const match = /^([A-Za-z0-9+/=]{4,1024}) ([A-Za-z0-9+/=]{4,1024})$/.exec(line.trim());
    if (!match) continue;
    const appId = Buffer.from(match[1] as string, "base64").toString("utf8");
    const name = Buffer.from(match[2] as string, "base64")
      .toString("utf8")
      .trim();
    // Only packaged apps: their AppID is the OS identity the installed rows already carry.
    const aumid = windowsPackagedAppId(appId);
    if (!aumid || !name || name.length > 200 || /[\p{Cc}]/u.test(name)) continue;
    if (!names.has(aumid)) names.set(aumid, name);
    if (names.size >= MAX_APPS) break;
  }
  return names;
}

export type StartAppsQuery = (signal?: AbortSignal) => Promise<string>;

const powershellQuery: StartAppsQuery = (signal) =>
  new Promise((resolve) => {
    const encoded = Buffer.from(SCRIPT, "utf16le").toString("base64");
    execFile(
      "powershell.exe",
      ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
      { timeout: QUERY_TIMEOUT_MS, windowsHide: true, signal, maxBuffer: 4 * 1024 * 1024 },
      // A failed query (no StartLayout module on Server editions, a slow shell) only means the
      // Cua names are used; it never names an app wrongly.
      (_error, stdout) => resolve(typeof stdout === "string" ? stdout : ""),
    );
  });

/** AUMID (lower case) → Start-menu name, cached; empty where Windows does not answer. */
export function createWindowsStartApps(query: StartAppsQuery = powershellQuery) {
  let cached: { at: number; names: Promise<Map<string, string>> } | undefined;
  let known: Map<string, string> | undefined;
  return function startNames(): Promise<Map<string, string>> {
    if (cached && Date.now() - cached.at < CACHE_MS) return cached.names;
    // Not tied to one caller's signal: the answer is shared, and the query has its own timeout.
    const names = query().then(parseStartApps);
    const entry = { at: Date.now(), names };
    cached = entry;
    void names.then((found) => {
      if (found.size) known = found;
      // An empty answer is kept only briefly: the shell may simply not have been ready, but asking
      // again on every lookup would start PowerShell each time where Get-StartApps does not exist.
      else if (cached === entry) entry.at = Date.now() - CACHE_MS + EMPTY_RETRY_MS;
    });
    // A refresh does not make the caller wait when an earlier answer exists.
    return known ? Promise.resolve(known) : names;
  };
}
