import { openCfb } from "./cfb.ts";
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

const RT_DOCUMENT = 0x03e8;
const RT_SLIDE = 0x03ee;
const RT_NOTES = 0x03f0;
const RT_NOTES_ATOM = 0x03f1;
const RT_ENVIRONMENT = 0x03f2;
const RT_SLIDE_PERSIST_ATOM = 0x03f3;
const RT_EX_OBJ_LIST = 0x0409;
const RT_PP_DRAWING = 0x040c;
const RT_FONT_COLLECTION = 0x07d5;
const RT_TEXT_HEADER_ATOM = 0x0f9f;
const RT_TEXT_CHARS_ATOM = 0x0fa0;
const RT_TEXT_BYTES_ATOM = 0x0fa8;
const RT_CSTRING = 0x0fba;
const RT_SLIDE_LIST_WITH_TEXT = 0x0ff0;
const RT_USER_EDIT_ATOM = 0x0ff5;
const RT_CURRENT_USER_ATOM = 0x0ff6;
const RT_PERSIST_DIRECTORY_ATOM = 0x1772;
const RT_CRYPT_SESSION_10 = 0x2f14;
const RT_CLIENT_TEXTBOX = 0xf00d;

const ENCRYPTED_USER_TOKEN = 0xf3d1c4df;
const MAX_DEPTH = 32;
const MAX_EDITS = 256;
const MAX_RECORDS = 500_000;
const MAX_SLIDES = 2000;
const TX_TYPE_NOTES = 2;

interface PptHeader {
  recVer: number;
  recInstance: number;
  recType: number;
  recLen: number;
  payloadStart: number;
  payloadEnd: number;
}

function readHeader(
  stream: Uint8Array,
  view: DataView,
  offset: number,
  limit: number,
): PptHeader | undefined {
  if (offset + 8 > limit || offset + 8 > stream.byteLength) return undefined;
  const verAndInst = view.getUint16(offset, true);
  const recType = view.getUint16(offset + 2, true);
  const recLen = view.getUint32(offset + 4, true);
  const payloadStart = offset + 8;
  const payloadEnd = payloadStart + recLen;
  if (payloadEnd > limit || payloadEnd > stream.byteLength) return undefined;
  return {
    recVer: verAndInst & 0x000f,
    recInstance: verAndInst >>> 4,
    recType,
    recLen,
    payloadStart,
    payloadEnd,
  };
}

function isContainerRecord(header: PptHeader): boolean {
  return (
    header.recVer === 0x0f ||
    header.recType === RT_PP_DRAWING ||
    header.recType === RT_CLIENT_TEXTBOX
  );
}

function cleanPptText(raw: string): string {
  const out: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code === 0x0d || code === 0x0b) {
      out.push("\n");
    } else if (code === 0x09 || code === 0x0a) {
      out.push(raw[i] ?? "");
    } else if (code >= 0x20) {
      out.push(raw[i] ?? "");
    }
  }
  return out
    .join("")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function decodeTextAtom(stream: Uint8Array, header: PptHeader): string | undefined {
  const slice = stream.subarray(header.payloadStart, header.payloadEnd);
  if (header.recType === RT_TEXT_CHARS_ATOM || header.recType === RT_CSTRING) {
    const usable = slice.byteLength & ~1;
    if (usable === 0) return undefined;
    const text = cleanPptText(decodeUtf16Le(slice.subarray(0, usable)));
    return text || undefined;
  }
  if (header.recType === RT_TEXT_BYTES_ATOM) {
    if (slice.byteLength === 0) return undefined;
    const text = cleanPptText(decodeCp1252(slice));
    return text || undefined;
  }
  return undefined;
}

