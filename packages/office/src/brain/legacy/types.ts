/** Same shape as the brain's ExtractedOffice; this code runs in a worker and stays clear of it. */
export interface ExtractedOffice {
  text: string;
  totalChars: number;
  scanned: boolean;
  pages: number;
}

export const LEGACY_MAX_INPUT_BYTES = 20 * 1024 * 1024;
export const LEGACY_CACHE_LIMIT = 1_000_000;

export type LegacyErrorReason = "encrypted" | "unsupported" | "corrupt" | "limit";

export class LegacyExtractionError extends Error {
  readonly reason: LegacyErrorReason;
  constructor(reason: LegacyErrorReason) {
    super(reason);
    this.name = "LegacyExtractionError";
    this.reason = reason;
  }
}

export type LegacyExtractionOutcome =
  | { status: "ok"; extracted: ExtractedOffice }
  | { status: "encrypted" }
  | { status: "unsupported" };

const utf16leDecoder = new TextDecoder("utf-16le");
const cp1252Decoder = new TextDecoder("windows-1252");
const decoderCache = new Map<string, TextDecoder>();

const CODEPAGE_LABELS: Record<number, string> = {
  874: "windows-874",
  932: "shift_jis",
  936: "gbk",
  949: "euc-kr",
  950: "big5",
  1250: "windows-1250",
  1251: "windows-1251",
  1252: "windows-1252",
  1253: "windows-1253",
  1254: "windows-1254",
  1255: "windows-1255",
  1256: "windows-1256",
  1257: "windows-1257",
  1258: "windows-1258",
  65001: "utf-8",
};

export function decodeUtf16Le(bytes: Uint8Array): string {
  return utf16leDecoder.decode(bytes);
}

export function decodeCp1252(bytes: Uint8Array): string {
  return cp1252Decoder.decode(bytes);
}

export function decodeCodepage(bytes: Uint8Array, codepage: number): string {
  const label = CODEPAGE_LABELS[codepage];
  if (!label || label === "windows-1252") return cp1252Decoder.decode(bytes);
  let decoder = decoderCache.get(label);
  if (!decoder) {
    try {
      decoder = new TextDecoder(label);
    } catch {
      decoder = cp1252Decoder;
    }
    decoderCache.set(label, decoder);
  }
  return decoder.decode(bytes);
}

export function asDataView(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

export function checkAborted(signal?: AbortSignal) {
  signal?.throwIfAborted();
}

export function toExtractedOffice(text: string, pages = 0): ExtractedOffice {
  return {
    text: text.slice(0, LEGACY_CACHE_LIMIT),
    totalChars: text.length,
    scanned: false,
    pages,
  };
}
