// Shared bounded streaming byte reader and Content-Disposition filename parser for IM adapters.
import { InboundAttachmentError } from "./types.ts";

/**
 * Reads an HTTP response body into a Uint8Array while enforcing `maxBytes` and `signal`.
 * Rejects early on oversized `Content-Length` and cancels the stream immediately if bytes exceed `maxBytes`.
 */
export async function readBoundedBytes(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
): Promise<Uint8Array> {
  signal.throwIfAborted();
  const contentLength = response.headers.get("content-length");
  if (contentLength) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      throw new InboundAttachmentError("too_large");
    }
  }
  const reader = response.body?.getReader();
  if (!reader) {
    const buf = new Uint8Array(await response.arrayBuffer());
    if (buf.byteLength > maxBytes) throw new InboundAttachmentError("too_large");
    return buf;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new InboundAttachmentError("too_large");
      }
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** Extracts a raw filename from a Content-Disposition header (still sanitized downstream). */
export function filenameFromContentDisposition(header: string | null): string | undefined {
  if (!header) return undefined;
  const utf8 = /filename\*\s*=\s*UTF-8''([^;\r\n]+)/i.exec(header);
  if (utf8?.[1]) {
    try {
      return decodeURIComponent(utf8[1].trim().replace(/^"|"$/g, ""));
    } catch {
      return utf8[1].trim();
    }
  }
  const quoted = /filename\s*=\s*"([^"\r\n]+)"/i.exec(header);
  if (quoted?.[1]) return quoted[1].trim();
  const bare = /filename\s*=\s*([^;\r\n]+)/i.exec(header);
  return bare?.[1]?.trim();
}
