// Shared inbound attachment downloader, content sniffer, filename sanitizer, validator, and
// plain-language error formatter for all 6 messaging app adapters.
// Security invariants:
// - Never called before access control, dedup and routing pass (strangers never trigger downloads).
// - Never trusts platform-supplied MIME types: sniffs magic bytes / strict UTF-8 content.
// - Never logs or audits filenames, download URLs, tokens or file contents (audit logs count + total bytes only).
import type { ChannelPlatform } from "@pibot/channels-contract";
import type { channelsZh } from "@pibot/channels-contract/i18n";
import {
  type AttachmentInput,
  AttachmentInputSchema,
  FILE_LIMIT,
  fileMime,
  IMAGE_LIMIT,
  legacyOfficeFormat,
  MAX_ATTACHMENTS,
  RpcErrorCodes,
  TEXT_EXTENSIONS,
} from "@pibot/protocol-base";
import {
  type InboundAttachment,
  InboundAttachmentError,
  type InboundAttachmentErrorCode,
} from "./adapters/types.ts";

const DOWNLOAD_TIMEOUT_MS = 30_000;
const utf8Strict = new TextDecoder("utf-8", { fatal: true });

type ChannelMessages = typeof channelsZh;

type SniffedContent =
  | {
      kind: "image";
      mimeType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
      ext: string;
    }
  | { kind: "file"; mimeType: NonNullable<ReturnType<typeof fileMime>>; ext: string };

function startsWith(bytes: Uint8Array, sig: readonly number[], offset = 0): boolean {
  if (bytes.byteLength < offset + sig.length) return false;
  for (let i = 0; i < sig.length; i++) if (bytes[offset + i] !== sig[i]) return false;
  return true;
}

function asciiAt(bytes: Uint8Array, offset: number, length: number): string {
  if (bytes.byteLength < offset + length) return "";
  let out = "";
  for (let i = 0; i < length; i++) out += String.fromCharCode(bytes[offset + i] ?? 0);
  return out;
}

/** Sanitizes a platform-supplied filename (strips paths, control chars, traversal and excess length). */
export function sanitizeAttachmentFilename(raw: string | undefined): string {
  if (!raw) return "";
  const base = raw
    .split(/[\\/]/)
    .at(-1)
    ?.replace(/[\p{Cc}\p{Cf}]/gu, "")
    .trim()
    .replace(/^\.+/, "");
  if (!base || base === "." || base === "..") return "";
  return base.slice(0, 200);
}

function splitName(cleanName: string): { stem: string; ext: string } {
  const dot = cleanName.lastIndexOf(".");
  if (dot <= 0 || dot === cleanName.length - 1) return { stem: cleanName, ext: "" };
  return {
    stem: cleanName.slice(0, dot),
    ext: cleanName.slice(dot + 1).toLowerCase(),
  };
}

function ensureExtension(cleanName: string, ext: string, fallbackStem: string): string {
  const { stem } = splitName(cleanName);
  const safeStem = (stem || fallbackStem).slice(0, 200 - ext.length - 1) || fallbackStem;
  return `${safeStem}.${ext}`;
}

