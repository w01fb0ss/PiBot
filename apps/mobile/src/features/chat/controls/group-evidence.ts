import {
  type GroupEvidenceExport,
  type GroupEvidenceSource,
  type GroupEvidenceStep,
  PREVIEW_DATA_CHUNK,
  RpcError,
  RpcErrorCodes,
} from "@pibot/protocol";
import type { MobileRuntime } from "../../../runtime/runtime.ts";
import type { Caller } from "./scope.ts";

export type {
  GroupEvidenceCriterion,
  GroupEvidenceSource,
  GroupEvidenceStep,
} from "@pibot/protocol";

export function isGroupEvidenceUnavailable(error: unknown) {
  return (
    error instanceof RpcError &&
    error.code === RpcErrorCodes.invalidParams &&
    [
      "group_evidence_unavailable",
      "group_evidence_changed",
      "computer_screenshot_missing",
    ].includes(error.message)
  );
}

export function readGroupEvidence(c: Caller, scope: GroupEvidenceStep, signal?: AbortSignal) {
  // The caller already checks the negotiated capability. A refused read should offer a retry.
  return c.call("remote.groupEvidence.list", scope, signal);
}

export function readGroupEvidenceThumbnail(
  c: Caller,
  scope: GroupEvidenceSource,
  signal?: AbortSignal,
) {
  return c.call("remote.groupEvidence.thumbnail", scope, signal);
}

/** One snapshot, bounded slices from the authenticated computer; the caller keeps it in memory. */
export async function readGroupEvidenceScreenshot(
  c: Caller,
  scope: GroupEvidenceSource,
  signal?: AbortSignal,
) {
  const first = await c.call("remote.groupEvidence.read", { ...scope, offset: 0 }, signal, 40_000);
  const parts = [first.data];
  let offset = first.data.length;
  for (;;) {
    const expected = Math.min(first.total, parts.length * PREVIEW_DATA_CHUNK);
    if (offset !== expected || first.offset !== 0 || first.total % 4 !== 0)
      throw new Error("group_evidence_incomplete");
    if (offset === first.total) break;
    signal?.throwIfAborted();
    const part = await c.call(
      "remote.groupEvidence.read",
      {
        ...scope,
        offset,
        digest: first.digest,
      },
      signal,
      40_000,
    );
    if (part.digest !== first.digest || part.total !== first.total || part.offset !== offset)
      throw new Error("group_evidence_incomplete");
    parts.push(part.data);
    offset += part.data.length;
  }
  return { mimeType: first.mimeType, digest: first.digest, data: parts.join("") };
}

export function verifyGroupEvidenceScreenshot(
  c: Caller,
  scope: GroupEvidenceSource,
  digest: string,
  signal?: AbortSignal,
) {
  return c.call("remote.groupEvidence.verify", { ...scope, digest }, signal, 40_000);
}

export function auditGroupEvidenceExport(
  runtime: MobileRuntime,
  computerId: string,
  scope: GroupEvidenceSource,
  outcome: GroupEvidenceExport["outcome"],
) {
  return runtime.reportGroupEvidenceExport(computerId, scope, outcome);
}
