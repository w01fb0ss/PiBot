import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { EXTENSION_TRUSTED_INPUT_VERSION, extensionVersionAtLeast } from "@pibot/browser-contract";

type Versions = Partial<Record<string, string>>;

/**
 * The extension version each browser last said hello with. Kept apart from the "seen" file so
 * an older Pi Bot reading that file is unaffected. It answers one question: when a browser
 * whose extension predates the debugger permission stops connecting, Chrome and Edge have most
 * likely disabled the updated extension until the user accepts that permission.
 */
export async function extensionVersions(dataDir: string, logger: { warn(message: string): void }) {
  const path = join(dataDir, "background-runtime", "browser-extension-versions.json");
  const versions: Versions = await readFile(path, "utf8").then(
    (value) => {
      const parsed: unknown = JSON.parse(value);
      const out: Versions = {};
      if (parsed && typeof parsed === "object")
        for (const [browser, version] of Object.entries(parsed))
          if (typeof version === "string" && /^\d+(?:\.\d+){0,3}$/.test(version))
            out[browser] = version;
      return out;
    },
    // Missing or unreadable: nothing is known about earlier versions.
    () => ({}),
  );
  return {
    remember(browser: string, version: string) {
      if (versions[browser] === version) return;
      versions[browser] = version;
      void writeFile(path, JSON.stringify(versions), { mode: 0o600 }).catch(() =>
        logger.warn(
          JSON.stringify({ module: "browser-extension", event: "versions_write_failed" }),
        ),
      );
    },
    /** A Chromium browser's extension last connected without the debugger permission. */
    awaitingPermission() {
      return Object.entries(versions).some(
        ([browser, version]) =>
          browser !== "firefox" &&
          !extensionVersionAtLeast(version, EXTENSION_TRUSTED_INPUT_VERSION),
      );
    },
  };
}
