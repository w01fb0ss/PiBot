import {
  asDataView,
  checkAborted,
  decodeUtf16Le,
  LEGACY_MAX_INPUT_BYTES,
  LegacyExtractionError,
} from "./types.ts";

const CFB_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] as const;

const MAX_REG_SECT = 0xfffffffa;
const END_OF_CHAIN = 0xfffffffe;
const FREE_SECT = 0xffffffff;

const HEADER_DIFAT_COUNT = 109;
const DIR_ENTRY_SIZE = 128;
const MAX_DIR_ENTRIES = 16_384;
const MAX_SECTORS = 65_536;
const MAX_MINI_SECTORS = 524_288;

const ENCRYPTED_ENTRY_NAMES = new Set([
  "encryptedpackage",
  "encryptioninfo",
  "\u0006dataspaces",
  "drmcontent",
]);

export interface CfbDirectoryEntry {
  name: string;
  objectType: number;
  startSector: number;
  streamSize: number;
}

export interface CfbContainer {
  readonly entries: readonly CfbDirectoryEntry[];
  hasStream(name: string): boolean;
  readStream(name: string, signal?: AbortSignal): Uint8Array | undefined;
}

export function hasCfbSignature(bytes: Uint8Array): boolean {
  if (bytes.byteLength < CFB_MAGIC.length) return false;
  for (let i = 0; i < CFB_MAGIC.length; i++) {
    if (bytes[i] !== CFB_MAGIC[i]) return false;
  }
  return true;
}

function readChain(options: {
  startSector: number;
  table: Uint32Array;
  sectorSize: number;
  source: Uint8Array;
  baseOffset: number;
  maxBytes: number;
  signal?: AbortSignal;
}): Uint8Array {
  const { startSector, table, sectorSize, source, baseOffset, maxBytes, signal } = options;
  if (startSector === END_OF_CHAIN || startSector === FREE_SECT) return new Uint8Array(0);
  if (startSector > MAX_REG_SECT || startSector >= table.length)
    throw new LegacyExtractionError("corrupt");

  const visited = new Uint8Array(table.length);
  const chunks: Uint8Array[] = [];
  let total = 0;
  let sid = startSector;
  let steps = 0;

  while (sid !== END_OF_CHAIN && sid !== FREE_SECT) {
    if ((steps++ & 0xff) === 0) checkAborted(signal);
    if (sid > MAX_REG_SECT || sid >= table.length) throw new LegacyExtractionError("corrupt");
    if (visited[sid]) throw new LegacyExtractionError("corrupt");
    visited[sid] = 1;

    const offset = baseOffset + sid * sectorSize;
    if (offset >= source.byteLength) throw new LegacyExtractionError("corrupt");
    const end = Math.min(offset + sectorSize, source.byteLength);
    const slice = source.subarray(offset, end);
    total += slice.byteLength;
    if (total > maxBytes) throw new LegacyExtractionError("limit");
    chunks.push(slice);

    const next = table[sid];
    if (next === undefined) throw new LegacyExtractionError("corrupt");
    sid = next;
  }

  const out = new Uint8Array(total);
  let cursor = 0;
  for (const chunk of chunks) {
    out.set(chunk, cursor);
    cursor += chunk.byteLength;
  }
  return out;
}

