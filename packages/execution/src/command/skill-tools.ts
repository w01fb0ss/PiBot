import { join } from "node:path";
import { ExecError, type RunCommandOptions } from "../core/types.ts";
import { SKILL_NODE_DOMAINS, SKILL_PYTHON_DOMAINS } from "./skill-python.ts";

/**
 * Command-line programs a skill needs, installed by Pi Bot after a person confirmed the exact
 * package and version. Each lives in its own folder under the data directory; nothing is written
 * to global npm, ~/.local/bin or any other user or system location.
 */
export type SkillToolInstall = NonNullable<RunCommandOptions["skillToolInstall"]>;

/** Many CLIs fetch their real binary from a GitHub release in a postinstall step. */
const GITHUB_RELEASE_DOMAINS = [
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
] as const;

export function skillToolDirectory(dataDir: string, toolId: string) {
  if (!/^[a-f0-9]{16}$/.test(toolId)) throw new ExecError("invalid_input");
  return join(dataDir, "tools", toolId);
}

/** npm (`--prefix …/bin` on Windows) and uv (`UV_TOOL_BIN_DIR`) both put launchers here. */
export function skillToolBinDirectory(dataDir: string, toolId: string) {
  return join(skillToolDirectory(dataDir, toolId), "bin");
}

export function skillToolDomains(manager: SkillToolInstall["manager"]): string[] {
  return manager === "npm"
    ? [...SKILL_NODE_DOMAINS, ...GITHUB_RELEASE_DOMAINS]
    : [...SKILL_PYTHON_DOMAINS];
}

export function skillToolPaths(dataDir: string, install: SkillToolInstall) {
  if (install.manager === "uv" && !/^\d+\.\d+\.\d+$/.test(install.uvVersion ?? ""))
    throw new ExecError("invalid_input");
  const tool = skillToolDirectory(dataDir, install.toolId);
  return {
    tool,
    bin: join(tool, "bin"),
    python: join(dataDir, "runtimes", "python"),
    cache: join(dataDir, "runtimes", "uv-cache"),
    uv: join(dataDir, "runtimes", "uv", install.uvVersion ?? "none"),
  };
}

/** npm writes only its own folder; uv may also add a managed Python and fill its cache. */
export function skillToolWriteRoots(paths: ReturnType<typeof skillToolPaths>, manager: string) {
  if (manager === "npm") return [paths.tool];
  if (manager === "uv") return [paths.tool, paths.python, paths.cache];
  throw new ExecError("invalid_input");
}
