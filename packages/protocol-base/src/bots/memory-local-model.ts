import { z } from "zod";

const noParams = z.strictObject({});
const ok = z.strictObject({ ok: z.literal(true) });
export const MemoryOllamaHostMethods = {
  "host.memoryOllama": {
    params: z.strictObject({ action: z.enum(["detect", "open"]) }),
    result: z.enum(["installed", "missing", "opened", "unsupported", "failed"]),
  },
} as const;

export const MemoryLocalModelMethods = {
  "memory.localModel.status": {
    params: noParams,
    result: z.strictObject({
      state: z.enum([
        "ready",
        "configure",
        "stopped",
        "no_model",
        "missing",
        "downloading",
        "failed",
      ]),
      model: z.string().max(256).optional(),
      bytes: z.number().int().positive(),
      compact: z.boolean(),
      progress: z.number().min(0).max(100).optional(),
    }),
  },
  "memory.localModel.configure": { params: noParams, result: ok },
  "memory.localModel.open": { params: noParams, result: ok },
  "memory.localModel.help": { params: noParams, result: ok },
  "memory.localModel.download": {
    params: z.strictObject({
      confirmed: z.literal(true),
      model: z.enum(["qwen2.5:1.5b", "qwen3:4b"]),
    }),
    result: ok,
  },
  "memory.localModel.cancel": { params: noParams, result: ok },
} as const;
