import { createHash } from "node:crypto";
import {
  type DeliveryEvidence,
  DeliveryEvidenceSchema,
  type GroupEvidenceCriterion,
  type GroupEvidenceSource,
  type GroupEvidenceStep,
  GroupPlanProgressSchema,
  ImageContentSchema,
  type MethodParams,
  type Methods,
  PREVIEW_DATA_CHUNK,
  RpcError,
  RpcErrorCodes,
} from "@pibot/protocol";

type Dispatch = (
  method: keyof typeof Methods,
  params: unknown,
  signal: AbortSignal,
) => Promise<unknown>;
type Screenshot = Extract<DeliveryEvidence, { kind: "screenshot" }>;
type Entry = { data: string; digest: string; computerStepId: string; expires: number };
const unavailable = () => new RpcError(RpcErrorCodes.invalidParams, "group_evidence_unavailable");
const changed = () => new RpcError(RpcErrorCodes.invalidParams, "group_evidence_changed");
const TTL_MS = 120_000;

/** The gateway never accepts a Bot, conversation, computer step ID, or filesystem path. */
export function groupEvidence(dispatch: Dispatch) {
  let active: { key: string; entry: Entry } | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  const clear = () => {
    active = undefined;
    clearTimeout(expiry);
  };

  async function attempts(
    { groupId, workflowRunId, stepId }: GroupEvidenceStep,
    signal: AbortSignal,
  ) {
    try {
      const progress = GroupPlanProgressSchema.parse(
        await dispatch(
          "groups.plan.progress",
          {
            groupId,
            workflowRunId,
            includeCollaborationFacts: true,
          },
          signal,
        ),
      );
      return (
        progress.collaboration?.acceptance.find((step) => step.stepId === stepId)?.attempts ?? []
      );
    } catch (error) {
      if (error instanceof RpcError && error.code === RpcErrorCodes.invalidParams)
        throw unavailable();
      throw error;
    }
  }

  async function record(
    scope: { botId: string; conversationId: string },
    runId: string,
    id: string,
    signal: AbortSignal,
  ) {
    try {
      const item = DeliveryEvidenceSchema.parse(
        await dispatch("deliveryEvidence.get", { ...scope, id }, signal),
      );
      if (
        item.id === id &&
        item.runId === runId &&
        item.botId === scope.botId &&
        item.conversationId === scope.conversationId &&
        item.kind === "screenshot"
      )
        return item;
      return undefined;
    } catch (error) {
      if (error instanceof RpcError && error.code === RpcErrorCodes.invalidParams) return undefined;
      throw error;
    }
  }

  async function source(input: GroupEvidenceSource, signal: AbortSignal): Promise<Screenshot> {
    for (const attempt of await attempts(input, signal)) {
      if (
        !attempt.scope ||
        !attempt.criteria.some((criterion) => criterion.evidenceIds.includes(input.id))
      )
        continue;
      const item = await record(attempt.scope, attempt.runId, input.id, signal);
      if (item) return item;
    }
    throw unavailable();
  }

  async function available(input: GroupEvidenceSource, signal: AbortSignal) {
    const item = await source(input, signal);
    if (!item.available) throw unavailable();
    return item;
  }

  async function readImage(item: Screenshot, signal: AbortSignal) {
    const image = ImageContentSchema.parse(
      await dispatch(
        "computer.screenshot.view",
        {
          stepId: item.computerStepId,
          format: "png",
        },
        signal,
      ),
    );
    if (image.mimeType !== "image/png")
      throw new RpcError(RpcErrorCodes.unsupported, "group_evidence_format_unavailable");
    signal.throwIfAborted();
    return {
      data: image.data,
      computerStepId: item.computerStepId,
      digest: createHash("sha256").update(Buffer.from(image.data, "base64")).digest("hex"),
    };
  }

  return {
    clear,
    source,
    async list(input: GroupEvidenceStep, signal: AbortSignal): Promise<GroupEvidenceCriterion[]> {
      const attempt = (await attempts(input, signal)).at(-1);
      if (!attempt) return [];
      const criteria: GroupEvidenceCriterion[] = [];
      const known = new Map<string, Screenshot | undefined>();
      for (const { id, label, status, evidenceIds } of attempt.criteria) {
        const screenshots: GroupEvidenceCriterion["screenshots"] = [];
        // The collaboration contract already caps each criterion at five linked records.
        for (const evidenceId of evidenceIds) {
          signal.throwIfAborted();
          if (attempt.scope && !known.has(evidenceId))
            known.set(evidenceId, await record(attempt.scope, attempt.runId, evidenceId, signal));
          const evidence = known.get(evidenceId);
          if (evidence)
            screenshots.push({
              id: evidence.id,
              available: evidence.available,
              createdAt: evidence.capturedAt,
            });
        }
        criteria.push({ id, ...(label ? { label } : {}), status, screenshots });
      }
      return criteria;
    },
    async thumbnail(input: GroupEvidenceSource, signal: AbortSignal) {
      const item = await available(input, signal);
      return dispatch("computer.screenshot.thumbnail", { stepId: item.computerStepId }, signal);
    },
    async read(
      { offset, digest, ...input }: MethodParams["remote.groupEvidence.read"],
      signal: AbortSignal,
    ) {
      // Every chunk is an authenticated read. Do not keep serving a cached image after the
      // plan was archived, replaced or lost the link to this screenshot.
      const item = await available(input, signal);
      const key = JSON.stringify([input.groupId, input.workflowRunId, input.stepId, input.id]);
      let entry =
        active?.key === key &&
        active.entry.digest === digest &&
        active.entry.computerStepId === item.computerStepId &&
        active.entry.expires > Date.now()
          ? active.entry
          : undefined;
      if (!entry) {
        const image = await readImage(item, signal);
        if (digest && digest !== image.digest) throw changed();
        entry = { ...image, expires: Date.now() + TTL_MS };
        clear();
        active = { key, entry };
        expiry = setTimeout(clear, TTL_MS);
        expiry.unref();
      }
      const total = entry.data.length;
      if (offset >= total || offset % PREVIEW_DATA_CHUNK !== 0) throw unavailable();
      const data = entry.data.slice(offset, offset + PREVIEW_DATA_CHUNK);
      if (offset + data.length === total) clear();
      return { mimeType: "image/png" as const, digest: entry.digest, offset, total, data };
    },
    async verify(
      { digest, ...input }: MethodParams["remote.groupEvidence.verify"],
      signal: AbortSignal,
    ) {
      const item = await available(input, signal);
      if ((await readImage(item, signal)).digest !== digest) throw changed();
      return { ok: true as const };
    },
  };
}