/** Sniffs real content from bytes; never trusts platform-declared MIME types. */
export function sniffAttachmentContent(
  bytes: Uint8Array,
  cleanName: string,
): SniffedContent | undefined {
  // Raster images (magic bytes).
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    return { kind: "image", mimeType: "image/png", ext: "png" };
  if (startsWith(bytes, [0xff, 0xd8, 0xff]))
    return { kind: "image", mimeType: "image/jpeg", ext: "jpg" };
  if (asciiAt(bytes, 0, 6) === "GIF87a" || asciiAt(bytes, 0, 6) === "GIF89a")
    return { kind: "image", mimeType: "image/gif", ext: "gif" };
  if (asciiAt(bytes, 0, 4) === "RIFF" && asciiAt(bytes, 8, 4) === "WEBP")
    return { kind: "image", mimeType: "image/webp", ext: "webp" };

  // PDF.
  if (asciiAt(bytes, 0, 5) === "%PDF-")
    return { kind: "file", mimeType: "application/pdf", ext: "pdf" };

  // Audio & video (stored as ordinary file attachments; no transcription).
  if (asciiAt(bytes, 0, 4) === "OggS") return { kind: "file", mimeType: "audio/ogg", ext: "ogg" };
  if (asciiAt(bytes, 0, 4) === "RIFF" && asciiAt(bytes, 8, 4) === "WAVE")
    return { kind: "file", mimeType: "audio/wav", ext: "wav" };
  if (startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3]))
    return { kind: "file", mimeType: "video/webm", ext: "webm" };
  if (
    asciiAt(bytes, 0, 3) === "ID3" ||
    (bytes.byteLength >= 2 && bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0)
  )
    return { kind: "file", mimeType: "audio/mpeg", ext: "mp3" };
  if (asciiAt(bytes, 4, 4) === "ftyp") {
    const brand = asciiAt(bytes, 8, 4);
    if (brand === "qt  ") return { kind: "file", mimeType: "video/quicktime", ext: "mov" };
    if (brand.startsWith("M4A")) return { kind: "file", mimeType: "audio/mp4", ext: "m4a" };
    return { kind: "file", mimeType: "video/mp4", ext: "mp4" };
  }

  // Compound files and ZIP containers need an explicit Office extension to identify the family.
  // RTF also commonly arrives with a .doc suffix; let the isolated importer identify its content.
  const { ext } = splitName(cleanName);
  const legacy = legacyOfficeFormat(cleanName);
  if (
    legacy &&
    ((["doc", "xls", "ppt"].includes(ext) &&
      startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) ||
      (["doc", "rtf"].includes(ext) && asciiAt(bytes, 0, 5) === "{\\rtf") ||
      (["odt", "ods", "odp"].includes(ext) && startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])))
  )
    return { kind: "file", mimeType: legacy.mime, ext };
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    if (ext === "docx" || ext === "xlsx" || ext === "pptx") {
      const mimeType = fileMime(`f.${ext}`);
      if (mimeType) return { kind: "file", mimeType, ext };
    }
    return undefined;
  }

  // Plain UTF-8 text, code, markdown, CSV, JSON, SVG (reject NUL bytes & invalid UTF-8).
  if (!bytes.includes(0)) {
    try {
      const decoded = utf8Strict.decode(bytes);
      const head = decoded.trimStart().slice(0, 256).toLowerCase();
      if (
        ext === "svg" ||
        head.startsWith("<svg") ||
        (head.startsWith("<?xml") && head.includes("<svg"))
      )
        return { kind: "file", mimeType: "image/svg+xml", ext: "svg" };
      if (ext && TEXT_EXTENSIONS.has(ext)) {
        const mimeType = fileMime(`f.${ext}`);
        if (mimeType) return { kind: "file", mimeType, ext };
      }
      return { kind: "file", mimeType: "text/plain", ext: "txt" };
    } catch {
      // Binary bytes that matched no supported format above are rejected as unsupported.
      return undefined;
    }
  }
  return undefined;
}

function permissionReason(platform: ChannelPlatform, t: ChannelMessages): string {
  if (platform === "feishu") return t["channels.im.inboundFile.permissionFeishu"];
  if (platform === "slack") return t["channels.im.inboundFile.permissionSlack"];
  return t["channels.im.inboundFile.permissionGeneric"];
}

function errorReason(
  code: InboundAttachmentErrorCode | "unsupported",
  hintKind: "image" | "file",
  platform: ChannelPlatform,
  t: ChannelMessages,
): string {
  switch (code) {
    case "too_large":
      return hintKind === "image"
        ? t["channels.im.inboundFile.tooLargeImage"]
        : t["channels.im.inboundFile.tooLargeFile"];
    case "permission_missing":
      return permissionReason(platform, t);
    case "decrypt_failed":
      return t["channels.im.inboundFile.decryptFailed"];
    case "unsupported":
      return t["channels.im.inboundFile.unsupported"];
    default:
      return t["channels.im.inboundFile.downloadFailed"];
  }
}

function skippedNotice(cleanName: string, reason: string, t: ChannelMessages): string {
  return cleanName
    ? t["channels.im.inboundFile.skipped"].replace("{name}", cleanName).replace("{reason}", reason)
    : t["channels.im.inboundFile.skippedUnnamed"].replace("{reason}", reason);
}

