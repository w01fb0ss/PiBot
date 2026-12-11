import { openCfb } from "./cfb.ts";
import { extractRtfText, hasRtfSignature } from "./rtf.ts";
import type { ExtractedOffice } from "./types.ts";
import {
  asDataView,
  checkAborted,
  decodeCp1252,
  decodeUtf16Le,
  LEGACY_CACHE_LIMIT,
  LegacyExtractionError,
  toExtractedOffice,
} from "./types.ts";

const WORD_97_IDENT = 0xa5ec;
const WORD_97_MIN_FIB = 0x00c1;
const CLX_PAIR_INDEX = 33;
const MAX_CLX_RECORDS = 10_000;
const MAX_PIECES = 500_000;
const MAX_RAW_CHARS = LEGACY_CACHE_LIMIT + 65_536;

function cleanWordText(raw: string, signal?: AbortSignal): string {
  const out: string[] = [];
  // Track nested Word fields (\x13 instruction \x14 visible result \x15).
  const fieldInstructions: boolean[] = [];
  let hiddenDepth = 0;

  for (let i = 0; i < raw.length; i++) {
    if ((i & 0xfff) === 0) checkAborted(signal);
    const code = raw.charCodeAt(i);

    if (code === 0x13) {
      fieldInstructions.push(true);
      hiddenDepth++;
      continue;
    }
    if (code === 0x14) {
      if (fieldInstructions.length > 0 && fieldInstructions[fieldInstructions.length - 1]) {
        fieldInstructions[fieldInstructions.length - 1] = false;
        hiddenDepth = Math.max(0, hiddenDepth - 1);
      }
      continue;
    }
    if (code === 0x15) {
      const wasHidden = fieldInstructions.pop();
      if (wasHidden) hiddenDepth = Math.max(0, hiddenDepth - 1);
      continue;
    }
    if (hiddenDepth > 0) continue;

    if (code === 0x0d || code === 0x0b) {
      out.push("\n");
    } else if (code === 0x0c) {
      out.push("\n\n");
    } else if (code === 0x07) {
      // Word marks each table cell with \x07 and ends a table row with an extra \x07.
      if (i + 1 < raw.length && raw.charCodeAt(i + 1) === 0x07) {
        out.push("\n");
        i++;
      } else {
        out.push("\t");
      }
    } else if (code === 0x1e) {
      out.push("-");
    } else if (code === 0x1f) {
      // Optional hyphen.
    } else if (code === 0x09 || code === 0x0a) {
      out.push(raw[i] ?? "");
    } else if (code < 0x20) {
      // Strip embedded object/field/footnote anchor control characters.
    } else {
      out.push(raw[i] ?? "");
    }
  }

  return out
    .join("")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Extracts text in logical piece-table order from Word 97–2003 binary (.doc, MS-DOC)
 * and RTF-masquerading-as-.doc files.
 */
export function extractDocText(bytes: Uint8Array, signal?: AbortSignal): ExtractedOffice {
  checkAborted(signal);
  if (hasRtfSignature(bytes)) return extractRtfText(bytes, signal);

  const cfb = openCfb(bytes, signal);
  const wordDoc = cfb.readStream("WordDocument", signal);
  if (!wordDoc || wordDoc.byteLength < 34) throw new LegacyExtractionError("corrupt");

  const docView = asDataView(wordDoc);
  const wIdent = docView.getUint16(0, true);
  const nFib = docView.getUint16(2, true);
  if (wIdent !== WORD_97_IDENT || nFib < WORD_97_MIN_FIB) {
    throw new LegacyExtractionError("unsupported");
  }

  const flags = docView.getUint16(10, true);
  if ((flags & 0x0100) !== 0) throw new LegacyExtractionError("encrypted");
  const tableName = (flags & 0x0200) !== 0 ? "1Table" : "0Table";

  // Walk variable-length FIB sections per MS-DOC 2.5.1.
  let offset = 32;
  if (offset + 2 > wordDoc.byteLength) throw new LegacyExtractionError("corrupt");
  const csw = docView.getUint16(offset, true);
  offset += 2 + csw * 2;

  if (offset + 2 > wordDoc.byteLength) throw new LegacyExtractionError("corrupt");
  const cslw = docView.getUint16(offset, true);
  const fibRgLwOffset = offset + 2;
  offset = fibRgLwOffset + cslw * 4;

  if (offset + 2 > wordDoc.byteLength) throw new LegacyExtractionError("corrupt");
  const cbRgFcLcb = docView.getUint16(offset, true);
  const fibRgFcLcbOffset = offset + 2;

  if (
    cbRgFcLcb <= CLX_PAIR_INDEX ||
    fibRgFcLcbOffset + (CLX_PAIR_INDEX + 1) * 8 > wordDoc.byteLength
  ) {
    throw new LegacyExtractionError("corrupt");
  }

  const ccpText = cslw > 3 ? docView.getInt32(fibRgLwOffset + 12, true) : 0;
  const fcClx = docView.getUint32(fibRgFcLcbOffset + CLX_PAIR_INDEX * 8, true);
  const lcbClx = docView.getUint32(fibRgFcLcbOffset + CLX_PAIR_INDEX * 8 + 4, true);
  if (lcbClx === 0) throw new LegacyExtractionError("corrupt");

  const tableStream = cfb.readStream(tableName, signal);
  if (!tableStream || fcClx + lcbClx > tableStream.byteLength) {
    throw new LegacyExtractionError("corrupt");
  }

  const tableView = asDataView(tableStream);
  const clxEnd = fcClx + lcbClx;
  let pos = fcClx;
  let plcPcdOffset = -1;
  let plcPcdLength = 0;

  for (let count = 0; count < MAX_CLX_RECORDS && pos < clxEnd; count++) {
    checkAborted(signal);
    const clxt = tableStream[pos++];
    if (clxt === 0x01) {
      if (pos + 2 > clxEnd) throw new LegacyExtractionError("corrupt");
      const cbGrpprl = tableView.getUint16(pos, true);
      pos += 2 + cbGrpprl;
    } else if (clxt === 0x02) {
      if (pos + 4 > clxEnd) throw new LegacyExtractionError("corrupt");
      plcPcdLength = tableView.getUint32(pos, true);
      plcPcdOffset = pos + 4;
      break;
    } else {
      throw new LegacyExtractionError("corrupt");
    }
  }

  if (
    plcPcdOffset < 0 ||
    plcPcdLength < 4 ||
    (plcPcdLength - 4) % 12 !== 0 ||
    plcPcdOffset + plcPcdLength > clxEnd
  ) {
    throw new LegacyExtractionError("corrupt");
  }

  const pieceCount = (plcPcdLength - 4) / 12;
  if (pieceCount > MAX_PIECES) throw new LegacyExtractionError("limit");

  const pcdArrayOffset = plcPcdOffset + (pieceCount + 1) * 4;
  const mainParts: string[] = [];
  const extraParts: string[] = [];
  let collectedChars = 0;

  for (let i = 0; i < pieceCount && collectedChars < MAX_RAW_CHARS; i++) {
    if ((i & 0xff) === 0) checkAborted(signal);
    const cpStart = tableView.getUint32(plcPcdOffset + i * 4, true);
    const cpEnd = tableView.getUint32(plcPcdOffset + (i + 1) * 4, true);
    if (cpEnd < cpStart) throw new LegacyExtractionError("corrupt");
    const charCount = cpEnd - cpStart;
    if (charCount === 0) continue;

    const pcdBase = pcdArrayOffset + i * 8;
    const fcCompressed = tableView.getUint32(pcdBase + 2, true);
    const isCompressed = (fcCompressed & 0x40000000) !== 0;
    const fcValue = fcCompressed & 0x3fffffff;

    const room = MAX_RAW_CHARS - collectedChars;
    const takeChars = Math.min(charCount, room);
    let pieceText: string;

    if (isCompressed) {
      const byteStart = fcValue >>> 1;
      const byteEnd = byteStart + takeChars;
      if (byteStart > wordDoc.byteLength || byteEnd > wordDoc.byteLength) {
        throw new LegacyExtractionError("corrupt");
      }
      pieceText = decodeCp1252(wordDoc.subarray(byteStart, byteEnd));
    } else {
      const byteStart = fcValue;
      const byteEnd = byteStart + takeChars * 2;
      if (byteStart > wordDoc.byteLength || byteEnd > wordDoc.byteLength) {
        throw new LegacyExtractionError("corrupt");
      }
      pieceText = decodeUtf16Le(wordDoc.subarray(byteStart, byteEnd));
    }

    collectedChars += pieceText.length;

    if (ccpText > 0 && cpStart < ccpText && cpEnd > ccpText) {
      const splitAt = ccpText - cpStart;
      mainParts.push(pieceText.slice(0, splitAt));
      extraParts.push(pieceText.slice(splitAt));
    } else if (ccpText > 0 && cpStart >= ccpText) {
      extraParts.push(pieceText);
    } else {
      mainParts.push(pieceText);
    }
  }

  const mainText = cleanWordText(mainParts.join(""), signal);
  const extraText = cleanWordText(extraParts.join(""), signal);
  const combined = mainText && extraText ? `${mainText}\n\n${extraText}` : mainText || extraText;
  return toExtractedOffice(combined, 0);
}
