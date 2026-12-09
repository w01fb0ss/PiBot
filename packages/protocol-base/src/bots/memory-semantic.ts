import { z } from "zod";

export const MemorySemanticSourceSchema = z.enum(["builtin", "ollama"]);
export const MemorySemanticFailureSchema = z.enum([
  "download",
  "checksum",
  "disk_full",
  "index",
  "ollama_unavailable",
  "unsupported",
]);
export const MemorySemanticStatusSchema = z.strictObject({
  enabled: z.boolean(),
  source: MemorySemanticSourceSchema,
  offered: z.boolean(),
  phase: z.enum(["off", "download", "indexing", "ready", "error"]),
  problem: MemorySemanticFailureSchema.optional(),
  ollama: z.string().max(120).optional(),
  indexed: z.number().int().nonnegative(),
  pending: z.number().int().nonnegative(),
});
export type MemorySemanticStatus = z.infer<typeof MemorySemanticStatusSchema>;

export const MemorySemanticMethods = {
  "memory.semantic.status": {
    params: z.strictObject({ detect: z.boolean().optional() }),
    result: MemorySemanticStatusSchema,
  },
  "memory.semantic.configure": {
    params: z.discriminatedUnion("action", [
      z.strictObject({ action: z.literal("enable"), source: MemorySemanticSourceSchema }),
      z.strictObject({ action: z.enum(["disable", "dismiss", "retry", "rebuild"]) }),
    ]),
    result: MemorySemanticStatusSchema,
  },
} as const;
