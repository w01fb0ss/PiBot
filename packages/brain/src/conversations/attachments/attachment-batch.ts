import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  type Attachment,
  type AttachmentExtractionWarning,
  type AttachmentInput,
  type ImageContent,
  KernelHostMethods,
  legacyOfficeFormat,
  type ModelInfo,
  mediaMime,
  RpcError,
  RpcErrorCodes,
} from "@pibot/protocol-base";
import type { StoredAttachment } from "@pibot/storage";
import type { OfficePort } from "../../runtime/media/office-port.ts";
import { convertFile, type ExtractedAttachment, encodeCache } from "./attachment-conversion.ts";
import { checkedImage, discardFiles, readOwnedFile, saveFile } from "./attachment-files.ts";
import { type AttachmentHost, requireAttachmentHost } from "./attachment-types.ts";
import { AttachmentExtractionError, type ExtractionFailure } from "./extract-attachment.ts";

export interface AttachmentSource {
  input: AttachmentInput;
  cache?: string;
  stored?: StoredAttachment;
}
export interface PreparedAttachment {
  sourceAttachmentId?: string;
  metadata: Attachment;
  path: string;
  textPath: string | null;
}
export interface PreparedAttachments {
  items: PreparedAttachment[];
  images: ImageContent[];
  text: string;
  discard(): Promise<void>;
}

export function attachedImagePrompt(
  name: string,
  image: ImageContent,
  size: number,
  path: string,
  id: string,
) {
  return `图片：${JSON.stringify(name)}（${image.mimeType}，${size} bytes）已随消息附上，你能直接看到它；只有要把文件交给工具（编辑、发送、放进文档）时才用这个路径：${path}（附件 ID：${id}），不要为了查看而读取或打开它 / Image: ${JSON.stringify(name)} (${image.mimeType}, ${size} bytes) is attached and you can see it directly. Use this path only to hand the file to a tool (edit, send, place in a document): ${path}; don't read or open it to view it. Attachment ID: ${id}`;
}

/** Matches the agent's UNKNOWN_WINDOW_FOR_SUMMARY: an unknown window is treated as a small one. */
const UNKNOWN_CONTEXT_WINDOW = 32_000;
/** Below this much room a text preview is useless; the send is refused with the real reason. */
const MIN_FILE_PREVIEW_BYTES = 512;

