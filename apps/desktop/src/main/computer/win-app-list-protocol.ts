import { z } from "zod";

export const CuaAppInfoSchema = z.strictObject({
  pid: z.number().int().nonnegative(),
  name: z.string(),
  running: z.boolean(),
  active: z.boolean(),
  bundleId: z.string().optional(),
  launchPath: z.string().optional(),
  kind: z.string().optional(),
  lastUsed: z.string().optional(),
});

export const WinAppListErrorCodeSchema = z.enum([
  "driver_error",
  "permission_missing",
  "unsupported",
  "timeout",
]);

export const WinAppListRequestSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("list"), id: z.number().int().positive() }),
  z.strictObject({ type: z.literal("shutdown") }),
]);

export const WinAppListReplySchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("result"),
    id: z.number().int().positive(),
    apps: z.array(CuaAppInfoSchema).max(10_000),
    durationMs: z.number().nonnegative(),
  }),
  z.strictObject({
    type: z.literal("error"),
    id: z.number().int().positive(),
    code: WinAppListErrorCodeSchema,
    detail: z.string().max(200),
  }),
  z.strictObject({ type: z.literal("shutdown_ack") }),
]);

export type WinAppListRequest = z.infer<typeof WinAppListRequestSchema>;
export type WinAppListReply = z.infer<typeof WinAppListReplySchema>;
export type WinAppListErrorCode = z.infer<typeof WinAppListErrorCodeSchema>;
