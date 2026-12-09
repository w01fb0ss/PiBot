import { type GroupPlanProgress, RpcError, RpcErrorCodes } from "@pibot/protocol";
import { useRpc, useT } from "@pibot/renderer-kit";
import { Button, Icon } from "@pibot/ui";
import { useEffect, useRef, useState } from "react";
import styles from "./group-plan.module.css";

// Same period key pattern produced by workflow-folder.ts (`YYYY-MM-DD`, `YYYY-Wnn`, `YYYY-MM`, optional `-n`).
const PERIOD = /^\d{4}-(?:\d{2}-\d{2}|W\d{2}|\d{2})(?:-\d{1,3})?$/;

function outputPeriod(folder: string): string | undefined {
  const leaf = folder
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .at(-1);
  return leaf && PERIOD.test(leaf) ? leaf : undefined;
}

/**
 * Short output-folder summary (`plan · date`) with a button that reveals the folder in the OS file
 * manager through `groups.folders.reveal`; the raw absolute path stays in the tooltip only.
 */
export function PlanOutputFolder({
  groupId,
  planName,
  folder,
  outputFolder,
  checked = false,
}: {
  groupId: string;
  planName: string;
  folder: string;
  outputFolder?: GroupPlanProgress["outputFolder"];
  /** True once `groups.plan.progress` has returned for a started plan. */
  checked?: boolean;
}) {
  const t = useT();
  const { peer } = useRpc();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<"failed" | "unsupported">();
  const pending = useRef<AbortController | undefined>(undefined);
  const folderId = outputFolder?.folderId;
  const relativePath = outputFolder?.path;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a different target or peer owns a fresh request lifetime.
  useEffect(() => {
    setBusy(false);
    setFailed(undefined);
    return () => {
      pending.current?.abort();
      pending.current = undefined;
    };
  }, [peer, groupId, folder, folderId, relativePath]);
  const period = outputPeriod(folder);
  const label = period ? `${planName} · ${period}` : planName;
  const ready = Boolean(outputFolder?.exists);
  const tooltip = ready
    ? folder
    : checked && !outputFolder
      ? t("log.unsupported")
      : t("group.plan.outputFolderPending");
  const open = async () => {
    if (!peer || !outputFolder?.exists || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setFailed(undefined);
    try {
      await peer.call(
        "groups.folders.reveal",
        {
          groupId,
          folderId: outputFolder.folderId,
          path: outputFolder.path,
        },
        { signal: controller.signal, timeoutMs: 20_000 },
      );
    } catch (error) {
      if (!controller.signal.aborted)
        setFailed(
          error instanceof RpcError && error.code === RpcErrorCodes.unsupported
            ? "unsupported"
            : "failed",
        );
    } finally {
      if (pending.current === controller) {
        pending.current = undefined;
        setBusy(false);
      }
    }
  };
  return (
    <div className={styles.outputFolder}>
      <span>{t("group.plan.outputFolderLabel", { label })}</span>
      <Button
        variant="pill"
        className={styles.outputFolderButton}
        disabled={!ready || !peer || busy}
        title={tooltip}
        onClick={() => void open()}
      >
        <Icon name="folder" size={14} />
        {t("group.plan.openOutputFolder")}
      </Button>
      {failed && (
        <span role="alert" className={styles.outputFolderError}>
          {t(failed === "unsupported" ? "log.unsupported" : "log.actionError")}
        </span>
      )}
    </div>
  );
}
