// Whitelist-only archive extractors (tar.gz and zip) for pinned plugin runtimes.
// Rejects symlinks, devices, path traversal, encrypted entries, backslashes and unexpected files.
import { gunzipSync, inflateRawSync } from "node:zlib";

export class PinnedArchiveError extends Error {
  constructor() {
    super("archive_invalid");
  }
}

export interface PinnedArchiveSpec {
  binaryName: string;
  extraFilePattern?: RegExp;
  extraDirectoryPattern?: RegExp;
  extraPrefixStrip?: string;
  requiredExtraFile?: string;
  maxBinaryBytes?: number;
  maxExtraFileBytes?: number;
  maxExtraFiles?: number;
}

export interface ExtractedArchive {
  binary: Buffer;
  extra: { path: string; bytes: Buffer }[];
}

function collector(spec: PinnedArchiveSpec) {
  const maxBinary = spec.maxBinaryBytes ?? 64 * 1024 * 1024;
  const maxExtraFile = spec.maxExtraFileBytes ?? 1024 * 1024;
  const maxExtraFiles = spec.maxExtraFiles ?? 64;
  let binary: Buffer | undefined;
  const extra: ExtractedArchive["extra"] = [];
  return {
    add(path: string, bytes: Buffer) {
      if (path.includes("\\") || path.includes("\0") || path.startsWith("/") || path.includes(".."))
        throw new PinnedArchiveError();
      if (path === spec.binaryName && !binary && bytes.length > 0 && bytes.length <= maxBinary) {
        binary = bytes;
        return;
      }
      if (!spec.extraFilePattern?.test(path)) throw new PinnedArchiveError();
      const relative =
        spec.extraPrefixStrip && path.startsWith(spec.extraPrefixStrip)
          ? path.slice(spec.extraPrefixStrip.length)
          : path;
      if (
        bytes.length > maxExtraFile ||
        extra.length >= maxExtraFiles ||
        extra.some((file) => file.path === relative)
      )
        throw new PinnedArchiveError();
      extra.push({ path: relative, bytes });
    },
    done(): ExtractedArchive {
      if (
        !binary ||
        (spec.requiredExtraFile && !extra.some((file) => file.path === spec.requiredExtraFile))
      )
        throw new PinnedArchiveError();
      return { binary, extra };
    },
  };
}

/** Strict ustar tar.gz reader accepting only whitelisted regular files and directories. */
export function extractPinnedTarGz(archive: Buffer, spec: PinnedArchiveSpec): ExtractedArchive {
  const tar = gunzipSync(archive, { maxOutputLength: 128 * 1024 * 1024 });
  const out = collector(spec);
  for (let offset = 0; offset + 512 <= tar.length; ) {
    const header = tar.subarray(offset, offset + 512);
    const field = (start: number, end: number) =>
      header.toString("utf8", start, end).split("\0")[0] ?? "";
    const name = field(0, 100);
    if (!name) break;
    const length = field(124, 136).trim();
    if (!/^[0-7]+$/.test(length) || field(345, 500)) throw new PinnedArchiveError();
    const size = Number.parseInt(length, 8);
    const start = offset + 512;
    if (size > tar.length - start) throw new PinnedArchiveError();
    const type = field(156, 157);
    if (type === "5" && spec.extraDirectoryPattern?.test(name)) {
      // Directories are implied by the files written later.
    } else if (["", "0"].includes(type)) {
      out.add(name, Buffer.from(tar.subarray(start, start + size)));
    } else {
      throw new PinnedArchiveError();
    }
    offset = start + Math.ceil(size / 512) * 512;
  }
  return out.done();
}

/** Central-directory zip reader for stored and deflated entries; refuses encryption and symlinks. */
export function extractPinnedZip(zip: Buffer, spec: PinnedArchiveSpec): ExtractedArchive {
  const maxBinary = spec.maxBinaryBytes ?? 64 * 1024 * 1024;
  const out = collector(spec);
  const min = Math.max(0, zip.length - 65_557);
  let end = -1;
  for (let i = zip.length - 22; i >= min; i--)
    if (zip.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  if (end < 0) throw new PinnedArchiveError();
  const entries = zip.readUInt16LE(end + 10);
  let offset = zip.readUInt32LE(end + 16);
  if (entries > 256) throw new PinnedArchiveError();
  for (let index = 0; index < entries; index++) {
    if (offset + 46 > zip.length || zip.readUInt32LE(offset) !== 0x02014b50)
      throw new PinnedArchiveError();
    const flags = zip.readUInt16LE(offset + 8);
    const method = zip.readUInt16LE(offset + 10);
    const compressed = zip.readUInt32LE(offset + 20);
    const size = zip.readUInt32LE(offset + 24);
    const nameLength = zip.readUInt16LE(offset + 28);
    const extra = zip.readUInt16LE(offset + 30);
    const comment = zip.readUInt16LE(offset + 32);
    const attributes = zip.readUInt32LE(offset + 38);
    const local = zip.readUInt32LE(offset + 42);
    const name = zip.toString("utf8", offset + 46, offset + 46 + nameLength);
    offset += 46 + nameLength + extra + comment;
    if (flags & 0x1 || ((attributes >>> 16) & 0o170000) === 0o120000)
      throw new PinnedArchiveError();
    if (name.endsWith("/")) {
      if (!spec.extraDirectoryPattern?.test(name)) throw new PinnedArchiveError();
      continue;
    }
    if (size > maxBinary || local + 30 > zip.length || zip.readUInt32LE(local) !== 0x04034b50)
      throw new PinnedArchiveError();
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    if (start + compressed > zip.length) throw new PinnedArchiveError();
    const body = zip.subarray(start, start + compressed);
    const bytes =
      method === 0
        ? Buffer.from(body)
        : method === 8
          ? inflateRawSync(body, { maxOutputLength: maxBinary })
          : undefined;
    if (!bytes || bytes.length !== size) throw new PinnedArchiveError();
    out.add(name, bytes);
  }
  return out.done();
}
