import { realpath, stat } from "node:fs/promises";
import { isAbsolute, relative } from "node:path";
import { type BrowserRules, RpcError, RpcErrorCodes } from "@pibot/browser-contract/full";

async function realRoots(roots: readonly string[]) {
  return (await Promise.all(roots.map((root) => realpath(root).catch(() => null)))).filter(
    (root): root is string => root !== null,
  );
}

const within = (roots: readonly string[], real: string) =>
  roots.some((root) => {
    const rel = relative(root, real);
    return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
  });

/**
 * The files a page may receive: each must resolve inside the run's read roots and outside the
 * sensitive roots read_file refuses too. Both browsers (the Bot browser and the user's own,
 * through the extension) take only these resolved paths.
 */
export async function uploadPaths(
  paths: readonly string[],
  rules: Pick<BrowserRules, "readRoots" | "blockedReadRoots">,
) {
  const allowed = await realRoots(rules.readRoots);
  const blocked = await realRoots(rules.blockedReadRoots ?? []);
  const files: string[] = [];
  for (const path of paths) {
    let real: string;
    try {
      real = await realpath(path);
      if (!(await stat(real)).isFile()) throw new Error("not_file");
    } catch {
      throw new RpcError(RpcErrorCodes.invalidParams, "browser_upload_not_found");
    }
    // Symlinks resolve first, so a link inside a root cannot reach a file outside it.
    if (!within(allowed, real) || within(blocked, real))
      throw new RpcError(RpcErrorCodes.invalidParams, "browser_upload_outside_roots");
    files.push(real);
  }
  return files;
}
