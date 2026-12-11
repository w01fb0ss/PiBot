import type { ExtractedOffice } from "./types.ts";
import {
  checkAborted,
  decodeCodepage,
  LEGACY_CACHE_LIMIT,
  LEGACY_MAX_INPUT_BYTES,
  LegacyExtractionError,
  toExtractedOffice,
} from "./types.ts";

const MAX_GROUP_DEPTH = 256;
const MAX_RTF_OUTPUT = LEGACY_CACHE_LIMIT + 1024;

const SKIP_DESTINATIONS = new Set([
  "fonttbl",
  "colortbl",
  "stylesheet",
  "info",
  "pict",
  "object",
  "header",
  "footer",
  "headerl",
  "headerr",
  "headerf",
  "footerl",
  "footerr",
  "footerf",
  "footnote",
  "themedata",
  "colorschememapping",
  "latentstyles",
  "datastore",
  "xmlnstbl",
  "mmathpr",
  "listtable",
  "listoverridetable",
  "rsidtbl",
  "generator",
  "blipuid",
  "panose",
  "fldinst",
  "bkmkstart",
  "bkmkend",
  "xe",
  "tc",
  "rxe",
]);

function skipLeadingWhitespace(bytes: Uint8Array): number {
  let i = 0;
  // Skip UTF-8 BOM if present.
  if (bytes.byteLength >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    i = 3;
  }
  while (i < bytes.byteLength) {
    const b = bytes[i];
    if (b === 0x20 || b === 0x09 || b === 0x0d || b === 0x0a) i++;
    else break;
  }
  return i;
}

export function hasRtfSignature(bytes: Uint8Array): boolean {
  const start = skipLeadingWhitespace(bytes);
  if (start + 5 > bytes.byteLength) return false;
  return (
    bytes[start] === 0x7b && // {
    bytes[start + 1] === 0x5c && // \
    bytes[start + 2] === 0x72 && // r
    bytes[start + 3] === 0x74 && // t
    bytes[start + 4] === 0x66 // f
  );
}

function hexValue(b: number): number {
  if (b >= 0x30 && b <= 0x39) return b - 0x30;
  if (b >= 0x41 && b <= 0x46) return b - 0x41 + 10;
  if (b >= 0x61 && b <= 0x66) return b - 0x61 + 10;
  return -1;
}

/** Font character sets (`\fcharsetN`) that name a code page; the rest use the document's. */
const CHARSET_CODEPAGES: Record<number, number> = {
  128: 932,
  129: 949,
  134: 936,
  136: 950,
  161: 1253,
  162: 1254,
  163: 1258,
  177: 1255,
  178: 1256,
  186: 1257,
  204: 1251,
  222: 874,
  238: 1250,
};
const DOUBLE_BYTE = new Set([932, 936, 949, 950]);

/** The bytes end with the first half of a two-byte character. */
function endsWithLeadByte(bytes: readonly number[], codepage: number): boolean {
  if (!DOUBLE_BYTE.has(codepage)) return false;
  let lead = false;
  for (const byte of bytes) {
    // Shift_JIS has one-byte katakana between its two lead ranges.
    const katakana = codepage === 932 && byte >= 0xa0 && byte <= 0xdf;
    lead = !lead && byte >= 0x81 && byte <= 0xfe && !katakana;
  }
  return lead;
}

function isAsciiLetter(b: number): boolean {
  return (b >= 0x41 && b <= 0x5a) || (b >= 0x61 && b <= 0x7a);
}

function isAsciiDigit(b: number): boolean {
  return b >= 0x30 && b <= 0x39;
}

/**
 * Pure-JS RTF text extractor supporting Unicode (\uN), CJK/ANSI codepages (\ansicpg + \'hh),
 * ignorable destinations (\*), and nested groups with strict bounds.
 */
