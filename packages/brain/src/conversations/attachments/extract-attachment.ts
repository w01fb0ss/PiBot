import { existsSync } from "node:fs";
import { Worker } from "node:worker_threads";
import { RpcError, RpcErrorCodes } from "@pibot/protocol-base";
import { z } from "zod";

const successSchema = z.strictObject({
  ok: z.literal(true),
  text: z.string().max(1_000_000),
  totalChars: z.number().int().nonnegative(),
  scanned: z.boolean(),
  pages: z.number().int().nonnegative(),
});
const failureSchema = z.strictObject({
  ok: z.literal(false),
  reason: z.enum(["page_limit", "encrypted", "unreadable", "worker_import"]),
});
export type ExtractionFailure =
  | z.infer<typeof failureSchema>["reason"]
  | "worker_start"
  | "worker_error"
  | "worker_exit"
  | "worker_memory"
  | "worker_protocol"
  | "timeout"
  | "aborted"
  | "scan_render";

export class AttachmentExtractionError extends RpcError {
  constructor(readonly reason: ExtractionFailure) {
    super(RpcErrorCodes.attachmentConversion, "attachment_conversion");
  }
}
export async function extractAttachment(
  data: Buffer,
  pdf: boolean,
  signal: AbortSignal,
  options: { maxPages?: number } = {},
) {
  const abortReason = () =>
    signal.reason instanceof Error && signal.reason.name === "TimeoutError" ? "timeout" : "aborted";
  if (signal.aborted) throw new AttachmentExtractionError(abortReason());
  const bundled = new URL("./attachment-worker.js", import.meta.url);
  const source = new URL("./attachment-worker.ts", import.meta.url);
  let worker: Worker;
  try {
    worker = new Worker(existsSync(bundled) ? bundled : source, {
      workerData: { data: new Uint8Array(data), pdf, maxPages: options.maxPages },
      resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32 },
      // PDF.js diagnostics may contain document data; do not forward library stdout/stderr.
      stdout: true,
      stderr: true,
    });
  } catch {
    throw new AttachmentExtractionError("worker_start");
  }
  worker.stdout?.resume();
  worker.stderr?.resume();
  let abort: (() => void) | undefined;
  try {
    return await new Promise<z.infer<typeof successSchema>>((resolve, reject) => {
      abort = () => reject(new AttachmentExtractionError(abortReason()));
      signal.addEventListener("abort", abort, { once: true });
      worker.once("message", (value: unknown) => {
        const result = successSchema.safeParse(value);
        if (result.success) resolve(result.data);
        else {
          const failure = failureSchema.safeParse(value);
          reject(
            new AttachmentExtractionError(
              failure.success ? failure.data.reason : "worker_protocol",
            ),
          );
        }
      });
      worker.once("error", (error) =>
        reject(
          new AttachmentExtractionError(
            error instanceof Error && "code" in error && error.code === "ERR_WORKER_OUT_OF_MEMORY"
              ? "worker_memory"
              : "worker_error",
          ),
        ),
      );
      worker.once("exit", () => reject(new AttachmentExtractionError("worker_exit")));
      if (signal.aborted) abort();
    });
  } finally {
    if (abort) signal.removeEventListener("abort", abort);
    await worker.terminate();
  }
}
