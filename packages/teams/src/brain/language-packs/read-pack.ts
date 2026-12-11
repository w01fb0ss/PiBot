import { createHash } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import {
  type CapabilityContext,
  canonicalPath,
  containsPath,
  createReadPathBoundary,
  expandHome,
  type FileIdentity,
  fileIdentity,
  matchesFileIdentity,
  type ToolRunContext,
} from "@pibot/brain/kit";
import { inspectLanguagePack } from "@pibot/i18n";
import { LANGUAGE_PACK_MAX_BYTES, type LanguagePack, LanguagePackSchema } from "@pibot/protocol";
import { SettingsRefusal } from "../settings/plan.ts";

export type PackInspection = ReturnType<typeof inspectLanguagePack>;

export interface LoadedPackFile {
  readonly json: string;
  readonly pack: LanguagePack;
  readonly inspection: PackInspection;
  readonly hash: string;
}

export type PreparedPackImport =
  | ({
      readonly mode: "ready";
      readonly path: string;
      readonly canonicalPath: string;
      readonly fileId: FileIdentity;
      readonly use: boolean;
    } & LoadedPackFile)
  | {
      readonly mode: "deferred_read";
      readonly path: string;
      readonly canonicalPath: string;
      readonly use: boolean;
    };

export function inspectPackJson(json: string): LoadedPackFile {
  if (Buffer.byteLength(json) > LANGUAGE_PACK_MAX_BYTES)
    throw new SettingsRefusal("language_pack_too_large");
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new SettingsRefusal("language_pack_invalid_json");
  }
  const parsed = LanguagePackSchema.safeParse(raw);
  if (!parsed.success) throw new SettingsRefusal("language_pack_invalid_format");
  const inspection = inspectLanguagePack(parsed.data);
  const hash = createHash("sha256").update(json).digest("hex");
  return { json, pack: parsed.data, inspection, hash };
}

export async function readPackAtPath(
  path: string,
  signal: AbortSignal,
  expected?: { fileId?: FileIdentity; hash?: string },
): Promise<LoadedPackFile & { fileId: FileIdentity }> {
  let info: BigIntStats;
  try {
    info = await stat(path, { bigint: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      throw new SettingsRefusal("language_pack_file_not_found");
    throw new SettingsRefusal("language_pack_unavailable");
  }
  if (!info.isFile()) throw new SettingsRefusal("language_pack_invalid_format");
  if (info.size > BigInt(LANGUAGE_PACK_MAX_BYTES))
    throw new SettingsRefusal("language_pack_too_large");
  const id = fileIdentity(info);
  if (expected?.fileId && !matchesFileIdentity(info, expected.fileId))
    throw new SettingsRefusal("changed");
  const json = await readFile(path, { encoding: "utf8", signal });
  if (expected?.hash && createHash("sha256").update(json).digest("hex") !== expected.hash)
    throw new SettingsRefusal("changed");
  return { ...inspectPackJson(json), fileId: id };
}

export async function preparePackImport(
  ctx: CapabilityContext,
  context: ToolRunContext,
  rawPath: string,
  use: boolean,
  signal: AbortSignal,
): Promise<PreparedPackImport> {
  const boundary = await createReadPathBoundary(ctx.local, context, signal);
  const expanded = expandHome(rawPath, ctx.local.deps.userHome);
  const canonical = await canonicalPath(expanded, boundary.workplace.cwd);
  if (!boundary.permits(canonical)) throw new SettingsRefusal("protected_path");
  const platform = boundary.workplace.boundary.location?.platform ?? ctx.local.deps.platform;
  const insideWorkplace = boundary.workplace.boundary.roots.some((root) =>
    containsPath(root.canonicalPath, canonical, platform),
  );
  if (!insideWorkplace) {
    // Do not read or stat files outside the working folder before the person approves reading.
    return { mode: "deferred_read", path: rawPath, canonicalPath: canonical, use };
  }
  const loaded = await readPackAtPath(canonical, signal);
  return {
    mode: "ready",
    path: rawPath,
    canonicalPath: canonical,
    use,
    ...loaded,
  };
}