function parseCurrentUserOffset(currentUser: Uint8Array): number | undefined {
  if (currentUser.byteLength < 8) return undefined;
  const view = asDataView(currentUser);
  const header = readHeader(currentUser, view, 0, currentUser.byteLength);
  if (!header || header.recType !== RT_CURRENT_USER_ATOM || header.recLen < 12) return undefined;
  const headerToken = view.getUint32(header.payloadStart + 4, true);
  if (headerToken === ENCRYPTED_USER_TOKEN) throw new LegacyExtractionError("encrypted");
  return view.getUint32(header.payloadStart + 8, true);
}

function buildPersistDirectory(
  stream: Uint8Array,
  view: DataView,
  currentEditOffset: number,
  signal?: AbortSignal,
): { persistOffsets: Map<number, number>; docPersistId?: number } {
  const edits: { persistDirOffset: number; docPersistId: number }[] = [];
  const visited = new Set<number>();
  let editOffset = currentEditOffset;

  for (let i = 0; i < MAX_EDITS && editOffset < stream.byteLength; i++) {
    checkAborted(signal);
    if (visited.has(editOffset)) break;
    visited.add(editOffset);

    const header = readHeader(stream, view, editOffset, stream.byteLength);
    if (!header || header.recType !== RT_USER_EDIT_ATOM || header.recLen < 20) break;

    const lastEditOffset = view.getUint32(header.payloadStart + 8, true);
    const persistDirOffset = view.getUint32(header.payloadStart + 12, true);
    const docPersistId = view.getUint32(header.payloadStart + 16, true);
    edits.push({ persistDirOffset, docPersistId });

    if (lastEditOffset === 0) break;
    editOffset = lastEditOffset;
  }

  const persistOffsets = new Map<number, number>();
  const applied = new Set<number>();
  // Apply oldest edit first so newer incremental saves override earlier offsets.
  for (let e = edits.length - 1; e >= 0; e--) {
    checkAborted(signal);
    const edit = edits[e];
    if (!edit || edit.persistDirOffset >= stream.byteLength) continue;
    // A damaged file may point every edit at the same large directory.
    if (applied.has(edit.persistDirOffset)) continue;
    applied.add(edit.persistDirOffset);
    const header = readHeader(stream, view, edit.persistDirOffset, stream.byteLength);
    if (!header || header.recType !== RT_PERSIST_DIRECTORY_ATOM) continue;

    let pos = header.payloadStart;
    while (pos + 4 <= header.payloadEnd) {
      const entry = view.getUint32(pos, true);
      pos += 4;
      const persistId = entry & 0x000fffff;
      const count = (entry >>> 20) & 0x00000fff;
      if (pos + count * 4 > header.payloadEnd) break;
      for (let i = 0; i < count; i++) {
        persistOffsets.set(persistId + i, view.getUint32(pos + i * 4, true));
      }
      pos += count * 4;
    }
  }

  return { persistOffsets, docPersistId: edits[0]?.docPersistId };
}

interface WalkBudget {
  records: number;
  chars: number;
}

function collectContainerTexts(
  stream: Uint8Array,
  view: DataView,
  start: number,
  end: number,
  depth: number,
  out: string[],
  budget: WalkBudget,
  includeCString: boolean,
  signal?: AbortSignal,
  onlyTextType?: number,
): void {
  if (depth > MAX_DEPTH || budget.chars >= LEGACY_CACHE_LIMIT) return;
  let pos = start;
  // A TextHeaderAtom precedes its text atom in the same container and says what the text is for.
  let textType: number | undefined;

  while (pos + 8 <= end && budget.records++ < MAX_RECORDS && budget.chars < LEGACY_CACHE_LIMIT) {
    if ((budget.records & 0xff) === 0) checkAborted(signal);
    const header = readHeader(stream, view, pos, end);
    if (!header) break;

    if (header.recType === RT_CRYPT_SESSION_10) {
      throw new LegacyExtractionError("encrypted");
    }

    if (header.recType === RT_TEXT_HEADER_ATOM && header.recLen >= 4) {
      textType = view.getUint32(header.payloadStart, true);
    } else if (header.recType === RT_TEXT_CHARS_ATOM || header.recType === RT_TEXT_BYTES_ATOM) {
      const text =
        onlyTextType === undefined || textType === onlyTextType
          ? decodeTextAtom(stream, header)
          : undefined;
      if (text) {
        out.push(text);
        budget.chars += text.length;
      }
    } else if (includeCString && header.recType === RT_CSTRING) {
      const text = decodeTextAtom(stream, header);
      if (text) {
        out.push(text);
        budget.chars += text.length;
      }
    } else if (
      isContainerRecord(header) &&
      header.recType !== RT_FONT_COLLECTION &&
      header.recType !== RT_ENVIRONMENT &&
      header.recType !== RT_EX_OBJ_LIST
    ) {
      collectContainerTexts(
        stream,
        view,
        header.payloadStart,
        header.payloadEnd,
        depth + 1,
        out,
        budget,
        includeCString,
        signal,
        onlyTextType,
      );
    }

    pos = header.payloadEnd;
  }
}

