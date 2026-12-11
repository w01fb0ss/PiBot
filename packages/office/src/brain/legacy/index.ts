import type { LegacyOfficeFormat } from "@pibot/protocol-base";
import { extractDocText } from "./doc.ts";
import { extractPptText } from "./ppt.ts";
import { extractRtfText } from "./rtf.ts";
import { LegacyExtractionError, type LegacyExtractionOutcome } from "./types.ts";
import { extractXlsText } from "./xls.ts";

export { openCfb } from "./cfb.ts";
export { extractDocText } from "./doc.ts";
export { extractPptText } from "./ppt.ts";
export { extractRtfText, hasRtfSignature } from "./rtf.ts";
export {
  LEGACY_CACHE_LIMIT,
  LEGACY_MAX_INPUT_BYTES,
  type LegacyErrorReason,
  LegacyExtractionError,
  type LegacyExtractionOutcome,
} from "./types.ts";
export { extractXlsText } from "./xls.ts";

export function isPureJsLegacyFormat(
  format: LegacyOfficeFormat,
): format is "doc" | "xls" | "ppt" | "rtf" {
  return format === "doc" || format === "xls" || format === "ppt" || format === "rtf";
}

export function extractLegacyOffice(
  bytes: Uint8Array,
  format: LegacyOfficeFormat,
  signal?: AbortSignal,
): LegacyExtractionOutcome {
  try {
    if (format === "doc") return { status: "ok", extracted: extractDocText(bytes, signal) };
    if (format === "xls") return { status: "ok", extracted: extractXlsText(bytes, signal) };
    if (format === "ppt") return { status: "ok", extracted: extractPptText(bytes, signal) };
    if (format === "rtf") return { status: "ok", extracted: extractRtfText(bytes, signal) };
    return { status: "unsupported" };
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof LegacyExtractionError && error.reason === "encrypted") {
      return { status: "encrypted" };
    }
    return { status: "unsupported" };
  }
}
