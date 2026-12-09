import { z } from "zod";
import { IdSchema } from "../core/ids.ts";

/** Where a run or audited action originated. */
export const RunOriginSchema = z.enum([
  "desktop",
  "phone",
  "editor_acp",
  "routine",
  "runner",
  "bot",
  "webhook",
  "system",
  "channel",
]);
export type RunOrigin = z.infer<typeof RunOriginSchema>;

/** Stable messaging-platform code from the trusted adapter, never an account or chat name. */
export const OriginChannelSchema = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/);
export type OriginChannel = z.infer<typeof OriginChannelSchema>;

/**
 * Structured origin metadata carried on work receipts. Every field beyond `kind` is optional so
 * legacy records and older clients stay compatible; labels are always redacted short text.
 */
export const ReceiptOriginSchema = z.strictObject({
  kind: RunOriginSchema,
  channel: OriginChannelSchema.optional(),
  /** Paired remote device id (`remote_devices.id`) when initiated from a phone or runner. */
  deviceId: IdSchema.optional(),
  /** Redacted device name when initiated from a phone or runner. */
  deviceName: z.string().min(1).max(200).optional(),
  /** Redacted editor client name or fallback label when the source record is unavailable. */
  label: z.string().min(1).max(200).optional(),
  /** Dispatching Bot id when initiated by another Bot (group dispatch or coordinator hand-off). */
  botId: IdSchema.optional(),
  /** Redacted dispatching Bot name when initiated by another Bot. */
  botName: z.string().min(1).max(200).optional(),
  /** Routine id when initiated by a scheduled or triggered routine. */
  routineId: IdSchema.optional(),
  /** Redacted routine name when initiated by a routine. */
  routineName: z.string().min(1).max(200).optional(),
});
export type ReceiptOrigin = z.infer<typeof ReceiptOriginSchema>;

/** Remote runner device that executed a run's workplace, when not executed locally. */
export const ReceiptRunnerDeviceSchema = z.strictObject({
  id: IdSchema,
  name: z.string().min(1).max(200).optional(),
});
export type ReceiptRunnerDevice = z.infer<typeof ReceiptRunnerDeviceSchema>;

/** Internal origin snapshot passed between RPC transport, queue admission and storage. */
export interface RunOriginRecord {
  origin: RunOrigin;
  originChannel?: OriginChannel | null;
  originDeviceId?: string | null;
  originLabel?: string | null;
  originBotId?: string | null;
  originRoutineId?: string | null;
}