interface SlideBucket {
  persistIdRef?: number;
  slideId?: number;
  texts: string[];
  notes?: string[];
}

function parseSlideListWithText(
  stream: Uint8Array,
  view: DataView,
  start: number,
  end: number,
  budget: WalkBudget,
  signal?: AbortSignal,
): SlideBucket[] {
  const slides: SlideBucket[] = [];
  let current: SlideBucket | undefined;
  let pos = start;

  while (pos + 8 <= end && budget.records++ < MAX_RECORDS && budget.chars < LEGACY_CACHE_LIMIT) {
    if ((budget.records & 0xff) === 0) checkAborted(signal);
    const header = readHeader(stream, view, pos, end);
    if (!header) break;

    if (header.recType === RT_CRYPT_SESSION_10) {
      throw new LegacyExtractionError("encrypted");
    }

    if (header.recType === RT_SLIDE_PERSIST_ATOM) {
      if (slides.length >= MAX_SLIDES) break;
      const persistIdRef =
        header.recLen >= 4 ? view.getUint32(header.payloadStart, true) : undefined;
      const slideId =
        header.recLen >= 16 ? view.getUint32(header.payloadStart + 12, true) : undefined;
      current = { persistIdRef, slideId, texts: [] };
      slides.push(current);
    } else if (
      header.recType === RT_TEXT_CHARS_ATOM ||
      header.recType === RT_TEXT_BYTES_ATOM ||
      header.recType === RT_CSTRING
    ) {
      const text = decodeTextAtom(stream, header);
      if (text) {
        if (!current) {
          current = { texts: [] };
          slides.push(current);
        }
        current.texts.push(text);
        budget.chars += text.length;
      }
    }

    pos = header.payloadEnd;
  }

  return slides;
}

