import { openCfb } from "./cfb.ts";
import type { ExtractedOffice } from "./types.ts";
import {
  asDataView,
  checkAborted,
  decodeUtf16Le,
  LEGACY_CACHE_LIMIT,
  LegacyExtractionError,
  toExtractedOffice,
} from "./types.ts";
import { XlsDates } from "./xls-dates.ts";

const REC_FORMULA = 0x0006;
const REC_EOF = 0x000a;
const REC_DATE_1904 = 0x0022;
const REC_FILEPASS = 0x002f;
const REC_CONTINUE = 0x003c;
const REC_BOUNDSHEET = 0x0085;
const REC_MULRK = 0x00bd;
const REC_RSTRING = 0x00d6;
const REC_XF = 0x00e0;
const REC_SST = 0x00fc;
const REC_LABELSST = 0x00fd;
const REC_NUMBER = 0x0203;
const REC_LABEL = 0x0204;
const REC_BOOLERR = 0x0205;
const REC_STRING = 0x0207;
const REC_ARRAY = 0x0221;
const REC_TABLE = 0x0236;
const REC_RK = 0x027e;
const REC_FORMAT = 0x041e;
const REC_SHRFMLA = 0x04bc;
const REC_BOF = 0x0809;

const BIFF8_VERSION = 0x0600;
const MAX_SHEETS = 256;
const MAX_SST_STRINGS = 200_000;
const MAX_SST_TOTAL_CHARS = LEGACY_CACHE_LIMIT * 2;
const MAX_RECORDS = 1_000_000;
const MAX_CELLS = 200_000;
// The format itself has no more; a forged column would only pad every row.
const MAX_COLS = 256;

const latin1Decoder = new TextDecoder("latin1");
const rkScratch = new ArrayBuffer(8);
const rkView = new DataView(rkScratch);

const ERROR_TEXT: Record<number, string> = {
  0: "#NULL!",
  7: "#DIV/0!",
  15: "#VALUE!",
  23: "#REF!",
  29: "#NAME?",
  36: "#NUM!",
  42: "#N/A",
};

interface BiffRecord {
  type: number;
  payload: Uint8Array;
  nextOffset: number;
}

function readRecord(stream: Uint8Array, view: DataView, offset: number): BiffRecord | undefined {
  if (offset + 4 > stream.byteLength) return undefined;
  const type = view.getUint16(offset, true);
  const length = view.getUint16(offset + 2, true);
  const start = offset + 4;
  const end = start + length;
  if (end > stream.byteLength) return undefined;
  return { type, payload: stream.subarray(start, end), nextOffset: end };
}

function decodeRk(rk: number): number {
  const fX100 = (rk & 0x01) !== 0;
  const fInt = (rk & 0x02) !== 0;
  let value: number;
  if (fInt) {
    value = (rk | 0) >> 2;
  } else {
    rkView.setUint32(0, 0, true);
    rkView.setUint32(4, rk & 0xfffffffc, true);
    value = rkView.getFloat64(0, true);
  }
  return fX100 ? value / 100 : value;
}

function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return "";
  if (Object.is(value, -0)) return "0";
  return String(value);
}

function formatBoolErr(code: number, isError: boolean): string {
  if (!isError) return code !== 0 ? "TRUE" : "FALSE";
  return ERROR_TEXT[code] ?? "#ERR";
}

function decodeShortUnicodeString(bytes: Uint8Array, offset: number): string {
  if (offset + 2 > bytes.byteLength) return "";
  const cch = bytes[offset] ?? 0;
  const flags = bytes[offset + 1] ?? 0;
  const isUtf16 = (flags & 0x01) !== 0;
  const start = offset + 2;
  if (isUtf16) {
    const end = Math.min(start + cch * 2, bytes.byteLength);
    const usable = end - ((end - start) & 1);
    return decodeUtf16Le(bytes.subarray(start, usable));
  }
  const end = Math.min(start + cch, bytes.byteLength);
  return latin1Decoder.decode(bytes.subarray(start, end));
}

