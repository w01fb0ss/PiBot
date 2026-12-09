import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { posix, win32 } from "node:path";
import { commandEnvironment } from "./environment.ts";

/** Preview a dependency without ever launching it or importing shell configuration. */
export async function hasCommandOnPath(
  program: string,
  options: {
    platform: NodeJS.Platform;
    env: Readonly<NodeJS.ProcessEnv>;
    userHome: string;
    tempDir: string;
    resourcesDir?: string;
  },
  signal: AbortSignal,
): Promise<boolean> {
  signal.throwIfAborted();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(program)) return false;
  const windows = options.platform === "win32";
  const path = windows ? win32 : posix;
  const env = commandEnvironment(
    options.platform,
    options.env,
    options.userHome,
    options.tempDir,
    [],
    options.resourcesDir,
    options.userHome,
  );
  const extensions = windows ? (env.PATHEXT ?? "").split(";").filter(Boolean) : [""];
  const names =
    windows && extensions.some((ext) => program.toUpperCase().endsWith(ext))
      ? [program]
      : extensions.map((ext) => program + ext);
  for (const entry of (env.PATH ?? "").split(path.delimiter)) {
    if (!path.isAbsolute(entry)) continue;
    for (const name of names) {
      signal.throwIfAborted();
      const candidate = path.join(entry, name);
      try {
        if (!(await stat(candidate)).isFile()) continue;
        await access(candidate, windows ? constants.F_OK : constants.X_OK);
        signal.throwIfAborted();
        return true;
      } catch {
        // A missing or inaccessible candidate is not an available executable.
        signal.throwIfAborted();
      }
    }
  }
  return false;
}