export interface PreparedInboundAttachments {
  accepted: AttachmentInput[];
  totalBytes: number;
  notices: string[];
}

/**
 * Downloads, sniffs, sanitizes and validates up to MAX_ATTACHMENTS inbound attachments.
 * Partial failures never drop valid attachments or text: callers receive both `accepted` and
 * plain-language `notices` to report back in the chat.
 */
export async function prepareInboundAttachments(input: {
  items: readonly InboundAttachment[];
  platform: ChannelPlatform;
  t: ChannelMessages;
  signal: AbortSignal;
}): Promise<PreparedInboundAttachments> {
  const { items, platform, t, signal } = input;
  const accepted: AttachmentInput[] = [];
  const notices: string[] = [];
  let totalBytes = 0;

  if (items.length > MAX_ATTACHMENTS)
    notices.push(t["channels.im.inboundFile.tooMany"].replace("{max}", String(MAX_ATTACHMENTS)));

  const bounded = items.slice(0, MAX_ATTACHMENTS);
  for (const [index, item] of bounded.entries()) {
    signal.throwIfAborted();
    const initialName = sanitizeAttachmentFilename(item.name);
    const earlyLimit = item.hintKind === "image" ? IMAGE_LIMIT : FILE_LIMIT;
    if (typeof item.size === "number" && item.size > earlyLimit) {
      notices.push(
        skippedNotice(initialName, errorReason("too_large", item.hintKind, platform, t), t),
      );
      continue;
    }
    let downloaded: { bytes: Uint8Array; filename?: string };
    try {
      const perFileSignal = AbortSignal.any([signal, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)]);
      downloaded = await item.download(perFileSignal, FILE_LIMIT);
    } catch (error) {
      if (signal.aborted) throw error;
      const code: InboundAttachmentErrorCode =
        error instanceof InboundAttachmentError ? error.code : "download_failed";
      notices.push(skippedNotice(initialName, errorReason(code, item.hintKind, platform, t), t));
      continue;
    }

    const cleanName = sanitizeAttachmentFilename(downloaded.filename) || initialName;
    const bytes = downloaded.bytes;
    const sniffed = sniffAttachmentContent(bytes, cleanName);
    if (!sniffed) {
      notices.push(
        skippedNotice(cleanName, errorReason("unsupported", item.hintKind, platform, t), t),
      );
      continue;
    }
    const limit = sniffed.kind === "image" ? IMAGE_LIMIT : FILE_LIMIT;
    if (bytes.byteLength > limit) {
      notices.push(
        skippedNotice(cleanName, errorReason("too_large", sniffed.kind, platform, t), t),
      );
      continue;
    }
    if (sniffed.kind === "image" && bytes.byteLength === 0) {
      notices.push(skippedNotice(cleanName, errorReason("unsupported", "image", platform, t), t));
      continue;
    }

    const fallbackStem = `${sniffed.kind}-${index + 1}`;
    const finalName = ensureExtension(cleanName, sniffed.ext, fallbackStem);
    const candidate = {
      kind: sniffed.kind,
      name: finalName,
      mimeType: sniffed.mimeType,
      data: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64"),
    };
    const parsed = AttachmentInputSchema.safeParse(candidate);
    if (!parsed.success) {
      notices.push(
        skippedNotice(cleanName, errorReason("unsupported", sniffed.kind, platform, t), t),
      );
      continue;
    }
    accepted.push(parsed.data);
    totalBytes += bytes.byteLength;
  }

  return { accepted, totalBytes, notices };
}

/** Maps kernel attachment RPC error codes to plain-language replies; undefined for non-attachment errors. */
export function attachmentSendErrorNotice(
  code: unknown,
  targetName: string,
  t: ChannelMessages,
): string | undefined {
  if (code === RpcErrorCodes.imageUnsupported)
    return t["channels.im.inboundFile.imageUnsupported"].replace("{name}", targetName);
  if (code === RpcErrorCodes.scannedPdfUnsupported) return t["channels.im.inboundFile.scannedPdf"];
  if (code === RpcErrorCodes.attachmentInvalid || code === RpcErrorCodes.attachmentConversion)
    return t["channels.im.inboundFile.invalid"];
  return undefined;
}