/**
 * Chunked BIFF8 string reader supporting records split across CONTINUE (0x003C) boundaries.
 */
class ContinuedReader {
  private readonly chunks: readonly Uint8Array[];
  private chunkIndex = 0;
  private pos = 0;

  constructor(chunks: readonly Uint8Array[]) {
    this.chunks = chunks;
  }

  private ensureByte(): boolean {
    while (this.chunkIndex < this.chunks.length) {
      const chunk = this.chunks[this.chunkIndex];
      if (chunk && this.pos < chunk.byteLength) return true;
      this.chunkIndex++;
      this.pos = 0;
    }
    return false;
  }

  readUint8(): number | undefined {
    if (!this.ensureByte()) return undefined;
    const chunk = this.chunks[this.chunkIndex];
    if (!chunk) return undefined;
    return chunk[this.pos++];
  }

  readUint16(): number | undefined {
    const b0 = this.readUint8();
    const b1 = this.readUint8();
    if (b0 === undefined || b1 === undefined) return undefined;
    return b0 | (b1 << 8);
  }

  readUint32(): number | undefined {
    const b0 = this.readUint8();
    const b1 = this.readUint8();
    const b2 = this.readUint8();
    const b3 = this.readUint8();
    if (b0 === undefined || b1 === undefined || b2 === undefined || b3 === undefined)
      return undefined;
    return (b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)) >>> 0;
  }

  skipBytes(count: number): boolean {
    let remaining = count;
    while (remaining > 0) {
      if (!this.ensureByte()) return false;
      const chunk = this.chunks[this.chunkIndex];
      if (!chunk) return false;
      const take = Math.min(remaining, chunk.byteLength - this.pos);
      this.pos += take;
      remaining -= take;
    }
    return true;
  }

  readBiff8String(maxChars: number): string | undefined {
    const cch = this.readUint16();
    const flags = this.readUint8();
    if (cch === undefined || flags === undefined) return undefined;

    let isUtf16 = (flags & 0x01) !== 0;
    const hasExt = (flags & 0x04) !== 0;
    const hasRich = (flags & 0x08) !== 0;

    let richRuns = 0;
    let extBytes = 0;
    if (hasRich) {
      const val = this.readUint16();
      if (val === undefined) return undefined;
      richRuns = val;
    }
    if (hasExt) {
      const val = this.readUint32();
      if (val === undefined) return undefined;
      extBytes = val;
    }

    const parts: string[] = [];
    let remaining = cch;
    let retained = 0;

    while (remaining > 0) {
      const chunk = this.chunks[this.chunkIndex];
      if (!chunk || this.pos >= chunk.byteLength) {
        // Crossing into a CONTINUE record mid-string begins with a 1-byte continuation flags field.
        this.chunkIndex++;
        this.pos = 0;
        const contFlags = this.readUint8();
        if (contFlags === undefined) return undefined;
        isUtf16 = (contFlags & 0x01) !== 0;
        continue;
      }

      const availBytes = chunk.byteLength - this.pos;
      const charSize = isUtf16 ? 2 : 1;
      const charsHere = Math.min(remaining, Math.floor(availBytes / charSize));
      if (charsHere === 0) return undefined;

      const sliceEnd = this.pos + charsHere * charSize;
      if (retained < maxChars) {
        const takeChars = Math.min(charsHere, maxChars - retained);
        const textSlice = chunk.subarray(this.pos, this.pos + takeChars * charSize);
        parts.push(isUtf16 ? decodeUtf16Le(textSlice) : latin1Decoder.decode(textSlice));
        retained += takeChars;
      }

      this.pos = sliceEnd;
      remaining -= charsHere;
    }

    if (richRuns > 0 && !this.skipBytes(richRuns * 4)) return undefined;
    if (extBytes > 0 && !this.skipBytes(extBytes)) return undefined;
    return parts.join("");
  }
}