export function extractRtfText(bytes: Uint8Array, signal?: AbortSignal): ExtractedOffice {
  checkAborted(signal);
  if (bytes.byteLength > LEGACY_MAX_INPUT_BYTES) throw new LegacyExtractionError("limit");
  if (!hasRtfSignature(bytes)) throw new LegacyExtractionError("unsupported");

  interface GroupState {
    uc: number;
    skip: boolean;
    fontTable: boolean;
    font?: number;
  }

  const stack: GroupState[] = [{ uc: 1, skip: false, fontTable: false }];
  const fontCodepages = new Map<number, number>();
  let defaultFont: number | undefined;
  let tableFont: number | undefined;
  let codepage = 1252;
  let pendingHex: number[] = [];
  const out: string[] = [];
  let totalLen = 0;
  let ignorable = false;
  let skipChars = 0;

  const append = (chunk: string) => {
    if (!chunk || totalLen >= MAX_RTF_OUTPUT) return;
    const room = MAX_RTF_OUTPUT - totalLen;
    const slice = chunk.length > room ? chunk.slice(0, room) : chunk;
    out.push(slice);
    totalLen += slice.length;
  };

  const flushHex = () => {
    if (!pendingHex.length) return;
    const raw = Uint8Array.from(pendingHex);
    pendingHex = [];
    append(decodeCodepage(raw, activeCodepage()));
  };

  const current = (): GroupState =>
    stack[stack.length - 1] ?? { uc: 1, skip: false, fontTable: false };
  const activeCodepage = () => {
    const font = current().font ?? defaultFont;
    return (font === undefined ? undefined : fontCodepages.get(font)) ?? codepage;
  };

  let i = skipLeadingWhitespace(bytes);
  const len = bytes.byteLength;

  while (i < len && totalLen < MAX_RTF_OUTPUT) {
    if ((i & 0xfff) === 0) checkAborted(signal);
    const b = bytes[i] ?? 0;

    if (b === 0x7b) {
      // '{'
      flushHex();
      if (stack.length >= MAX_GROUP_DEPTH) throw new LegacyExtractionError("limit");
      const top = current();
      stack.push({ ...top });
      ignorable = false;
      i++;
      continue;
    }

    if (b === 0x7d) {
      // '}'
      flushHex();
      if (stack.length > 1) stack.pop();
      ignorable = false;
      i++;
      continue;
    }

    if (b === 0x0d || b === 0x0a) {
      i++;
      continue;
    }

    if (b === 0x5c) {
      // '\'
      i++;
      if (i >= len) break;
      const next = bytes[i] ?? 0;

      // Control symbol (non-letter).
      if (!isAsciiLetter(next)) {
        if (next === 0x27 && i + 2 < len) {
          // \'hh hex-encoded byte in active codepage.
          const hi = hexValue(bytes[i + 1] ?? 0);
          const lo = hexValue(bytes[i + 2] ?? 0);
          i += 3;
          if (hi >= 0 && lo >= 0 && !current().skip) {
            if (skipChars > 0) {
              skipChars--;
            } else {
              pendingHex.push((hi << 4) | lo);
            }
          }
          continue;
        }
        // The second half of a two-byte character may itself be one of the escaped characters.
        const escaped = next === 0x5c || next === 0x7b || next === 0x7d;
        if (escaped && skipChars === 0 && endsWithLeadByte(pendingHex, activeCodepage())) {
          pendingHex.push(next);
          i++;
          continue;
        }
        flushHex();
        i++;
        if (next === 0x2a) {
          // \* marks an ignorable destination.
          ignorable = true;
          continue;
        }
        if (current().skip) continue;
        if (next === 0x5c || next === 0x7b || next === 0x7d) {
          if (skipChars > 0) skipChars--;
          else append(String.fromCharCode(next));
        } else if (next === 0x7e) {
          append(" ");
        } else if (next === 0x5f) {
          append("-");
        } else if (next === 0x0d || next === 0x0a) {
          append("\n");
        }
        continue;
      }

      // Control word: ASCII letters followed by optional signed integer parameter.
      flushHex();
      const wordStart = i;
      while (i < len && i - wordStart < 32 && isAsciiLetter(bytes[i] ?? 0)) i++;
      let word = "";
      for (let k = wordStart; k < i; k++) word += String.fromCharCode(bytes[k] ?? 0);
      word = word.toLowerCase();

      let hasParam = false;
      let paramSign = 1;
      let param = 0;
      if (i < len && bytes[i] === 0x2d) {
        paramSign = -1;
        i++;
      }
      const digitsStart = i;
      while (i < len && i - digitsStart < 12 && isAsciiDigit(bytes[i] ?? 0)) {
        param = param * 10 + ((bytes[i] ?? 0x30) - 0x30);
        i++;
        hasParam = true;
      }
      if (hasParam) param *= paramSign;
      // A single space delimits a control word.
      if (i < len && bytes[i] === 0x20) i++;

      const top = current();
      // Raw bytes, also inside skipped pictures: never read them as RTF.
      if (word === "bin" && hasParam && param > 0) {
        i = Math.min(len, i + param);
        continue;
      }
      if (ignorable) {
        top.skip = true;
        ignorable = false;
        continue;
      }
      if (SKIP_DESTINATIONS.has(word)) {
        top.skip = true;
        if (word === "fonttbl") top.fontTable = true;
        continue;
      }
      if (word === "deff" && hasParam) {
        defaultFont = param;
        continue;
      }
      if (word === "f" && hasParam) {
        if (top.fontTable) tableFont = param;
        else top.font = param;
        continue;
      }
      if (word === "fcharset" && hasParam && top.fontTable && tableFont !== undefined) {
        const mapped = CHARSET_CODEPAGES[param];
        if (mapped !== undefined && fontCodepages.size < 4096) fontCodepages.set(tableFont, mapped);
        continue;
      }
      if (word === "plain") {
        top.font = undefined;
        continue;
      }
      if (word === "ansicpg" && hasParam && param > 0) {
        codepage = param;
        continue;
      }
      if (word === "uc" && hasParam && param >= 0) {
        top.uc = Math.min(param, 16);
        continue;
      }
      if (top.skip) continue;

      if (word === "u" && hasParam) {
        const codeUnit = param < 0 ? param + 65536 : param;
        if (codeUnit >= 0 && codeUnit <= 0xffff) {
          append(String.fromCharCode(codeUnit));
        }
        skipChars = top.uc;
      } else if (word === "par" || word === "line" || word === "sect") {
        append("\n");
      } else if (word === "tab" || word === "cell" || word === "nestcell") {
        append("\t");
      } else if (word === "row") {
        append("\n");
      } else if (word === "page") {
        append("\n\n");
      } else if (word === "emdash") {
        append("—");
      } else if (word === "endash") {
        append("–");
      } else if (word === "lquote") {
        append("‘");
      } else if (word === "rquote") {
        append("’");
      } else if (word === "ldblquote") {
        append("“");
      } else if (word === "rdblquote") {
        append("”");
      } else if (word === "bullet") {
        append("•");
      }
      continue;
    }

    // Plain character byte (or the second half of a two-byte character started by \'hh).
    if (b < 0x80 && !endsWithLeadByte(pendingHex, activeCodepage())) flushHex();
    else if (pendingHex.length && skipChars === 0 && !current().skip) {
      pendingHex.push(b);
      i++;
      continue;
    }
    if (!current().skip) {
      if (skipChars > 0) {
        skipChars--;
      } else if (b >= 0x20 && b < 0x80) {
        append(String.fromCharCode(b));
      } else if (b >= 0x80) {
        pendingHex.push(b);
      }
    }
    i++;
  }

  flushHex();
  const normalized = out
    .join("")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return toExtractedOffice(normalized, 0);
}
