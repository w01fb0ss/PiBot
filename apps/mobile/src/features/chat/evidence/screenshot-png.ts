import { type BitDepth, convertIndexedToRgb, decode, encode, type PngDataArray } from "fast-png";
import { fromBase64 } from "../../../offline/jpeg.ts";
import { toBase64 } from "../../../storage/base64.ts";
import {
  MAX_SCREENSHOT_BASE64,
  prepareScreenshotPng,
  ScreenshotError,
} from "./screenshot-png-input.ts";

export { ScreenshotError, type ScreenshotErrorCode } from "./screenshot-png-input.ts";

export type ScreenshotMask = { x: number; y: number; width: number; height: number };
export const MAX_SCREENSHOT_MASKS = 128;
type Bounds = { left: number; top: number; right: number; bottom: number };
type Pixels = { data: PngDataArray; channels: number; depth: BitDepth };

export function readScreenshotPng(base64: string) {
  if (base64.length > MAX_SCREENSHOT_BASE64) throw new ScreenshotError("image_too_large");
  const bytes = fromBase64(base64);
  if (!bytes) throw new ScreenshotError("image_invalid");
  const { image, width, height } = prepareScreenshotPng(bytes);
  return { bytes, width, height, previewBase64: image === bytes ? base64 : toBase64(image) };
}

function bounds(masks: readonly ScreenshotMask[], width: number, height: number) {
  if (!masks.length || masks.length > MAX_SCREENSHOT_MASKS)
    throw new ScreenshotError("invalid_masks");
  return masks
    .map(({ x, y, width: w, height: h }) => {
      const rightEdge = x + w;
      const bottomEdge = y + h;
      if (![x, y, rightEdge, bottomEdge].every(Number.isFinite) || w <= 0 || h <= 0)
        throw new ScreenshotError("invalid_masks");
      // Cover every pixel the box overlaps, including its fractional edges after zooming.
      const left = Math.max(0, Math.floor(x));
      const top = Math.max(0, Math.floor(y));
      const right = Math.min(width, Math.ceil(rightEdge));
      const bottom = Math.min(height, Math.ceil(bottomEdge));
      if (left >= right || top >= bottom) throw new ScreenshotError("invalid_masks");
      return { left, top, right, bottom };
    })
    .sort((a, b) => a.left - b.left);
}

function decodePixels(source: ReturnType<typeof prepareScreenshotPng>): Pixels {
  const { width, height, depth, color, colorKey } = source;
  const decoded = decode(source.image, { checkCrc: true });
  if (color === 3) {
    const channels = decoded.palette?.[0]?.length;
    if (channels !== 3 && channels !== 4) throw new ScreenshotError("image_invalid");
    return { data: convertIndexedToRgb(decoded), depth: 8, channels };
  }
  const { data, channels } = decoded;
  if (decoded.depth >= 8 && !colorKey) return { data, channels, depth: decoded.depth };

  // Packed grayscale samples and color-key transparency become ordinary full samples.
  // This writes equivalent pixels without carrying the original ancillary chunks forward.
  const outputDepth = depth === 16 ? 16 : 8;
  const outputChannels = channels + (colorKey ? 1 : 0);
  const sampleMax = 2 ** depth - 1;
  const outputMax = 2 ** outputDepth - 1;
  const packedRow = Math.ceil((width * depth) / 8);
  const output =
    outputDepth === 16
      ? new Uint16Array(width * height * outputChannels)
      : new Uint8Array(width * height * outputChannels);
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const pixel = row * width + col;
      const target = pixel * outputChannels;
      let transparent = !!colorKey;
      for (let channel = 0; channel < channels; channel++) {
        const sample =
          depth < 8
            ? ((data[row * packedRow + Math.floor((col * depth) / 8)] ?? 0) >>
                (8 - ((col * depth) % 8) - depth)) &
              sampleMax
            : (data[pixel * channels + channel] ?? 0);
        output[target + channel] = (sample * outputMax) / sampleMax;
        transparent &&= sample === colorKey?.[channel];
      }
      if (colorKey) output[target + channels] = transparent ? 0 : outputMax;
    }
  }
  return { data: output, channels: outputChannels, depth: outputDepth };
}

function coverSpan(image: Pixels, rowStart: number, left: number, right: number) {
  const { data, channels, depth } = image;
  const start = (rowStart + left) * channels;
  const end = (rowStart + right) * channels;
  // Exported pixels, not interface colors. Overwrite all samples, including hidden RGB,
  // and set alpha to fully opaque on images that have an alpha channel.
  data.fill(0, start, end);
  if (channels === 2 || channels === 4) {
    const opaque = 2 ** depth - 1;
    for (let alpha = start + channels - 1; alpha < end; alpha += channels) data[alpha] = opaque;
  }
}

function cover(image: Pixels, rectangles: readonly Bounds[], width: number) {
  const top = Math.min(...rectangles.map((r) => r.top));
  const bottom = Math.max(...rectangles.map((r) => r.bottom));
  for (let y = top; y < bottom; y++) {
    let left = -1;
    let right = 0;
    // Merge a row's spans so overlapping boxes touch each pixel only once.
    for (const mask of rectangles) {
      if (y < mask.top || y >= mask.bottom) continue;
      if (left < 0 || mask.left > right) {
        if (left >= 0) coverSpan(image, y * width, left, right);
        left = mask.left;
      }
      right = Math.max(right, mask.right);
    }
    if (left >= 0) coverSpan(image, y * width, left, right);
  }
}

export function encodeRedactedScreenshot(
  bytes: Uint8Array<ArrayBuffer>,
  masks: readonly ScreenshotMask[],
) {
  const source = prepareScreenshotPng(bytes, true);
  const { width, height } = source;
  const rectangles = bounds(masks, width, height);
  try {
    const image = decodePixels(source);
    cover(image, rectangles, width);
    // Pass only dimensions and replaced pixels. The new file contains no original metadata.
    return encode({ width, height, ...image });
  } catch {
    throw new ScreenshotError("image_invalid");
  }
}