function parseSst(chunks: readonly Uint8Array[], signal?: AbortSignal): string[] {
  const reader = new ContinuedReader(chunks);
  // Skip cstTotal (4 bytes), read cstUnique (4 bytes).
  if (reader.readUint32() === undefined) return [];
  const uniqueCount = reader.readUint32();
  if (uniqueCount === undefined) return [];

  const limit = Math.min(uniqueCount, MAX_SST_STRINGS);
  const strings: string[] = [];
  let totalChars = 0;

  for (let i = 0; i < limit; i++) {
    if ((i & 0xff) === 0) checkAborted(signal);
    const room = Math.max(0, MAX_SST_TOTAL_CHARS - totalChars);
    const value = reader.readBiff8String(Math.min(room, 65_536));
    if (value === undefined) break;
    strings.push(value);
    totalChars += value.length;
  }

  return strings;
}

function sanitizeCell(value: string): string {
  return value.replace(/[\r\n\t]+/g, " ").trim();
}

function collectContinued(
  stream: Uint8Array,
  view: DataView,
  initial: BiffRecord,
  signal?: AbortSignal,
): { chunks: Uint8Array[]; nextOffset: number } {
  const chunks = [initial.payload];
  let cursor = initial.nextOffset;
  let guard = 0;
  while (cursor < stream.byteLength && guard++ < MAX_RECORDS) {
    if ((guard & 0xff) === 0) checkAborted(signal);
    const peek = readRecord(stream, view, cursor);
    if (!peek || peek.type !== REC_CONTINUE) break;
    chunks.push(peek.payload);
    cursor = peek.nextOffset;
  }
  return { chunks, nextOffset: cursor };
}

function scanBookForEncryption(stream: Uint8Array, signal?: AbortSignal): void {
  const view = asDataView(stream);
  let offset = 0;
  for (let i = 0; i < 4096 && offset < stream.byteLength; i++) {
    if ((i & 0xff) === 0) checkAborted(signal);
    const rec = readRecord(stream, view, offset);
    if (!rec) break;
    if (rec.type === REC_FILEPASS) throw new LegacyExtractionError("encrypted");
    if (rec.type === REC_EOF) break;
    offset = rec.nextOffset;
  }
}

interface SheetInfo {
  name: string;
  offset: number;
  type: number;
}

/**
 * Extracts sheets and cell values from Excel 97–2003 BIFF8 binary workbooks (.xls, MS-XLS).
 */