function extractSlidesFromDocument(
  stream: Uint8Array,
  view: DataView,
  docHeader: PptHeader,
  persistOffsets: Map<number, number>,
  budget: WalkBudget,
  signal?: AbortSignal,
): SlideBucket[] {
  let slides: SlideBucket[] = [];
  let notesPages: SlideBucket[] = [];
  let pos = docHeader.payloadStart;

  while (pos + 8 <= docHeader.payloadEnd && budget.records++ < MAX_RECORDS) {
    if ((budget.records & 0xff) === 0) checkAborted(signal);
    const header = readHeader(stream, view, pos, docHeader.payloadEnd);
    if (!header) break;

    if (header.recType === RT_CRYPT_SESSION_10) {
      throw new LegacyExtractionError("encrypted");
    }

    if (header.recType === RT_SLIDE_LIST_WITH_TEXT && header.recInstance === 0) {
      slides = parseSlideListWithText(
        stream,
        view,
        header.payloadStart,
        header.payloadEnd,
        budget,
        signal,
      );
    } else if (header.recType === RT_SLIDE_LIST_WITH_TEXT && header.recInstance === 2) {
      notesPages = parseSlideListWithText(
        stream,
        view,
        header.payloadStart,
        header.payloadEnd,
        budget,
        signal,
      );
    }

    pos = header.payloadEnd;
  }

  for (const slide of slides) {
    if (slide.persistIdRef === undefined) continue;
    const slideOffset = persistOffsets.get(slide.persistIdRef);
    if (slideOffset === undefined || slideOffset >= stream.byteLength) continue;
    const slideHeader = readHeader(stream, view, slideOffset, stream.byteLength);
    if (!slideHeader || slideHeader.recType !== RT_SLIDE) continue;
    const shapeTexts: string[] = [];
    collectContainerTexts(
      stream,
      view,
      slideHeader.payloadStart,
      slideHeader.payloadEnd,
      0,
      shapeTexts,
      budget,
      false,
      signal,
    );
    const existing = new Set(slide.texts);
    for (const text of shapeTexts) {
      if (!existing.has(text)) {
        slide.texts.push(text);
        existing.add(text);
      }
    }
  }

  attachSpeakerNotes(stream, view, slides, notesPages, persistOffsets, budget, signal);
  return slides;
}

/** Speaker notes live in their own NotesContainers, linked back to a slide by its slide id. */
function attachSpeakerNotes(
  stream: Uint8Array,
  view: DataView,
  slides: SlideBucket[],
  notesPages: SlideBucket[],
  persistOffsets: Map<number, number>,
  budget: WalkBudget,
  signal?: AbortSignal,
): void {
  const bySlideId = new Map<number, SlideBucket>();
  for (const slide of slides) if (slide.slideId !== undefined) bySlideId.set(slide.slideId, slide);
  for (const page of notesPages) {
    if (page.persistIdRef === undefined) continue;
    const offset = persistOffsets.get(page.persistIdRef);
    if (offset === undefined) continue;
    const notes = readHeader(stream, view, offset, stream.byteLength);
    if (!notes || notes.recType !== RT_NOTES) continue;
    const atom = readHeader(stream, view, notes.payloadStart, notes.payloadEnd);
    if (!atom || atom.recType !== RT_NOTES_ATOM || atom.recLen < 4) continue;
    const slide = bySlideId.get(view.getUint32(atom.payloadStart, true));
    if (!slide) continue;
    // Only the notes body: header, footer and slide-number placeholders carry their own text.
    const texts: string[] = [];
    collectContainerTexts(
      stream,
      view,
      notes.payloadStart,
      notes.payloadEnd,
      0,
      texts,
      budget,
      false,
      signal,
      TX_TYPE_NOTES,
    );
    if (texts.length > 0) slide.notes = texts;
  }
}

/**
 * Extracts slide text from PowerPoint 97–2003 binary presentations (.ppt, MS-PPT).
 */
