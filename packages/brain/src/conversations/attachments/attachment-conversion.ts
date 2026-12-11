import {
  type AttachmentInput,
  legacyOfficeFormat,
  RpcError,
  RpcErrorCodes,
} from "@pibot/protocol-base";
import { z } from "zod";
import type { OfficePort } from "../../runtime/media/office-port.ts";
import { invalidAttachment } from "./attachment-files.ts";
import { AttachmentExtractionError, extractAttachment } from "./extract-attachment.ts";

export interface ExtractedAttachment {
  text: string;
  totalChars: number;
  scanned: boolean;
  pages: number;
}
const cacheSchema = z.strictObject({
  totalChars: z.number().int().nonnegative(),
  scanned: z.boolean(),
  pages: z.number().int().nonnegative(),
});
export function encodeCache({ text, totalChars, scanned, pages }: ExtractedAttachment) {
  return `${JSON.stringify({ totalChars, scanned, pages })}\n${text}`;
}
export async function convertFile(
  input: AttachmentInput,
  bytes: Buffer,
  cache: string | undefined,
  signal: AbortSignal,
  officePort?: () => OfficePort,
  botId?: string,
): Promise<ExtractedAttachment | undefined> {
  const pdf = input.mimeType === "application/pdf";
  const docx = input.name.toLowerCase().endsWith(".docx");
  const office = input.name.toLowerCase().endsWith(".xlsx")
    ? "xlsx"
    : input.name.toLowerCase().endsWith(".pptx")
      ? "pptx"
      : undefined;
  // PDF readers accept a header in the first 1024 bytes, including files with a leading BOM.
  if (pdf && !bytes.subarray(0, 1024).includes(Buffer.from("%PDF-"))) invalidAttachment();
  if (docx && !bytes.subarray(0, 4).equals(Buffer.from([80, 75, 3, 4]))) invalidAttachment();
  if (cache !== undefined) {
    const line = cache.indexOf("\n");
    try {
      if (line < 0) invalidAttachment();
      return {
        ...cacheSchema.parse(JSON.parse(cache.slice(0, line))),
        text: cache.slice(line + 1),
      };
    } catch (error) {
      // A corrupt preview cache is not a corrupt original PDF; try the original again.
      if (!pdf) throw error;
    }
  }
  const legacy = legacyOfficeFormat(input.name);
  if (legacy) {
    const port = officePort?.();
    let converted: Awaited<ReturnType<NonNullable<OfficePort["convertAttachment"]>>>;
    try {
      converted = await port?.convertAttachment?.(bytes, legacy.source, botId, signal);
    } catch {
      // A failed decoder must not lose the original file. Cancellation still cancels the send.
      signal.throwIfAborted();
      return undefined;
    }
    if (!converted) return undefined;
    if ("reason" in converted) throw new AttachmentExtractionError(converted.reason);
    if ("extracted" in converted) return converted.extracted;
    if (!port) return undefined;
    try {
      const data = Buffer.from(converted.bytes);
      if (converted.format === "docx") return await extractAttachment(data, false, signal);
      if (converted.format !== "txt") return await port.extract(data, converted.format, signal);
      const text = new TextDecoder("utf-8", { fatal: true }).decode(data);
      return { text: text.slice(0, 1_000_000), totalChars: text.length, scanned: false, pages: 0 };
    } catch {
      // A failed decoder must not lose the original file. Cancellation still cancels the send.
      signal.throwIfAborted();
      return undefined;
    }
  }
  if (pdf || docx) return extractAttachment(bytes, pdf, signal);
  if (office) {
    if (!officePort) throw new RpcError(RpcErrorCodes.unsupported, "office_unavailable");
    try {
      return await officePort().extract(bytes, office, signal);
    } catch {
      // Match the original attachment Worker refusal without exposing decoder diagnostics.
      throw new RpcError(RpcErrorCodes.attachmentConversion, "attachment_conversion");
    }
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    invalidAttachment();
  }
  if (text.includes("\0")) invalidAttachment();
  return { text, totalChars: text.length, scanned: false, pages: 0 };
}