export class AttachmentBatch {
  private readonly paths: string[] = [];
  private readonly images: ImageContent[] = [];
  private readonly items: PreparedAttachment[] = [];
  private readonly sections: string[] = [];
  private remaining: number;
  private readonly perFile: number;
  private pending = 1;
  private pdfBudgetMs = 16_000;
  constructor(
    private readonly root: string,
    private readonly model: Pick<ModelInfo, "input" | "contextWindow">,
    private readonly host: AttachmentHost | undefined,
    private readonly signal: AbortSignal,
    private readonly office?: () => OfficePort,
    private readonly botId?: string,
    private readonly warn?: (reason: string) => void,
  ) {
    // Some paths hand over a model whose window is unknown (0). A zero budget sent an empty
    // attachment labelled "first 0% sent"; plan for a small window instead, as the agent's
    // checkpoint planning does for an unknown window.
    const window =
      Number.isFinite(model.contextWindow) && model.contextWindow > 0
        ? model.contextWindow
        : UNKNOWN_CONTEXT_WINDOW;
    // One UTF-8 byte per token is conservative across CJK, code and mixed text.
    this.remaining = Math.max(0, Math.min(200_000, Math.floor(window * 0.5)) - 2048);
    this.perFile = Math.max(0, Math.min(100_000, Math.floor(window * 0.25)) - 512);
  }
  /** How many attachments this batch will receive, so a large first file cannot starve the rest. */
  expect(count: number) {
    this.pending = Math.max(1, count);
    // Chat admission has a 25s deadline shared by all files. Reserve time for saving and
    // committing the message, and give each sequential PDF its own bounded preview attempt.
    this.pdfBudgetMs = Math.floor(16_000 / this.pending);
  }
  private async save(path: string, data: string | Buffer) {
    this.paths.push(path);
    await saveFile(path, data, this.signal);
  }
  async add(source: AttachmentSource) {
    this.signal.throwIfAborted();
    if (source.input.kind === "image") await this.image({ ...source, input: source.input });
    else await this.file(source);
    this.pending = Math.max(1, this.pending - 1);
  }
  async addOutput(
    input: AttachmentInput | { kind: "file"; name: string; mimeType: string; data: string },
  ) {
    if (input.kind === "image") return this.image({ input }, true);
    await this.addOutputFile(input);
  }
  private async addOutputFile(input: { name: string; mimeType: string; data: string }) {
    this.signal.throwIfAborted();
    const bytes = Buffer.from(input.data, "base64");
    const id = randomUUID();
    const extension = /^[a-z0-9]{1,16}$/.test(input.name.split(".").at(-1)?.toLowerCase() ?? "")
      ? input.name.split(".").at(-1)?.toLowerCase()
      : "bin";
    const path = join(this.root, `${id}.${extension}`);
    await this.save(path, bytes);
    const item: PreparedAttachment = {
      metadata: {
        id,
        kind: "file",
        name: input.name,
        mimeType: input.mimeType,
        size: bytes.length,
      },
      path,
      textPath: null,
    };
    this.items.push(item);
    return item;
  }
  private async image(
    { input, stored }: AttachmentSource & { input: Extract<AttachmentInput, { kind: "image" }> },
    output = false,
  ) {
    if (!output && !this.model.input.includes("image"))
      throw new RpcError(RpcErrorCodes.imageUnsupported, "image_unsupported");
    checkedImage(input.data, input.mimeType);
    const result = KernelHostMethods["host.attachments.image"].result.parse(
      stored
        ? {
            image: { type: "image", data: input.data, mimeType: input.mimeType },
            width: stored.metadata.width,
            height: stored.metadata.height,
          }
        : await requireAttachmentHost(this.host).image(
            { type: "image", data: input.data, mimeType: input.mimeType },
            this.signal,
          ),
    );
    const bytes = checkedImage(result.image.data, result.image.mimeType);
    const id = randomUUID();
    const path = join(this.root, `${id}.${result.image.mimeType === "image/jpeg" ? "jpg" : "png"}`);
    await this.save(path, bytes);
    this.items.push({
      metadata: {
        id,
        kind: "image",
        name: input.name,
        mimeType: result.image.mimeType,
        size: bytes.length,
        width: result.width,
        height: result.height,
      },
      path,
      textPath: null,
      sourceAttachmentId: stored?.metadata.id,
    });
    this.images.push(result.image);
    // The model has the picture but not the file it came from, so it used to search the
    // whole disk for it. The path goes into the message text (never a stable prompt section), so
    // prompt caching is unaffected; an output image is for the user, not for the model to read.
    // The wording must not invite reading it to look at it: "read it directly with a tool" made a
    // translator read the file, open it in an app and screenshot it for 8 minutes instead of
    // translating the picture it already had (2026-11-14).
    if (!output)
      this.sections.push(attachedImagePrompt(input.name, result.image, bytes.length, path, id));
    this.remaining = Math.max(0, this.remaining - 4096);
  }
  private truncate(extracted: ExtractedAttachment, metadata: Attachment) {
    const bytes = Buffer.from(extracted.text, "utf8");
    const limit = Math.min(Math.floor(this.remaining / this.pending), this.perFile);
    // With no room left the message used to go out with an empty attachment marked "first 0%
    // sent", which blamed the file. Refuse instead, so the person can send fewer files at once or
    // pick a model with a larger window.
    if (limit < Math.min(MIN_FILE_PREVIEW_BYTES, bytes.length))
      throw new RpcError(RpcErrorCodes.attachmentConversion, "attachment_context_full");
    let body = bytes
      .subarray(0, limit)
      .toString("utf8")
      .replace(/\uFFFD$/, "");
    metadata.truncated = body.length < extracted.totalChars;
    // 0 is kept only for "less than 1%" of a very long file; the text is never empty here.
    metadata.sentPercent =
      metadata.truncated && extracted.totalChars
        ? Math.floor((body.length / extracted.totalChars) * 100)
        : 100;
    this.remaining = Math.max(0, this.remaining - Buffer.byteLength(body));
    if (metadata.truncated) {
      const sent = metadata.sentPercent ? `${metadata.sentPercent}%` : "<1%";
      body += `\n[已截断：只发送了前 ${sent} / Truncated: first ${sent} sent]`;
    }
    return body;
  }
  private async cachedPages(
    source: AttachmentSource,
    pages: number,
  ): Promise<ImageContent[] | undefined> {
    if (!source.stored) return undefined;
    const images: ImageContent[] = [];
    for (let page = 1; page <= pages; page++) {
      try {
        const data = await readOwnedFile(
          this.root,
          join(this.root, `${source.stored.metadata.id}.page-${page}.png`),
          this.signal,
        );
        images.push({ type: "image", data: data.toString("base64"), mimeType: "image/png" });
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
        throw error;
      }
    }
    return images;
  }
  private async scan(
    source: AttachmentSource,
    extracted: ExtractedAttachment,
    metadata: Attachment,
    signal: AbortSignal,
  ) {
    if (!this.model.input.includes("image"))
      throw new RpcError(RpcErrorCodes.scannedPdfUnsupported, "scanned_pdf_unsupported");
    const pages = Math.min(
      10 - this.images.length,
      Math.floor(this.remaining / 4096),
      extracted.pages,
    );
    if (pages < 1)
      throw new RpcError(RpcErrorCodes.attachmentConversion, "attachment_context_full");
    let rendered: { images: ImageContent[]; totalPages: number };
    let pageBytes: Buffer[];
    try {
      const cached = await this.cachedPages(source, pages);
      rendered = cached
        ? { images: cached, totalPages: extracted.pages }
        : KernelHostMethods["host.attachments.pdf"].result.parse(
            await requireAttachmentHost(this.host).pdf({ data: source.input.data, pages }, signal),
          );
      // Validate all pages before saving any: an unusable rendered page must not leave a
      // partially admitted image preview alongside the original PDF.
      pageBytes = rendered.images.map((image) => checkedImage(image.data, image.mimeType));
    } catch {
      this.signal.throwIfAborted();
      throw new AttachmentExtractionError(signal.aborted ? "timeout" : "scan_render");
    }
    for (const [index, image] of rendered.images.entries()) {
      const bytes = pageBytes[index];
      if (!bytes) throw new Error("Missing validated PDF page");
      await this.save(join(this.root, `${metadata.id}.page-${index + 1}.png`), bytes);
      this.images.push(image);
    }
    this.remaining = Math.max(0, this.remaining - rendered.images.length * 4096);
    metadata.truncated = rendered.images.length < rendered.totalPages;
    metadata.sentPercent = Math.floor((rendered.images.length / rendered.totalPages) * 100);
    return `扫描 PDF：已发送前 ${rendered.images.length} / ${rendered.totalPages} 页图片${metadata.truncated ? "（已截断）" : ""}。`;
  }
  private async file(source: AttachmentSource) {
    const { input } = source;
    const bytes = Buffer.from(input.data, "base64");
    if (mediaMime(input.name)) {
      const item = await this.addOutputFile(input);
      // Media can be delivered or played; the chat model receives no media bytes to interpret.
      item.sourceAttachmentId = source.stored?.metadata.id;
      this.sections.push(
        `Media attachment: ${JSON.stringify(input.name)} (attachment ID: ${item.metadata.id}). Available for playback in chat.`,
      );
      return;
    }
    const pdf = input.mimeType === "application/pdf";
    const legacy = legacyOfficeFormat(input.name);
    const previewSignal = pdf
      ? AbortSignal.any([this.signal, AbortSignal.timeout(this.pdfBudgetMs)])
      : this.signal;
    let extracted: ExtractedAttachment | undefined;
    let warning: AttachmentExtractionWarning | undefined;
    let legacyEncrypted = false;
    try {
      extracted = await convertFile(
        input,
        bytes,
        source.cache,
        previewSignal,
        this.office,
        this.botId,
      );
    } catch (error) {
      this.signal.throwIfAborted();
      if (legacy && error instanceof AttachmentExtractionError && error.reason === "encrypted") {
        legacyEncrypted = true;
      } else {
        if (!pdf || !(error instanceof AttachmentExtractionError)) throw error;
        warning = this.pdfWarning(error.reason);
      }
    }
    // A legacy Office file whose text could not be extracted (encrypted, unsupported older variant,
    // or no converter on this platform) still travels as the original file with a plain note.
    if (!extracted && !warning) {
      const item = await this.addOutputFile(input);
      item.sourceAttachmentId = source.stored?.metadata.id;
      const target = legacy?.target;
      if (legacyEncrypted) {
        item.metadata.extractionWarning = "encrypted";
        const section = `附件 / Attachment: ${JSON.stringify(input.name)} (${bytes.length} bytes). 已保存 / Saved as: ${item.path}. 文件已加密或受密码保护，无法提取文本；原文件已保留。请直接告诉用户先在原来的办公软件里解除密码，或另存为未加密的 ${target} 或 PDF 后重新发送；不要用脚本或其他工具尝试破解或解析它。 / This file is encrypted or password-protected, so text could not be extracted; the original file is preserved. Tell the user to remove password protection or save an unprotected ${target} or PDF copy in the original office app and send it again; do not try to crack or parse it with scripts or other tools.`;
        this.sections.push(section);
        this.remaining = Math.max(0, this.remaining - Buffer.byteLength(section));
        return;
      }
      // On Windows office_convert has no sandboxed LibreOffice fallback, and a Bot left to
      // improvise wrote parsing scripts that needed a dangerous-command approval.
      const hint =
        process.platform === "win32"
          ? `无法在这台电脑上自动提取这份老格式文件的文本（可能格式过旧、已损坏或暂不支持）。请直接告诉用户：在原来的办公软件里把它另存为 ${target} 或 PDF 后重新发送；不要用脚本或其他工具解析它。 / Text could not be extracted automatically from this legacy file on this computer (it may be an older variant, damaged, or unsupported). Tell the user to save it as ${target} or PDF in the original office app and send it again; do not parse it with scripts or other tools.`
          : `可尝试 office_convert 转为 ${target}，该工具会在需要时说明 LibreOffice 的安装或平台限制。 / Try office_convert to ${target}; it reports LibreOffice installation or platform limitations when needed.`;
      const section = `附件 / Attachment: ${JSON.stringify(input.name)} (${bytes.length} bytes). 已保存 / Saved as: ${item.path}. 无法提取文本；原文件已保留。 / Text could not be extracted; the original file is preserved. ${hint}`;
      this.sections.push(section);
      this.remaining = Math.max(0, this.remaining - Buffer.byteLength(section));
      return;
    }
    const id = randomUUID();
    const path = join(this.root, `${id}.${input.name.split(".").at(-1)?.toLowerCase()}`);
    const textPath = extracted ? join(this.root, `${id}.text.txt`) : null;
    await this.save(path, bytes);
    if (textPath && extracted) await this.save(textPath, encodeCache(extracted));
    const metadata: Attachment = {
      id,
      kind: "file",
      name: input.name,
      mimeType: input.mimeType,
      size: bytes.length,
    };
    const delimiter = randomUUID();
    // The saved file is what a skill script or the office tools can actually open, so the
    // header names it; without the path the model searched the disk for its own attachment.
    const header = `附件：${JSON.stringify(input.name)}（${input.mimeType}，${bytes.length} bytes）\n已保存为：${path}，可以用工具直接读这个文件 / Saved as: ${path} — read it directly with a tool\n<attachment-data-${delimiter}>\n`;
    const footer = `\n</attachment-data-${delimiter}>`;
    this.remaining = Math.max(0, this.remaining - Buffer.byteLength(header + footer) - 256);
    let body = "";
    if (extracted) {
      try {
        body = extracted.scanned
          ? await this.scan(source, extracted, metadata, previewSignal)
          : this.truncate(extracted, metadata);
      } catch (error) {
        this.signal.throwIfAborted();
        if (!pdf) throw error;
        if (error instanceof AttachmentExtractionError) {
          this.warn?.(error.reason);
          warning = error.reason === "timeout" ? "timeout" : "scanned";
        } else if (
          error instanceof RpcError &&
          error.code === RpcErrorCodes.scannedPdfUnsupported
        ) {
          this.warn?.("scanned");
          warning = "scanned";
        } else if (error instanceof RpcError && error.message === "attachment_context_full") {
          this.warn?.("context_full");
          warning = "context_full";
        } else throw error;
      }
    }
    if (warning) {
      metadata.extractionWarning = warning;
      body = `自动提取未完成（${warning}）；原始 PDF 已附上，请按需使用 PDF/文件读取工具读取。扫描件可能需要 OCR，加密文件可能需要密码。 / Automatic preview unavailable (${warning}); the original PDF is attached. Use your PDF/file tools to read it as needed. Scans may require OCR; encrypted files may require a password.`;
      this.remaining = Math.max(0, this.remaining - Buffer.byteLength(body));
    }
    this.items.push({ metadata, path, textPath, sourceAttachmentId: source.stored?.metadata.id });
    this.sections.push(`${header}${body}${footer}`);
  }
  private pdfWarning(reason: ExtractionFailure): AttachmentExtractionWarning {
    this.warn?.(reason);
    switch (reason) {
      case "encrypted":
      case "timeout":
        return reason;
      case "page_limit":
      case "worker_memory":
        return "too_large";
      default:
        return "unreadable";
    }
  }
  result(): PreparedAttachments {
    return {
      items: this.items,
      images: this.images,
      text: this.sections.join("\n\n"),
      discard: () => this.discard(),
    };
  }
  discard() {
    return discardFiles(this.paths);
  }
}