export function extractPptText(bytes: Uint8Array, signal?: AbortSignal): ExtractedOffice {
  checkAborted(signal);
  const cfb = openCfb(bytes, signal);

  const currentUser = cfb.readStream("Current User", signal);
  const currentEditOffset = currentUser ? parseCurrentUserOffset(currentUser) : undefined;

  const pptDoc = cfb.readStream("PowerPoint Document", signal);
  if (!pptDoc || pptDoc.byteLength < 8) throw new LegacyExtractionError("corrupt");

  const view = asDataView(pptDoc);
  const budget: WalkBudget = { records: 0, chars: 0 };

  // Scan top-level records for encryption markers first, and collect fallback containers.
  const topSlideLists: SlideBucket[] = [];
  const topSlides: SlideBucket[] = [];
  let scanPos = 0;
  let scanRecords = 0;

  while (scanPos + 8 <= pptDoc.byteLength && scanRecords++ < MAX_RECORDS) {
    if ((scanRecords & 0xff) === 0) checkAborted(signal);
    const header = readHeader(pptDoc, view, scanPos, pptDoc.byteLength);
    if (!header) break;
    if (header.recType === RT_CRYPT_SESSION_10) throw new LegacyExtractionError("encrypted");
    scanPos = header.payloadEnd;
  }

  // Primary path: follow CurrentUser -> UserEditAtom -> PersistDirectoryAtom -> DocumentContainer.
  let slides: SlideBucket[] = [];
  if (currentEditOffset !== undefined && currentEditOffset < pptDoc.byteLength) {
    const { persistOffsets, docPersistId } = buildPersistDirectory(
      pptDoc,
      view,
      currentEditOffset,
      signal,
    );
    const docOffset = docPersistId !== undefined ? persistOffsets.get(docPersistId) : undefined;
    if (docOffset !== undefined && docOffset < pptDoc.byteLength) {
      const docHeader = readHeader(pptDoc, view, docOffset, pptDoc.byteLength);
      if (docHeader && docHeader.recType === RT_DOCUMENT) {
        slides = extractSlidesFromDocument(pptDoc, view, docHeader, persistOffsets, budget, signal);
      }
    }
  }

  // Fallback path for minimal/synthetic PPT streams without UserEditAtom persist tables.
  if (slides.length === 0) {
    let pos = 0;
    while (pos + 8 <= pptDoc.byteLength && budget.records++ < MAX_RECORDS) {
      if ((budget.records & 0xff) === 0) checkAborted(signal);
      const header = readHeader(pptDoc, view, pos, pptDoc.byteLength);
      if (!header) break;

      if (header.recType === RT_DOCUMENT) {
        const found = extractSlidesFromDocument(pptDoc, view, header, new Map(), budget, signal);
        for (const item of found) {
          if (topSlideLists.length < MAX_SLIDES) topSlideLists.push(item);
        }
      } else if (header.recType === RT_SLIDE_LIST_WITH_TEXT && header.recInstance === 0) {
        const found = parseSlideListWithText(
          pptDoc,
          view,
          header.payloadStart,
          header.payloadEnd,
          budget,
          signal,
        );
        for (const item of found) {
          if (topSlideLists.length < MAX_SLIDES) topSlideLists.push(item);
        }
      } else if (header.recType === RT_SLIDE && topSlides.length < MAX_SLIDES) {
        const texts: string[] = [];
        collectContainerTexts(
          pptDoc,
          view,
          header.payloadStart,
          header.payloadEnd,
          0,
          texts,
          budget,
          false,
          signal,
        );
        topSlides.push({ texts });
      }

      pos = header.payloadEnd;
    }

    if (topSlideLists.length > 0) {
      slides = topSlideLists;
      if (topSlides.length === slides.length) {
        for (let i = 0; i < slides.length; i++) {
          const target = slides[i];
          const extra = topSlides[i];
          if (!target || !extra) continue;
          const existing = new Set(target.texts);
          for (const text of extra.texts) {
            if (!existing.has(text)) {
              target.texts.push(text);
              existing.add(text);
            }
          }
        }
      }
    } else if (topSlides.length > 0) {
      slides = topSlides;
    } else {
      const looseTexts: string[] = [];
      collectContainerTexts(
        pptDoc,
        view,
        0,
        pptDoc.byteLength,
        0,
        looseTexts,
        budget,
        true,
        signal,
      );
      if (looseTexts.length > 0) slides = [{ texts: looseTexts }];
    }
  }

  const sections = slides
    .map((slide, index) => {
      const notes = slide.notes?.join("\n").trim();
      const body = [slide.texts.join("\n").trim(), notes ? `[Notes]\n${notes}` : ""]
        .filter(Boolean)
        .join("\n\n");
      return body ? `[Slide ${index + 1}]\n${body}` : "";
    })
    .filter(Boolean);

  return toExtractedOffice(sections.join("\n\n"), slides.length);
}
