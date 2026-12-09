import type { DeliveryEvidence, Run } from "@pibot/protocol-base";
import {
  DeliveryEvidenceRepo,
  GroupAcceptanceEvidenceRepo,
  type GroupWorkflowStepRecord,
  type HandoffRecord,
} from "@pibot/storage";
import type { GroupService } from "./group-service.ts";

/** A screenshot-specific criterion uses the existing wire contract, so older clients can render it. */
export function screenshotEvidenceCriterion(item: { check: string; text?: string | null }) {
  return (item.check === "exists" || item.check === "verdict") && screenshotEvidenceText(item.text);
}

export function screenshotEvidenceText(text?: string | null) {
  return /^(?:Screenshot evidence:|截图凭证[:：])/iu.test(text ?? "");
}

function usable(item: DeliveryEvidence, verdict: "pass" | "fail") {
  if (item.kind === "screenshot") return item.available;
  if (item.kind !== "command" || item.exitCode === null || !item.finishedAt) return false;
  return verdict === "pass"
    ? item.toolStatus === "done" && item.exitCode === 0
    : item.toolStatus === "done" || item.toolStatus === "error";
}

/** Bind each verdict to observations from the run which actually wrote the report. */
export async function groupVerdictEvidence(
  service: GroupService,
  run: Run,
  record: HandoffRecord,
  signal: AbortSignal,
) {
  const count = record.spec.acceptance.filter((item) => item.check === "verdict").length;
  const links = new Map<string, string[]>();
  const screenshotChecks = new Set(
    record.spec.acceptance.filter(screenshotEvidenceCriterion).map((item) => item.id),
  );
  if (!count && !screenshotChecks.size)
    return { links, verifyScreenshot: undefined, verifyVerdict: undefined };
  const observations = new DeliveryEvidenceRepo(service.deps.db).observed(run.id, run);
  const captureCount = record.spec.acceptance.filter(
    (item) => item.check === "exists" && screenshotChecks.has(item.id),
  ).length;
  const availableShots = new Set<string>();
  if (screenshotChecks.size) {
    for (const item of observations) {
      if (item.kind !== "screenshot" || !item.available) continue;
      const current = await service.deps.local.evidence.get(
        { botId: run.botId, conversationId: run.conversationId },
        item.id,
        signal,
      );
      if (current.kind === "screenshot" && current.available) availableShots.add(item.id);
    }
  }
  return {
    links,
    // Capture is not a verdict about someone else's work. An ordinary exists check
    // still checks the actual description file, and additionally needs this observation.
    verifyScreenshot(criterionId: string) {
      if (!screenshotChecks.has(criterionId) || captureCount !== 1) return false;
      const proven = [...availableShots].slice(0, 5);
      if (!proven.length) return false;
      links.set(criterionId, proven);
      return true;
    },
    verifyVerdict(criterionId: string, verdict: "pass" | "fail", report: string) {
      const cited = new Set(
        [
          ...report.matchAll(
            /^Evidence[ \t]+([A-Za-z0-9_-]{1,40})[ \t]*:[ \t]*([a-f0-9-]{36})[ \t]*$/gimu,
          ),
        ]
          .filter((match) => match[1] === criterionId)
          .map((match) => match[2]),
      );
      const proven = observations
        .filter(
          (item) =>
            usable(item, verdict) &&
            (!screenshotChecks.has(criterionId) || availableShots.has(item.id)) &&
            (cited.has(item.id) || (count === 1 && !cited.size)),
        )
        .slice(0, 5)
        .map((item) => item.id);
      if (!proven.length) return false;
      links.set(criterionId, proven);
      return true;
    },
  };
}

export function unverifiedAcceptance(record: HandoffRecord, proof?: ReadonlySet<string>): boolean {
  return record.spec.acceptance.some((criterion) => {
    if (criterion.check === "manual") return false;
    const observed = record.result?.items.find((item) => item.id === criterion.id);
    return (
      !observed ||
      observed.status === "manual" ||
      (screenshotEvidenceCriterion(criterion) &&
        observed.status === "pass" &&
        proof !== undefined &&
        !proof.has(criterion.id)) ||
      (criterion.check === "verdict" &&
        observed.status === "pass" &&
        (!observed.verdict || (proof !== undefined && !proof.has(criterion.id))))
    );
  });
}

export function attemptAcceptanceUnverified(
  service: GroupService,
  taskId: string,
  runId: string,
  record: HandoffRecord,
): boolean {
  if (!record.spec.acceptance.some((item) => item.check !== "manual")) return false;
  const evidence = new GroupAcceptanceEvidenceRepo(service.deps.db).forAttempt(taskId, runId);
  return unverifiedAcceptance(record, new Set(evidence.map((item) => item.criterionId)));
}

export function stepAcceptanceUnverified(service: GroupService, step: GroupWorkflowStepRecord) {
  if (!step.taskId || !step.executionRunId) return false;
  const handoff = service.handoffs.repo.get(step.taskId);
  return (
    !!handoff?.result &&
    attemptAcceptanceUnverified(service, step.taskId, step.executionRunId, handoff)
  );
}
