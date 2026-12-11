// Excel stores a date as a day number; only the cell's number format says it is one.
import { asDataView } from "./types.ts";

const DAY_MS = 86_400_000;
const MAX_FORMATS = 8192;

/** Built-in number formats that show a date, a time or both (ECMA-376 18.8.30, with CJK). */
function builtInDate(format: number): boolean {
  return (
    (format >= 14 && format <= 22) ||
    (format >= 27 && format <= 36) ||
    (format >= 45 && format <= 47) ||
    (format >= 50 && format <= 58)
  );
}

function customDate(code: string): boolean {
  // Only the part for positive numbers; quoted text, escapes, colours and locales are not codes.
  const bare = (code.split(";", 1)[0] ?? "")
    .replace(/"[^"]*"/g, "")
    .replace(/[\\_*]./g, "")
    .replace(/\[(?!h+\]|m+\]|s+\])[^\]]*\]/gi, "");
  return !/general/i.test(bare) && /[ymdhs]/i.test(bare);
}

export class XlsDates {
  private readonly custom = new Map<number, boolean>();
  private readonly cellFormats: number[] = [];
  date1904 = false;

  addFormat(payload: Uint8Array, text: string | undefined) {
    if (payload.byteLength < 2 || text === undefined || this.custom.size >= MAX_FORMATS) return;
    this.custom.set(asDataView(payload).getUint16(0, true), customDate(text));
  }

  /** XF records, in order: a cell refers to them by position. */
  addCellFormat(payload: Uint8Array) {
    if (this.cellFormats.length >= MAX_FORMATS) return;
    this.cellFormats.push(payload.byteLength >= 4 ? asDataView(payload).getUint16(2, true) : 0);
  }

  /** The date or time a cell shows, or undefined when its number is just a number. */
  text(value: number, cellFormat: number): string | undefined {
    const format = this.cellFormats[cellFormat];
    if (format === undefined || !(this.custom.get(format) ?? builtInDate(format))) return undefined;
    if (!Number.isFinite(value) || value < 0 || value >= 2_958_466) return undefined;
    const whole = Math.floor(value);
    const seconds = Math.round((value - whole) * 86_400);
    // Excel counts a 29 February 1900 that never was.
    const days = this.date1904 ? whole + 1462 : whole < 60 ? whole + 1 : whole;
    const iso = new Date(Date.UTC(1899, 11, 30) + days * DAY_MS + seconds * 1000).toISOString();
    const time = iso.slice(17, 19) === "00" ? iso.slice(11, 16) : iso.slice(11, 19);
    if (whole === 0 && !this.date1904) return time;
    return seconds ? `${iso.slice(0, 10)} ${time}` : iso.slice(0, 10);
  }
}
