// Prove packaged app identities using the host’s actual system package store.
import { win32 } from "node:path";
import { windowsPackagedAppId } from "../core/windows-app-id.ts";

interface WindowsAppIdentity {
  name: string;
  launchPath?: string | null;
}

/*
 * One canonical Windows app id for every side: installed rows, running rows, grants, launch and
 * name resolution all go through `windowsAppId(app, apps)`.
 *
 * Why: Cua names an installed packaged app by its AUMID (`shell:appsFolder\Family!App`) but a
 * running one by the process image (`...\WindowsApps\<PackageFullName>\...\Notepad.exe`). Comparing
 * the two spellings for equality made a granted, just-launched Notepad "not running". A running
 * packaged process is mapped to its AUMID only when that is provable: the image lives in the
 * system package store and exactly one installed app of that package family exists. Anything else
 * keeps the exe basename (desktop apps, unchanged), which never matches an AUMID grant, so an
 * unproven process stays unsupported instead of borrowing another app's grant.
 */

// Only the host's Program Files package store. A lookalike `WindowsApps` folder elsewhere (user-writable drives) is not accepted.
const STORE_IMAGE = /^([^\\]+)\\(?:[^\\]+\\)*[^\\]+\.exe$/i;
// PackageFullName = Name_Version_Architecture_ResourceId_PublisherId (ResourceId may be empty).
const PACKAGE_FULL_NAME =
  /^([A-Za-z0-9][A-Za-z0-9.-]{0,49})_\d+(?:\.\d+){3}_[A-Za-z0-9]+_[A-Za-z0-9.-]*_([a-z0-9]{13})$/i;

/** The executable of a launch path / command line (Cua quotes paths containing spaces). */
function executablePath(launchPath: string): string {
  const quoted = /^"([^"]+)"/.exec(launchPath);
  return quoted?.[1] ?? launchPath;
}
export function packageFamilyOfImage(imagePath: string, programFiles?: string): string | undefined {
  if (!programFiles || !/^[a-z]:[\\/]/i.test(programFiles)) return undefined;
  const storeRoot = win32.join(programFiles, "WindowsApps") + win32.sep;
  const image = win32.normalize(executablePath(imagePath));
  if (!image.toLowerCase().startsWith(storeRoot.toLowerCase())) return undefined;
  const store = STORE_IMAGE.exec(image.slice(storeRoot.length));
  const parts = store?.[1] ? PACKAGE_FULL_NAME.exec(store[1]) : null;
  return parts ? `${parts[1]}_${parts[2]}`.toLowerCase() : undefined;
}

/**
 * The AUMID of a process Windows would not name (a frame-hosted UWP app), proven by the
 * installed rows of the same Cua list — the frame-styled process itself is not in that list, so
 * only the AppsFolder rows can name it. A package with several apps, or one not
 * installed, proves nothing and keeps the caller on "unsupported" instead of borrowing another
 * app's grant.
 */
export function packagedAppIdForImage(
  imagePath: string,
  apps: readonly WindowsAppIdentity[],
  programFiles?: string,
): string | undefined {
  const family = packageFamilyOfImage(imagePath, programFiles);
  if (!family) return undefined;
  const ids = packagedFamilyApps(apps, family);
  return ids.size === 1 ? [...ids][0] : undefined;
}
function packagedFamilyApps(apps: readonly WindowsAppIdentity[], family: string): Set<string> {
  const ids = new Set<string>();
  for (const app of apps) {
    const id = app.launchPath ? windowsPackagedAppId(app.launchPath) : undefined;
    if (id?.startsWith(`${family}!`)) ids.add(id);
  }
  return ids;
}

/**
 * `apps` is the same Cua list the row came from; without it a running packaged process cannot be
 * proven and keeps its exe basename.
 */
export function windowsAppId(
  app: WindowsAppIdentity,
  apps: readonly WindowsAppIdentity[] = [],
  programFiles?: string,
): string {
  if (!app.launchPath) return app.name;
  const packaged = windowsPackagedAppId(app.launchPath);
  if (packaged) return packaged;
  const family = packageFamilyOfImage(app.launchPath, programFiles);
  if (family) {
    const candidates = packagedFamilyApps(apps, family);
    // A package with several apps (or none installed) cannot say which one this process is.
    if (candidates.size === 1) return candidates.values().next().value as string;
  }
  return win32.basename(app.launchPath).toLowerCase();
}

/** Exe-name grants cannot distinguish two installations with the same basename. */
export function uniqueWindowsApps<T extends WindowsAppIdentity>(
  apps: readonly T[],
  programFiles?: string,
): T[] {
  const paths = new Map<string, Set<string>>();
  const packaged = new Set<string>();
  for (const app of apps) {
    if (!app.launchPath) continue;
    const id = windowsAppId(app, apps, programFiles).toLowerCase();
    // An AUMID is the OS identity itself: its installed row and its running process share it
    // although their paths differ, so path uniqueness only applies to exe-basename ids.
    if (windowsPackagedAppId(id) === id) packaged.add(id);
    const known = paths.get(id) ?? new Set<string>();
    known.add(win32.normalize(app.launchPath).toLowerCase());
    paths.set(id, known);
  }
  return apps.filter((app) => {
    if (!app.launchPath) return false;
    const id = windowsAppId(app, apps, programFiles).toLowerCase();
    return packaged.has(id) || paths.get(id)?.size === 1;
  });
}

