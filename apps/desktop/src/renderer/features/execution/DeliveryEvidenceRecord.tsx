import type { DeliveryEvidence } from "@pibot/protocol";
import { useRpc, useSettings, useT } from "@pibot/renderer-kit";
import { Button, Icon } from "@pibot/ui";
import { useEffect, useRef, useState } from "react";
import { RunLogButton } from "../run-log/Viewer.tsx";
import { EvidenceScreenshot } from "./EvidenceScreenshot.tsx";
import { ReviewFindings } from "./ReviewFindings.tsx";
import styles from "./review-evidence.module.css";
import { useEvidenceRecord } from "./review-evidence-data.ts";

export function DeliveryEvidenceRecord({
  entry,
  revision,
}: {
  entry: DeliveryEvidence;
  revision: number;
}) {
  const { t, language } = useSettings(),
    [open, setOpen] = useState(false);
  return (
    <article className={styles.row}>
      <Button
        variant="ghost"
        className={styles.recordSummary}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name={open ? "chevron" : "chevronRight"} size={13} />
        <span>
          {entry.kind === "command"
            ? t("agentReview.command", { code: entry.exitCode ?? t("agentReview.unknown") })
            : t(`agentReview.record.${entry.kind}`)}
        </span>
        <time className={styles.time} dateTime={entry.createdAt}>
          {new Date(entry.createdAt).toLocaleString(language)}
        </time>
      </Button>
      {open && <DeliveryRecordDetails {...entry} revision={revision} />}
    </article>
  );
}
export function DeliveryRecordDetails({
  botId,
  conversationId,
  id,
  runId,
  kind,
  revision = 0,
  inline = false,
}: Pick<DeliveryEvidence, "botId" | "conversationId" | "id" | "runId"> & {
  kind?: DeliveryEvidence["kind"];
  revision?: number;
  inline?: boolean;
}) {
  const { peer } = useRpc(),
    t = useT(),
    [retry, setRetry] = useState(0);
  const record = useEvidenceRecord(
    peer,
    `${botId}:${conversationId}:${id}`,
    revision + retry,
    async (signal) => {
      if (!peer) throw new Error("Disconnected");
      const value = await peer.call(
        "deliveryEvidence.get",
        { botId, conversationId, id, ...(inline ? { includeCommand: true } : {}) },
        { signal, timeoutMs: 20000 },
      );
      if (
        value.id !== id ||
        value.botId !== botId ||
        value.conversationId !== conversationId ||
        value.runId !== runId ||
        (kind && value.kind !== kind)
      )
        throw new Error("Evidence scope mismatch");
      return value;
    },
  );
  const [image, setImage] = useState<{ id: string; src: string; generation: number }>(),
    [imageError, setImageError] = useState(false),
    [imageBusy, setImageBusy] = useState(false);
  const active = useRef<AbortController | undefined>(undefined);
  const imageGeneration = useRef(0);
  useEffect(() => () => active.current?.abort(), []);
  const readScreenshot = async (
    value: Extract<DeliveryEvidence, { kind: "screenshot" }>,
    signal: AbortSignal,
  ) => {
    if (!peer) throw new Error("Disconnected");
    const checked = await peer.call(
      "deliveryEvidence.get",
      { botId: value.botId, conversationId: value.conversationId, id: value.id },
      { signal, timeoutMs: 20000 },
    );
    if (
      checked.id !== value.id ||
      checked.botId !== value.botId ||
      checked.conversationId !== value.conversationId ||
      checked.runId !== value.runId ||
      checked.kind !== "screenshot" ||
      !checked.available ||
      checked.computerStepId !== value.computerStepId
    )
      throw new Error("Unavailable screenshot");
    const result = await peer.call(
      "computer.screenshot.view",
      { stepId: checked.computerStepId },
      { signal, timeoutMs: 20000 },
    );
    return `data:${result.mimeType};base64,${result.data}`;
  };
  const screenshot = async (value: Extract<DeliveryEvidence, { kind: "screenshot" }>) => {
    if (!peer || imageBusy) return;
    active.current?.abort();
    const controller = new AbortController();
    const generation = ++imageGeneration.current;
    active.current = controller;
    setImage(undefined);
    setImageError(false);
    setImageBusy(true);
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]);
      const src = await readScreenshot(value, signal);
      if (!signal.aborted) setImage({ id: value.id, src, generation });
    } catch {
      if (!controller.signal.aborted) setImageError(true);
    } finally {
      if (!controller.signal.aborted) setImageBusy(false);
    }
  };
  const value = record.value;
  return (
    <div className={styles.recordDetails}>
      {record.busy && <p role="status">{t("common.loading")}</p>}
      {record.error && (
        <p role="alert" className={styles.error}>
          {t("agentReview.unavailable")}{" "}
          <Button variant="ghost" onClick={() => setRetry((v) => v + 1)}>
            {t("common.retry")}
          </Button>
        </p>
      )}
      {value?.kind === "command" && (
        <>
          {value.command && <code>{value.command}</code>}
          <p>
            {t(
              value.exitCode === 0 && value.toolStatus === "done"
                ? "agentReview.status.commandDone"
                : "agentReview.status.commandOther",
            )}{" "}
            · {t("agentWork.exitCode", { code: value.exitCode ?? t("agentReview.unknown") })}
          </p>
          {!inline &&
            (value.logAvailable ? (
              <RunLogButton
                details={{
                  runId: value.runId,
                  ...(value.toolCallId ? { toolCallId: value.toolCallId } : {}),
                  botId: value.botId,
                  command: t("agentReview.command", {
                    code: value.exitCode ?? t("agentReview.unknown"),
                  }),
                  exitCode: value.exitCode,
                  durationMs: value.durationMs,
                }}
              />
            ) : (
              <p className={styles.hint}>{t("agentReview.unavailable")}</p>
            ))}
        </>
      )}
      {value?.kind === "screenshot" && !value.available && (
        <p className={styles.hint}>{t("agentReview.unavailable")}</p>
      )}
      {value?.kind === "screenshot" && value.available && (
        <Button
          variant="ghost"
          disabled={imageBusy || !value.available}
          onClick={() => void screenshot(value)}
        >
          {t("agentReview.screenshot")}
        </Button>
      )}
      {value?.kind === "unverified" && <p>{t("agentReview.unverified", { label: value.label })}</p>}
      {value?.kind === "review" && <ReviewFindings review={value.review} />}

      {imageError && (
        <p role="alert" className={styles.error}>
          {t("agentReview.unavailable")}
        </p>
      )}
      {value?.kind === "screenshot" && value.available && image?.id === value.id && (
        <EvidenceScreenshot
          key={image.generation}
          image={image.src}
          close={() => setImage(undefined)}
          verify={(signal) => readScreenshot(value, signal)}
        />
      )}
    </div>
  );
}