export function extractXlsText(bytes: Uint8Array, signal?: AbortSignal): ExtractedOffice {
  checkAborted(signal);
  const cfb = openCfb(bytes, signal);

  const workbook = cfb.readStream("Workbook", signal);
  if (!workbook) {
    const legacyBook = cfb.readStream("Book", signal);
    if (legacyBook) scanBookForEncryption(legacyBook, signal);
    throw new LegacyExtractionError("unsupported");
  }

  const view = asDataView(workbook);
  const firstBof = readRecord(workbook, view, 0);
  if (!firstBof || firstBof.type !== REC_BOF || firstBof.payload.byteLength < 4) {
    throw new LegacyExtractionError("corrupt");
  }
  const bofView = asDataView(firstBof.payload);
  const version = bofView.getUint16(0, true);
  if (version !== BIFF8_VERSION) {
    scanBookForEncryption(workbook, signal);
    throw new LegacyExtractionError("unsupported");
  }

  // Parse Workbook Globals substream.
  const sheets: SheetInfo[] = [];
  let sst: string[] = [];
  const dates = new XlsDates();
  let offset = firstBof.nextOffset;
  let recordsSeen = 0;

  while (offset < workbook.byteLength && recordsSeen++ < MAX_RECORDS) {
    if ((recordsSeen & 0xff) === 0) checkAborted(signal);
    const rec = readRecord(workbook, view, offset);
    if (!rec) break;

    if (rec.type === REC_FILEPASS) {
      throw new LegacyExtractionError("encrypted");
    }

    if (rec.type === REC_EOF) {
      break;
    }

    if (rec.type === REC_DATE_1904 && rec.payload.byteLength >= 2)
      dates.date1904 = asDataView(rec.payload).getUint16(0, true) === 1;
    else if (rec.type === REC_XF) dates.addCellFormat(rec.payload);
    else if (rec.type === REC_FORMAT)
      dates.addFormat(
        rec.payload,
        new ContinuedReader([rec.payload.subarray(2)]).readBiff8String(256),
      );

    if (rec.type === REC_BOUNDSHEET && rec.payload.byteLength >= 8) {
      if (sheets.length < MAX_SHEETS) {
        const bsView = asDataView(rec.payload);
        const sheetOffset = bsView.getUint32(0, true);
        const sheetType = bsView.getUint8(5);
        const name = decodeShortUnicodeString(rec.payload, 6) || `Sheet${sheets.length + 1}`;
        sheets.push({ name, offset: sheetOffset, type: sheetType });
      }
      offset = rec.nextOffset;
      continue;
    }

    if (rec.type === REC_SST) {
      const { chunks, nextOffset } = collectContinued(workbook, view, rec, signal);
      sst = parseSst(chunks, signal);
      offset = nextOffset;
      continue;
    }

    offset = rec.nextOffset;
  }

  const worksheetList = sheets.filter((s) => s.type === 0x00);
  const sheetSections: string[] = [];
  let totalCells = 0;
  let totalOutputChars = 0;

  for (const sheet of worksheetList) {
    if (totalOutputChars >= LEGACY_CACHE_LIMIT) break;
    checkAborted(signal);

    if (sheet.offset >= workbook.byteLength) continue;
    const sheetBof = readRecord(workbook, view, sheet.offset);
    if (!sheetBof || sheetBof.type !== REC_BOF) continue;

    const rows = new Map<number, Map<number, string>>();
    const setCell = (row: number, col: number, raw: string) => {
      if (col >= MAX_COLS || totalCells >= MAX_CELLS) return;
      const value = sanitizeCell(raw);
      if (!value) return;
      let rowMap = rows.get(row);
      if (!rowMap) {
        rowMap = new Map<number, string>();
        rows.set(row, rowMap);
      }
      if (!rowMap.has(col)) totalCells++;
      rowMap.set(col, value);
    };

    const setNumber = (row: number, col: number, format: number, value: number) =>
      setCell(row, col, dates.text(value, format) ?? formatNumber(value));

    let cursor = sheetBof.nextOffset;
    let depth = 1;
    let pendingFormula: { row: number; col: number } | undefined;

    while (cursor < workbook.byteLength && depth > 0 && recordsSeen++ < MAX_RECORDS) {
      if ((recordsSeen & 0xff) === 0) checkAborted(signal);
      const rec = readRecord(workbook, view, cursor);
      if (!rec) break;

      if (rec.type === REC_BOF) {
        depth++;
        pendingFormula = undefined;
        cursor = rec.nextOffset;
        continue;
      }
      if (rec.type === REC_EOF) {
        depth--;
        pendingFormula = undefined;
        cursor = rec.nextOffset;
        continue;
      }
      if (depth !== 1) {
        cursor = rec.nextOffset;
        continue;
      }

      if (rec.type === REC_STRING && pendingFormula) {
        const { chunks, nextOffset } = collectContinued(workbook, view, rec, signal);
        const text = new ContinuedReader(chunks).readBiff8String(65_536);
        if (text !== undefined) setCell(pendingFormula.row, pendingFormula.col, text);
        pendingFormula = undefined;
        cursor = nextOffset;
        continue;
      }

      if (rec.type !== REC_SHRFMLA && rec.type !== REC_ARRAY && rec.type !== REC_TABLE) {
        pendingFormula = undefined;
      }

      const p = rec.payload;
      if (rec.type === REC_LABELSST && p.byteLength >= 10) {
        const pv = asDataView(p);
        const row = pv.getUint16(0, true);
        const col = pv.getUint16(2, true);
        const isst = pv.getUint32(6, true);
        const str = sst[isst];
        if (str !== undefined) setCell(row, col, str);
      } else if ((rec.type === REC_LABEL || rec.type === REC_RSTRING) && p.byteLength >= 9) {
        const pv = asDataView(p);
        const row = pv.getUint16(0, true);
        const col = pv.getUint16(2, true);
        const { chunks, nextOffset } = collectContinued(
          workbook,
          view,
          { ...rec, payload: p.subarray(6) },
          signal,
        );
        const text = new ContinuedReader(chunks).readBiff8String(65_536);
        if (text !== undefined) setCell(row, col, text);
        cursor = nextOffset;
        continue;
      } else if (rec.type === REC_NUMBER && p.byteLength >= 14) {
        const pv = asDataView(p);
        setNumber(
          pv.getUint16(0, true),
          pv.getUint16(2, true),
          pv.getUint16(4, true),
          pv.getFloat64(6, true),
        );
      } else if (rec.type === REC_RK && p.byteLength >= 10) {
        const pv = asDataView(p);
        setNumber(
          pv.getUint16(0, true),
          pv.getUint16(2, true),
          pv.getUint16(4, true),
          decodeRk(pv.getUint32(6, true)),
        );
      } else if (rec.type === REC_MULRK && p.byteLength >= 12) {
        const pv = asDataView(p);
        const row = pv.getUint16(0, true);
        const colFirst = pv.getUint16(2, true);
        const colLast = pv.getUint16(p.byteLength - 2, true);
        const count = colLast - colFirst + 1;
        if (count > 0 && 4 + count * 6 + 2 <= p.byteLength) {
          for (let i = 0; i < count; i++) {
            const at = 4 + i * 6;
            const value = decodeRk(pv.getUint32(at + 2, true));
            setNumber(row, colFirst + i, pv.getUint16(at, true), value);
          }
        }
      } else if (rec.type === REC_BOOLERR && p.byteLength >= 8) {
        const pv = asDataView(p);
        setCell(
          pv.getUint16(0, true),
          pv.getUint16(2, true),
          formatBoolErr(pv.getUint8(6), pv.getUint8(7) !== 0),
        );
      } else if (rec.type === REC_FORMULA && p.byteLength >= 14) {
        const pv = asDataView(p);
        const row = pv.getUint16(0, true);
        const col = pv.getUint16(2, true);
        if (pv.getUint16(12, true) === 0xffff) {
          const kind = pv.getUint8(6);
          if (kind === 0x00) {
            pendingFormula = { row, col };
          } else if (kind === 0x01) {
            setCell(row, col, formatBoolErr(pv.getUint8(8), false));
          } else if (kind === 0x02) {
            setCell(row, col, formatBoolErr(pv.getUint8(8), true));
          }
        } else {
          setNumber(row, col, pv.getUint16(4, true), pv.getFloat64(6, true));
        }
      }

      cursor = rec.nextOffset;
    }

    const rowIndices = [...rows.keys()].sort((a, b) => a - b);
    const lines: string[] = [];
    let sheetChars = 0;
    for (const rowIndex of rowIndices) {
      if (totalOutputChars + sheetChars >= LEGACY_CACHE_LIMIT) break;
      const rowMap = rows.get(rowIndex);
      if (!rowMap || rowMap.size === 0) continue;
      let maxCol = 0;
      for (const col of rowMap.keys()) {
        if (col > maxCol) maxCol = col;
      }
      const cells: string[] = [];
      for (let c = 0; c <= maxCol; c++) {
        cells.push(rowMap.get(c) ?? "");
      }
      const line = cells.join("\t");
      lines.push(line);
      sheetChars += line.length + 1;
    }

    const section = lines.length > 0 ? `[${sheet.name}]\n${lines.join("\n")}` : `[${sheet.name}]`;
    sheetSections.push(section);
    totalOutputChars += section.length + 2;
  }

  return toExtractedOffice(sheetSections.join("\n\n"), worksheetList.length);
}