export function windowsLaunchPath(
  id: string,
  apps: readonly WindowsAppIdentity[],
  programFiles?: string,
): string | undefined {
  const wanted = id.toLowerCase();
  const rows = uniqueWindowsApps(apps, programFiles).filter(
    (app) => windowsAppId(app, apps, programFiles).toLowerCase() === wanted,
  );
  // A packaged app is launched through its AppsFolder activation, never its store executable.
  return (
    (
      rows.find((app) => app.launchPath && windowsPackagedAppId(app.launchPath) === wanted) ??
      rows[0]
    )?.launchPath ?? undefined
  );
}

function isPackagedNotepadAlias(name: string, launch: string): boolean {
  // Windows localizes the display name; bind aliases to the OS-provided AppUserModelID,
  // not a filename or display name that another installation could also use.
  return (
    windowsPackagedAppId(launch) === "microsoft.windowsnotepad_8wekyb3d8bbwe!app" &&
    (name === "notepad" || name === "notepad.exe")
  );
}

/*
 * English names of inbox apps, for a model that says "Calculator" on a Chinese Windows. Each is
 * bound to one AUMID whose package family carries Microsoft's publisher id (8wekyb3d8bbwe /
 * cw5n1h2txyewy): only a package Microsoft signed can have that family, so no other app can take
 * the alias. An alias only resolves when the OS list actually has that AUMID installed.
 */
const INBOX_ALIASES: Readonly<Record<string, string>> = {
  calculator: "microsoft.windowscalculator_8wekyb3d8bbwe!app",
  paint: "microsoft.paint_8wekyb3d8bbwe!app",
  photos: "microsoft.windows.photos_8wekyb3d8bbwe!app",
  terminal: "microsoft.windowsterminal_8wekyb3d8bbwe!app",
  "snipping tool": "microsoft.screensketch_8wekyb3d8bbwe!app",
  clock: "microsoft.windowsalarms_8wekyb3d8bbwe!app",
  camera: "microsoft.windowscamera_8wekyb3d8bbwe!app",
  "microsoft store": "microsoft.windowsstore_8wekyb3d8bbwe!app",
  "sticky notes": "microsoft.microsoftstickynotes_8wekyb3d8bbwe!app",
  "media player": "microsoft.zunemusic_8wekyb3d8bbwe!microsoft.zunemusic",
  settings: "windows.immersivecontrolpanel_cw5n1h2txyewy!microsoft.windows.immersivecontrolpanel",
};

/** Case, width and spacing do not make a different app name. */
export function appNameKey(name: string): string {
  return name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * The names a packaged app is known by: Cua's (the package's manifest name), the Start menu's,
 * and both without the "Windows " / "Microsoft " brand prefix the package name usually carries
 * ("Windows 计算器" → "计算器", "Windows Calculator" → "calculator").
 */
function packagedNames(app: WindowsAppIdentity, startName: string | undefined): Set<string> {
  const names = new Set<string>();
  for (const raw of [app.name, startName]) {
    if (!raw) continue;
    const key = appNameKey(raw);
    if (!key) continue;
    names.add(key);
    const bare = key.replace(/^(?:windows|microsoft) /, "");
    if (bare && bare !== key) names.add(bare);
  }
  return names;
}

/**
 * The OS identity a name the model used stands for. Accepted: the exact app name, the exe name, the
 * Start-menu name, the name without its brand prefix, an inbox app's English name, the AUMID itself
 * and its package family name — all case-insensitive. Every candidate comes from the OS list; a
 * name two apps share answers nothing (the caller then asks instead of guessing).
 */
export function resolveWindowsAppName(
  name: string,
  apps: WindowsAppIdentity[],
  programFiles?: string,
  startNames: ReadonlyMap<string, string> = new Map(),
): string | undefined {
  const requested = appNameKey(name);
  const absolute = win32.isAbsolute(name);
  const asId = windowsPackagedAppId(name.trim());
  const family = /^[A-Za-z0-9][A-Za-z0-9.-]{0,139}_[A-Za-z0-9]{1,64}$/.test(name.trim())
    ? name.trim().toLowerCase()
    : undefined;
  const alias = INBOX_ALIASES[requested];
  const matches = new Set<string>();
  for (const app of uniqueWindowsApps(apps, programFiles)) {
    const launch = app.launchPath;
    if (!launch) continue;
    const id = windowsAppId(app, apps, programFiles).toLowerCase();
    if (absolute) {
      const executable = win32.basename(launch).toLowerCase();
      if (
        executable.endsWith(".exe") &&
        win32.isAbsolute(launch) &&
        win32.normalize(name).toLowerCase() === win32.normalize(launch).toLowerCase()
      )
        matches.add(id);
      continue;
    }
    const executable = win32.basename(launch).toLowerCase();
    const byExe =
      executable.endsWith(".exe") &&
      (requested === executable || requested === executable.slice(0, -4));
    if (windowsPackagedAppId(id) === id) {
      // A running packaged process row (store image path) shares its app's AUMID, so its exe
      // name counts like any other spelling of that one app.
      if (
        byExe ||
        id === asId ||
        (family !== undefined && id.startsWith(`${family}!`)) ||
        id === alias ||
        packagedNames(app, startNames.get(id)).has(requested) ||
        isPackagedNotepadAlias(requested, launch)
      )
        matches.add(id);
      continue;
    }
    if (byExe || (executable.endsWith(".exe") && requested === appNameKey(app.name)))
      matches.add(id);
  }
  // Rows already unique per id (uniqueWindowsApps); the installed and running rows of one packaged
  // app agree on its AUMID instead of counting as two candidates.
  return matches.size === 1 ? matches.values().next().value : undefined;
}