function parseDirectoryEntries(
  dirBytes: Uint8Array,
  majorVersion: number,
  signal?: AbortSignal,
): { entries: CfbDirectoryEntry[]; top: CfbDirectoryEntry[] } {
  const count = Math.min(Math.floor(dirBytes.byteLength / DIR_ENTRY_SIZE), MAX_DIR_ENTRIES);
  const view = asDataView(dirBytes);
  const entries: CfbDirectoryEntry[] = [];
  const byIndex = new Map<number, CfbDirectoryEntry>();

  for (let i = 0; i < count; i++) {
    if ((i & 0xff) === 0) checkAborted(signal);
    const base = i * DIR_ENTRY_SIZE;
    const objectType = view.getUint8(base + 0x42);
    if (objectType === 0) continue;

    const nameByteLen = view.getUint16(base + 0x40, true);
    let name = "";
    if (nameByteLen >= 2 && nameByteLen <= 64) {
      const usable = (nameByteLen & ~1) - 2;
      if (usable > 0) {
        name = decodeUtf16Le(dirBytes.subarray(base, base + usable)).replace(/\0+$/u, "");
      }
    }

    const startSector = view.getUint32(base + 0x74, true);
    const lowSize = view.getUint32(base + 0x78, true);
    if (majorVersion === 4) {
      const highSize = view.getUint32(base + 0x7c, true);
      if (highSize !== 0) throw new LegacyExtractionError("limit");
    }

    const entry = { name, objectType, startSector, streamSize: lowSize };
    entries.push(entry);
    byIndex.set(i, entry);
  }

  // The root's children form a binary tree (left 0x44, right 0x48; the root's child at 0x4c). An
  // embedded document lives in a storage of its own and may hold streams of the same names.
  const top: CfbDirectoryEntry[] = [];
  const visited = new Set<number>();
  const pending = byIndex.has(0) ? [view.getUint32(0x4c, true)] : [];
  while (pending.length) {
    const index = pending.pop();
    const entry = index === undefined ? undefined : byIndex.get(index);
    if (index === undefined || !entry || visited.has(index)) continue;
    visited.add(index);
    top.push(entry);
    const base = index * DIR_ENTRY_SIZE;
    pending.push(view.getUint32(base + 0x44, true), view.getUint32(base + 0x48, true));
  }

  // A writer that left no tree: the flat list is all there is.
  return { entries, top: top.length ? top : entries };
}

/**
 * Parses an OLE2 Compound File Binary (MS-CFB v3/v4) container in memory with strict sector,
 * chain-cycle, directory-size, and byte bounds.
 */
