import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Logger } from "@pibot/observability";
import {
  LANGUAGE_PACK_MAX_BYTES,
  type LanguagePackEntry,
  type LanguagePackPart,
  LanguagePackSchema,
  type LanguagePackState,
  RpcError,
  RpcErrorCodes,
  stripLockedSecurityKeys,
} from "@pibot/protocol-base";
import { z } from "zod";

/** Well under the phone link's 1 MB message, leaving room for JSON and encryption overhead. */
const PART_BYTES = 256 * 1024;

const StoredPackSchema = z.object({
  importedAt: z.iso.datetime(),
  coverage: z.number().int().min(0).max(100).nullable(),
  pack: LanguagePackSchema,
});
type StoredPack = z.infer<typeof StoredPackSchema>;

interface LoadedPack {
  entry: LanguagePackEntry;
  parts: Omit<LanguagePackPart, "next">[];
}

/** Locked text is removed on every load too: a newer version may lock more of it. */
function load({ pack, importedAt, coverage }: StoredPack): LoadedPack {
  const direction = pack.direction ?? "ltr";
  const part = () => ({ importedAt, direction, strings: {}, mobileStrings: {} });
  let current: Omit<LanguagePackPart, "next"> = part();
  const parts = [current];
  let bytes = 0;
  for (const [table, kind] of [
    ["strings", "shared"],
    ["mobileStrings", "mobile"],
  ] as const) {
    for (const [key, value] of Object.entries(
      stripLockedSecurityKeys(pack[table] ?? {}, kind).safe,
    )) {
      const size = Buffer.byteLength(JSON.stringify([key, value]));
      if (bytes + size > PART_BYTES && bytes > 0) {
        current = part();
        parts.push(current);
        bytes = 0;
      }
      current[table][key] = value;
      bytes += size;
    }
  }
  const { locale, name, englishName, version } = pack;
  return { entry: { locale, name, englishName, version, coverage, importedAt }, parts };
}

/** Language packs the person imported: one JSON file of text per language, read into memory once. */
export class LanguagePackService {
  private readonly dir: string;
  private loading: Promise<Map<string, LoadedPack>> | undefined;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: { dataDir: string; logger: Logger }) {
    this.dir = join(deps.dataDir, "language-packs");
  }

  private packs() {
    this.loading ??= this.readAll().catch((error: unknown) => {
      this.loading = undefined;
      throw error;
    });
    return this.loading;
  }

  private async readAll(): Promise<Map<string, LoadedPack>> {
    const packs = new Map<string, LoadedPack>();
    let names: string[];
    try {
      names = await readdir(this.dir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return packs; // None imported yet.
      throw error;
    }
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      const path = join(this.dir, name);
      try {
        // The stored form is indented differently and may be a little larger than the import.
        if ((await stat(path)).size > 2 * LANGUAGE_PACK_MAX_BYTES) throw new Error("too_large");
        const stored = StoredPackSchema.parse(JSON.parse(await readFile(path, "utf8")));
        if (`${stored.pack.locale}.json` !== name) throw new Error("name_mismatch");
        packs.set(stored.pack.locale, load(stored));
      } catch {
        // The interface falls back to English; the file name is the only detail worth logging.
        this.deps.logger.warn(
          JSON.stringify({ module: "language-packs", event: "unreadable_pack", file: name }),
        );
      }
    }
    return packs;
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  async state(): Promise<LanguagePackState> {
    const entries = [...(await this.packs()).values()].map((pack) => pack.entry);
    return { entries: entries.sort((a, b) => a.englishName.localeCompare(b.englishName)) };
  }

  import(json: string, coverage: number | undefined): Promise<LanguagePackEntry> {
    return this.serial(async () => {
      if (Buffer.byteLength(json) > LANGUAGE_PACK_MAX_BYTES)
        throw new RpcError(RpcErrorCodes.invalidParams, "language_pack_too_large");
      let raw: unknown;
      try {
        raw = JSON.parse(json);
      } catch {
        throw new RpcError(RpcErrorCodes.invalidParams, "language_pack_invalid_format");
      }
      const parsed = LanguagePackSchema.safeParse(raw);
      if (!parsed.success)
        throw new RpcError(RpcErrorCodes.invalidParams, "language_pack_invalid_format");
      const stored: StoredPack = {
        importedAt: new Date().toISOString(),
        coverage: coverage ?? null,
        pack: parsed.data,
      };
      const packs = await this.packs();
      const path = join(this.dir, `${parsed.data.locale}.json`);
      await mkdir(this.dir, { recursive: true });
      await writeFile(`${path}.tmp`, JSON.stringify(stored));
      await rename(`${path}.tmp`, path);
      const loaded = load(stored);
      packs.set(parsed.data.locale, loaded);
      return loaded.entry;
    });
  }

  remove(locale: string): Promise<void> {
    return this.serial(async () => {
      const packs = await this.packs();
      await rm(join(this.dir, `${locale}.json`), { force: true });
      packs.delete(locale);
    });
  }

  async read(locale: string, part: number): Promise<LanguagePackPart | null> {
    const parts = (await this.packs()).get(locale)?.parts;
    const found = parts?.[part];
    return parts && found ? { ...found, next: part + 1 < parts.length ? part + 1 : null } : null;
  }
}
