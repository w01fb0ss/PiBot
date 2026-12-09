import { IdSchema, IMAGE_LIMIT, ThumbnailContentSchema } from "@pibot/protocol-base";
import { z } from "zod";
import { PREVIEW_DATA_CHUNK } from "./preview.ts";

const step = z.strictObject({
  groupId: IdSchema,
  workflowRunId: IdSchema,
  stepId: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
});
const source = step.extend({ id: IdSchema });
const digest = z.string().regex(/^[0-9a-f]{64}$/);
export const MAX_EVIDENCE_BASE64 = Math.ceil(IMAGE_LIMIT / 3) * 4;
const offset = z.number().int().nonnegative().max(MAX_EVIDENCE_BASE64);
const ok = z.strictObject({ ok: z.literal(true) });
const screenshot = z.strictObject({
  id: IdSchema,
  createdAt: z.iso.datetime(),
  available: z.boolean(),
});

export const GroupEvidenceExportSchema = source.extend({
  exportId: IdSchema,
  outcome: z.enum(["presented", "failed"]),
});
export const RemoteGroupEvidenceMethods = {
  "remote.groupEvidence.list": {
    params: step,
    result: z
      .array(
        z.strictObject({
          id: z.string().max(40),
          label: z.string().max(300).optional(),
          status: z.enum(["pass", "fail", "unverified"]),
          screenshots: z.array(screenshot).max(5),
        }),
      )
      .max(20),
  },
  "remote.groupEvidence.thumbnail": { params: source, result: ThumbnailContentSchema },
  "remote.groupEvidence.read": {
    params: source
      .extend({ offset, digest: digest.optional() })
      .refine((value) => (value.offset === 0 ? !value.digest : !!value.digest)),
    result: z.strictObject({
      mimeType: z.literal("image/png"),
      digest,
      offset,
      total: offset.min(4),
      data: z.string().min(4).max(PREVIEW_DATA_CHUNK),
    }),
  },
  "remote.groupEvidence.verify": { params: source.extend({ digest }), result: ok },
  "remote.groupEvidence.export": { params: GroupEvidenceExportSchema, result: ok },
} as const;

export type GroupEvidenceStep = z.infer<typeof step>;
export type GroupEvidenceSource = z.infer<typeof source>;
export type GroupEvidenceExport = z.infer<typeof GroupEvidenceExportSchema>;
export type GroupEvidenceCriterion = z.infer<
  (typeof RemoteGroupEvidenceMethods)["remote.groupEvidence.list"]["result"]
>[number];
