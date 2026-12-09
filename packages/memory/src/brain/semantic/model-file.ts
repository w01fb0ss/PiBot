import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { open, type ZipFile } from "yauzl";

export const builtinModelKey = "blink-multilingual-64m-int8-be9afd08";
const artifact = "pibot-memory-blink-multilingual-64m-int8-be9afd08.zip";
// The download site serves only versioned release folders. The file was uploaded under 0.1.4
// while that release was being prepared (it shipped as 0.2.0) and stays there; later releases
// keep pointing at it (the name and SHA-256 pin the content).
export const builtinModelUrl = `https://pibot.space/downloads/0.1.4/${artifact}`;
const artifactBytes = 47_484_246;
const artifactSha = "52365ba0b716f8af5bc21d2807c1a7e4e7995827ba5e3d5d55bf500106392388";
const entries = new Map([
  ["config.json", 86],
  ["model.safetensors", 64_000_088],
  ["tokenizer.json", 11_647_800],
]);

export type SemanticFailure =
  | "download"
  | "checksum"
  | "disk_full"
  | "index"
  | "ollama_unavailable"
  | "unsupported";

export class SemanticError extends Error {
  constructor(readonly reason: SemanticFailure) {
    super(reason);
  }
}

export function semanticFailure(error: unknown): SemanticFailure {
  if (error instanceof SemanticError) return error.reason;
  const cause = error as (NodeJS.ErrnoException & { errcode?: number }) | undefined;
  if (cause?.code === "ENOSPC" || ((cause?.errcode ?? 0) & 255) === 13) return "disk_full";
  return "index";
}

export async function installedModel(path: string) {
  try {
    return (await stat(path)).size === artifactBytes;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return false;
  }
}

async function verifyArtifact(path: string, signal: AbortSignal) {
  const hash = createHash("sha256");
  let bytes = 0;
  const input = createReadStream(path, { signal });
  for await (const chunk of input) {
    bytes += (chunk as Buffer).length;
    if (bytes > artifactBytes) throw new SemanticError("checksum");
    hash.update(chunk as Buffer);
  }
  if (bytes !== artifactBytes || hash.digest("hex") !== artifactSha)
    throw new SemanticError("checksum");
}

export async function readModel(archive: string, signal: AbortSignal) {
  const files = new Map<string, Buffer>();
  await verifyArtifact(archive, signal);
  const zip = await new Promise<ZipFile>((resolve, reject) =>
    open(
      archive,
      { lazyEntries: true, strictFileNames: true, validateEntrySizes: true },
      (error, file) =>
        error || !file ? reject(error ?? new SemanticError("checksum")) : resolve(file),
    ),
  );
  try {
    await new Promise<void>((resolve, reject) => {
      const seen = new Set<string>();
      const aborted = () => reject(signal.reason);
      signal.addEventListener("abort", aborted, { once: true });
      const finish = (error?: unknown) => {
        signal.removeEventListener("abort", aborted);
        if (error) reject(error);
        else resolve();
      };
      zip.once("error", finish);
      zip.once("end", () =>
        finish(seen.size === entries.size ? undefined : new SemanticError("checksum")),
      );
      zip.on("entry", (entry) => {
        const name = entry.fileName;
        if (seen.has(name) || entries.get(name) !== entry.uncompressedSize) {
          finish(new SemanticError("checksum"));
          return;
        }
        seen.add(name);
        zip.openReadStream(entry, (error, stream) => {
          if (error || !stream) {
            finish(error ?? new SemanticError("checksum"));
            return;
          }
          const read = async () => {
            const data = Buffer.allocUnsafe(entry.uncompressedSize);
            let position = 0;
            for await (const chunk of stream) {
              signal.throwIfAborted();
              const piece = chunk as Buffer;
              if (position + piece.length > data.length) throw new SemanticError("checksum");
              piece.copy(data, position);
              position += piece.length;
            }
            if (position !== data.length) throw new SemanticError("checksum");
            files.set(name, data);
            zip.readEntry();
          };
          void read().catch(finish);
        });
      });
      if (signal.aborted) aborted();
      else zip.readEntry();
    });
  } finally {
    zip.close();
  }
  return files;
}

async function download(
  fetcher: typeof fetch,
  source: string | undefined,
  destination: string,
  signal: AbortSignal,
) {
  let stream: Readable;
  if (source) stream = createReadStream(source, { signal });
  else {
    try {
      const response = await fetcher(builtinModelUrl, { redirect: "error", signal });
      if (!response.ok || !response.body) throw new SemanticError("download");
      const reader = response.body.getReader();
      stream = Readable.from(
        (async function* () {
          let finished = false;
          try {
            while (!finished) {
              const read = await reader.read();
              finished = read.done;
              if (!read.done) yield read.value;
            }
          } finally {
            try {
              if (!finished) await reader.cancel();
            } finally {
              reader.releaseLock();
            }
          }
        })(),
      );
    } catch {
      // Do not include proxy errors, URLs or server content in diagnostics.
      signal.throwIfAborted();
      throw new SemanticError("download");
    }
  }
  let bytes = 0;
  const cap = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.length;
      callback(bytes > artifactBytes ? new SemanticError("checksum") : null, chunk);
    },
  });
  try {
    await pipeline(stream, cap, createWriteStream(destination, { flags: "wx", mode: 0o600 }), {
      signal,
    });
  } catch (error) {
    signal.throwIfAborted();
    const reason = semanticFailure(error);
    throw new SemanticError(reason === "index" ? "download" : reason);
  }
}

export async function ensureModel(
  archive: string,
  fetcher: typeof fetch,
  source: string | undefined,
  signal: AbortSignal,
) {
  if (await installedModel(archive)) {
    await verifyArtifact(archive, signal);
    return;
  }
  await mkdir(dirname(archive), { recursive: true, mode: 0o700 });
  // A hard kill may leave a partial file. The brain owns this data directory exclusively.
  const namePrefix = `${basename(archive)}.`;
  for (const file of await readdir(dirname(archive))) {
    if (file.startsWith(namePrefix) && /^[a-f0-9-]{36}\.part$/u.test(file.slice(namePrefix.length)))
      await rm(join(dirname(archive), file), { force: true });
  }
  const part = `${archive}.${randomUUID()}.part`;
  try {
    await download(fetcher, source, part, signal);
    await verifyArtifact(part, signal);
    await rename(part, archive);
  } finally {
    await rm(part, { force: true });
  }
}
