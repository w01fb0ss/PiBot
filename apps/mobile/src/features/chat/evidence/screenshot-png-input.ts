import {
  EVIDENCE_SCREENSHOT_MAX_EDGE,
  EVIDENCE_SCREENSHOT_MAX_PIXELS,
  IMAGE_LIMIT,
} from "@pibot/protocol-base";
import { hasPngSignature } from "fast-png";
import { Unzlib } from "fflate";

export type ScreenshotErrorCode =
  | "image_invalid"
  | "image_too_large"
  | "image_changed"
  | "invalid_masks"
  | "share_unavailable"
  | "share_failed"
  | "share_not_shown";

export class ScreenshotError extends Error {
  constructor(readonly code: ScreenshotErrorCode) {
    super(code);
    this.name = "ScreenshotError";
  }
}

const MAX_CHUNKS = 16_384;
const COLOR_FORMATS = new Map([
  [0, { channels: 1, depths: [1, 2, 4, 8, 16] }],
  [2, { channels: 3, depths: [8, 16] }],
  [3, { channels: 1, depths: [1, 2, 4, 8] }],
  [4, { channels: 2, depths: [8, 16] }],
  [6, { channels: 4, depths: [8, 16] }],
]);
const ADAM7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
] as const;

function invalid(): never {
  throw new ScreenshotError("image_invalid");
}

export const MAX_SCREENSHOT_BASE64 = Math.ceil(IMAGE_LIMIT / 3) * 4;
type PngBytes = Uint8Array<ArrayBuffer>;

function scanlineBytes(width: number, height: number, bits: number, interlaced: boolean) {
  const passes = interlaced ? ADAM7 : ([[0, 0, 1, 1]] as const);
  let length = 0;
  for (const [x, y, dx, dy] of passes) {
    const columns = Math.ceil((width - x) / dx);
    const rows = Math.ceil((height - y) / dy);
    if (columns > 0 && rows > 0) length += (Math.ceil((columns * bits) / 8) + 1) * rows;
  }
  return length;
}

function verifyInflatedSize(parts: readonly PngBytes[], expected: number) {
  let length = 0;
  // fast-png also inflates on decode. Feed small slices here so a false pixel count in IHDR
  // couldn't make its inflater allocate an unbounded buffer. No complete raster is kept here.
  const slice = 4_096;
  const stream = new Unzlib((bytes) => {
    length += bytes.length;
    if (length > expected) invalid();
  });
  for (const part of parts) {
    for (let offset = 0; offset < part.length; offset += slice)
      stream.push(part.subarray(offset, offset + slice));
  }
  stream.push(new Uint8Array(0), true);
  if (length !== expected) invalid();
}

function joinChunks(chunks: readonly PngBytes[]) {
  const output = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}

function readHeader(bytes: PngBytes, view: DataView) {
  if (!hasPngSignature(bytes) || bytes.length < 45 || view.getUint32(8) !== 13) invalid();
  if (view.getUint32(12) !== 0x4948_4452) invalid(); // IHDR must come first.
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  if (!width || !height) invalid();
  if (
    width > EVIDENCE_SCREENSHOT_MAX_EDGE ||
    height > EVIDENCE_SCREENSHOT_MAX_EDGE ||
    width * height > EVIDENCE_SCREENSHOT_MAX_PIXELS
  )
    throw new ScreenshotError("image_too_large");
  const depth = view.getUint8(24);
  const color = view.getUint8(25);
  const format = COLOR_FORMATS.get(color);
  const interlace = view.getUint8(28);
  if (
    !format?.depths.includes(depth) ||
    view.getUint16(26) !== 0 ||
    interlace > 1 ||
    // fast-png's Adam7 unpacker only handles byte-aligned samples.
    (interlace === 1 && depth < 8)
  )
    invalid();
  return { width, height, depth, color, channels: format.channels, interlaced: interlace === 1 };
}

/** Strip ancillary data before handing pixels to either the native preview or the JS decoder. */
export function prepareScreenshotPng(bytes: PngBytes, forDecode = false) {
  if (bytes.length > IMAGE_LIMIT) throw new ScreenshotError("image_too_large");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const header = readHeader(bytes, view);
  const chunks = [bytes.subarray(0, 33)];
  const pixels: PngBytes[] = [];
  let paletteSize = 0;
  let hasTransparency = false;
  let colorKey: number[] | undefined;
  let imageDataEnded = false;
  let ended = false;
  let removed = false;
  let chunkCount = 1;
  for (let offset = 33; offset + 12 <= bytes.length; ) {
    // Bound array growth independently from the encoded byte limit, even with empty chunks.
    if (++chunkCount > MAX_CHUNKS) invalid();
    const length = view.getUint32(offset);
    const next = offset + length + 12;
    if (next > bytes.length) invalid();
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    if (pixels.length && type !== "IDAT") imageDataEnded = true;
    let keep = true;
    switch (type) {
      case "PLTE":
        if (
          paletteSize ||
          pixels.length ||
          hasTransparency ||
          !length ||
          length % 3 ||
          length > 768 ||
          header.color === 0 ||
          header.color === 4
        )
          invalid();
        paletteSize = length / 3;
        if (header.color === 3 && paletteSize > 2 ** header.depth) invalid();
        break;
      case "tRNS":
        if (hasTransparency || pixels.length || !length) invalid();
        hasTransparency = true;
        if (header.color === 3) {
          if (length > paletteSize) invalid();
        } else {
          if (![0, 2].includes(header.color) || length !== header.channels * 2) invalid();
          // Keep the color key in the preview; apply it directly after decoding so the
          // library's tRNS decoder never treats it as a per-pixel transparency table.
          colorKey = Array.from({ length: header.channels }, (_, i) =>
            view.getUint16(offset + 8 + i * 2),
          );
          if (colorKey.some((sample) => sample >= 2 ** header.depth)) invalid();
          keep = !forDecode;
        }
        break;
      case "IDAT":
        if (imageDataEnded || (header.color === 3 && !paletteSize)) invalid();
        pixels.push(bytes.subarray(offset + 8, next - 4));
        break;
      case "IEND":
        if (length || next !== bytes.length || !pixels.length) invalid();
        ended = true;
        break;
      default:
        // An APNG could display a different frame from the still used by the exporter.
        if (!/^[a-z][A-Za-z]{3}$/.test(type) || ["acTL", "fcTL", "fdAT"].includes(type)) invalid();
        keep = false;
    }
    if (keep) chunks.push(bytes.subarray(offset, next));
    else removed = true;
    offset = next;
  }
  if (!ended) invalid();
  try {
    verifyInflatedSize(
      pixels,
      scanlineBytes(header.width, header.height, header.depth * header.channels, header.interlaced),
    );
  } catch {
    invalid();
  }
  return { ...header, image: removed ? joinChunks(chunks) : bytes, colorKey };
}
