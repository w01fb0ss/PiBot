import { constants } from "node:fs";
import { access, readdir } from "node:fs/promises";
import { join } from "node:path";

/** Where a reinstall comes from; the page lists every platform's installer. */
export const INSTALLER_PAGE_URL = "https://pibot.space/";

/**
 * Packaged files the background service cannot start without, relative to resources/.
 * Issue #47: an interrupted Windows update left resources\wasm, plugins and licenses out; the
 * service then restarted every 1.5 s and the brain crashed three times before the app quit, with
 * nothing telling the person that reinstalling fixes it.
 */
export async function missingInstallFiles(resourcesDir: string, platform: NodeJS.Platform) {
  const files = [
    join("bin", platform === "win32" ? "rg.exe" : "rg"),
    join("wasm", "web-tree-sitter.wasm"),
    join("wasm", "tree-sitter-bash.wasm"),
  ];
  const missing = (
    await Promise.all(
      files.map((file) =>
        access(join(resourcesDir, file), constants.R_OK).then(
          () => undefined,
          () => file,
        ),
      ),
    )
  ).filter((file): file is string => file !== undefined);
  const plugins = await readdir(join(resourcesDir, "plugins"), { withFileTypes: true }).then(
    (entries) => entries.some((entry) => entry.isDirectory()),
    () => false,
  );
  if (!plugins) missing.push("plugins");
  return missing;
}