export function openCfb(bytes: Uint8Array, signal?: AbortSignal): CfbContainer {
  checkAborted(signal);
  if (bytes.byteLength < 512) throw new LegacyExtractionError("corrupt");
  if (bytes.byteLength > LEGACY_MAX_INPUT_BYTES) throw new LegacyExtractionError("limit");
  if (!hasCfbSignature(bytes)) throw new LegacyExtractionError("unsupported");

  const view = asDataView(bytes);
  const majorVersion = view.getUint16(0x1a, true);
  const byteOrder = view.getUint16(0x1c, true);
  const sectorShift = view.getUint16(0x1e, true);
  const miniSectorShift = view.getUint16(0x20, true);

  if (byteOrder !== 0xfffe) throw new LegacyExtractionError("corrupt");
  if (
    (majorVersion === 3 && sectorShift !== 9) ||
    (majorVersion === 4 && sectorShift !== 12) ||
    (majorVersion !== 3 && majorVersion !== 4)
  ) {
    throw new LegacyExtractionError("unsupported");
  }
  if (miniSectorShift < 1 || miniSectorShift > sectorShift) {
    throw new LegacyExtractionError("corrupt");
  }

  const sectorSize = 1 << sectorShift;
  const miniSectorSize = 1 << miniSectorShift;
  if (bytes.byteLength < sectorSize) throw new LegacyExtractionError("corrupt");

  const totalFileSectors = Math.ceil((bytes.byteLength - sectorSize) / sectorSize);
  if (totalFileSectors <= 0 || totalFileSectors > MAX_SECTORS) {
    throw new LegacyExtractionError("limit");
  }

  const numFatSectors = view.getUint32(0x2c, true);
  const firstDirSector = view.getUint32(0x30, true);
  const miniStreamCutoff = view.getUint32(0x38, true);
  const firstMiniFatSector = view.getUint32(0x3c, true);
  const numMiniFatSectors = view.getUint32(0x40, true);
  const firstDifatSector = view.getUint32(0x44, true);
  const numDifatSectors = view.getUint32(0x48, true);

  if (numFatSectors === 0 || numFatSectors > totalFileSectors) {
    throw new LegacyExtractionError("corrupt");
  }
  if (numDifatSectors > totalFileSectors || numMiniFatSectors > totalFileSectors) {
    throw new LegacyExtractionError("corrupt");
  }

  // Collect FAT sector IDs from the 109 inline DIFAT slots and any chained DIFAT sectors.
  const fatSectorIds: number[] = [];
  for (let i = 0; i < HEADER_DIFAT_COUNT && fatSectorIds.length < numFatSectors; i++) {
    const sid = view.getUint32(0x4c + i * 4, true);
    if (sid === FREE_SECT || sid === END_OF_CHAIN) break;
    if (sid > MAX_REG_SECT || sid >= totalFileSectors) throw new LegacyExtractionError("corrupt");
    fatSectorIds.push(sid);
  }

  if (
    fatSectorIds.length < numFatSectors &&
    numDifatSectors > 0 &&
    firstDifatSector !== END_OF_CHAIN &&
    firstDifatSector !== FREE_SECT
  ) {
    const visitedDifat = new Set<number>();
    const entriesPerDifat = sectorSize / 4 - 1;
    let difatSid = firstDifatSector;
    let remainingDifat = numDifatSectors;

    while (
      remainingDifat > 0 &&
      fatSectorIds.length < numFatSectors &&
      difatSid !== END_OF_CHAIN &&
      difatSid !== FREE_SECT
    ) {
      checkAborted(signal);
      if (difatSid > MAX_REG_SECT || difatSid >= totalFileSectors)
        throw new LegacyExtractionError("corrupt");
      if (visitedDifat.has(difatSid)) throw new LegacyExtractionError("corrupt");
      visitedDifat.add(difatSid);

      const offset = (difatSid + 1) * sectorSize;
      if (offset + sectorSize > bytes.byteLength) throw new LegacyExtractionError("corrupt");

      for (let i = 0; i < entriesPerDifat && fatSectorIds.length < numFatSectors; i++) {
        const sid = view.getUint32(offset + i * 4, true);
        if (sid === FREE_SECT || sid === END_OF_CHAIN) break;
        if (sid > MAX_REG_SECT || sid >= totalFileSectors)
          throw new LegacyExtractionError("corrupt");
        fatSectorIds.push(sid);
      }

      difatSid = view.getUint32(offset + entriesPerDifat * 4, true);
      remainingDifat--;
    }
  }

  if (fatSectorIds.length === 0) throw new LegacyExtractionError("corrupt");

  // Assemble the FAT table.
  const entriesPerSector = sectorSize / 4;
  const fat = new Uint32Array(fatSectorIds.length * entriesPerSector);
  for (let i = 0; i < fatSectorIds.length; i++) {
    if ((i & 0x3f) === 0) checkAborted(signal);
    const sid = fatSectorIds[i];
    if (sid === undefined) throw new LegacyExtractionError("corrupt");
    const offset = (sid + 1) * sectorSize;
    if (offset + sectorSize > bytes.byteLength) throw new LegacyExtractionError("corrupt");
    const base = i * entriesPerSector;
    for (let j = 0; j < entriesPerSector; j++) {
      fat[base + j] = view.getUint32(offset + j * 4, true);
    }
  }

  // Read directory stream and parse entries.
  const dirBytes = readChain({
    startSector: firstDirSector,
    table: fat,
    sectorSize,
    source: bytes,
    baseOffset: sectorSize,
    maxBytes: MAX_DIR_ENTRIES * DIR_ENTRY_SIZE,
    signal,
  });

  const { entries, top } = parseDirectoryEntries(dirBytes, majorVersion, signal);
  const root = entries[0];
  if (root?.objectType !== 5) throw new LegacyExtractionError("corrupt");

  // Detect Office 2007+ encrypted OLE2 wrappers and DRM containers before reading payload streams.
  const byName = new Map<string, CfbDirectoryEntry>();
  for (const entry of top) {
    const lower = entry.name.toLowerCase();
    if (ENCRYPTED_ENTRY_NAMES.has(lower)) throw new LegacyExtractionError("encrypted");
    if (entry.objectType === 2 && lower && !byName.has(lower)) {
      byName.set(lower, entry);
    }
  }

  let miniStreamCache: Uint8Array | undefined;
  let miniFatCache: Uint32Array | undefined;

  const ensureMini = (readSignal?: AbortSignal) => {
    if (!miniFatCache) {
      if (
        numMiniFatSectors === 0 ||
        firstMiniFatSector === END_OF_CHAIN ||
        firstMiniFatSector === FREE_SECT
      ) {
        miniFatCache = new Uint32Array(0);
      } else {
        const miniFatBytes = readChain({
          startSector: firstMiniFatSector,
          table: fat,
          sectorSize,
          source: bytes,
          baseOffset: sectorSize,
          maxBytes: Math.min(numMiniFatSectors * sectorSize, MAX_MINI_SECTORS * 4),
          signal: readSignal,
        });
        const miniView = asDataView(miniFatBytes);
        const len = Math.floor(miniFatBytes.byteLength / 4);
        miniFatCache = new Uint32Array(len);
        for (let i = 0; i < len; i++) miniFatCache[i] = miniView.getUint32(i * 4, true);
      }
    }
    if (!miniStreamCache) {
      if (
        root.streamSize === 0 ||
        root.startSector === END_OF_CHAIN ||
        root.startSector === FREE_SECT
      ) {
        miniStreamCache = new Uint8Array(0);
      } else {
        if (root.streamSize > LEGACY_MAX_INPUT_BYTES) throw new LegacyExtractionError("limit");
        const raw = readChain({
          startSector: root.startSector,
          table: fat,
          sectorSize,
          source: bytes,
          baseOffset: sectorSize,
          maxBytes: Math.min(
            Math.ceil(root.streamSize / sectorSize) * sectorSize + sectorSize,
            LEGACY_MAX_INPUT_BYTES,
          ),
          signal: readSignal,
        });
        miniStreamCache = raw.subarray(0, Math.min(root.streamSize, raw.byteLength));
      }
    }
    return { miniStream: miniStreamCache, miniFat: miniFatCache };
  };

  return {
    entries,
    hasStream(name: string) {
      return byName.has(name.toLowerCase());
    },
    readStream(name: string, readSignal?: AbortSignal) {
      const entry = byName.get(name.toLowerCase());
      if (!entry) return undefined;
      if (entry.streamSize === 0) return new Uint8Array(0);
      if (entry.streamSize > LEGACY_MAX_INPUT_BYTES) throw new LegacyExtractionError("limit");

      if (entry.streamSize < miniStreamCutoff) {
        const { miniStream, miniFat } = ensureMini(readSignal ?? signal);
        const raw = readChain({
          startSector: entry.startSector,
          table: miniFat,
          sectorSize: miniSectorSize,
          source: miniStream,
          baseOffset: 0,
          maxBytes: Math.min(
            Math.ceil(entry.streamSize / miniSectorSize) * miniSectorSize + miniSectorSize,
            LEGACY_MAX_INPUT_BYTES,
          ),
          signal: readSignal ?? signal,
        });
        return raw.subarray(0, Math.min(entry.streamSize, raw.byteLength));
      }

      const raw = readChain({
        startSector: entry.startSector,
        table: fat,
        sectorSize,
        source: bytes,
        baseOffset: sectorSize,
        maxBytes: Math.min(
          Math.ceil(entry.streamSize / sectorSize) * sectorSize + sectorSize,
          LEGACY_MAX_INPUT_BYTES,
        ),
        signal: readSignal ?? signal,
      });
      return raw.subarray(0, Math.min(entry.streamSize, raw.byteLength));
    },
  };
}
