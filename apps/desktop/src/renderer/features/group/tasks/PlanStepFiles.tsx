import type { ChatPeer } from "@pibot/client-core";
import type { GroupPlanCard, GroupPlanProgress } from "@pibot/protocol";
import { useT } from "@pibot/renderer-kit";
import { Icon } from "@pibot/ui";
import styles from "./group-plan.module.css";
import { useOpenFile } from "./use-open-file.ts";

const IMAGE = /\.(png|jpe?g|gif|webp|svg|bmp)$/i;

/** The files a finished step handed over; each opens where the plan's output folder is local. */
export function PlanStepFiles({
  peer,
  groupId,
  step,
  files,
  outputFolder,
}: {
  peer: ChatPeer;
  groupId: string;
  step: GroupPlanProgress["steps"][number];
  files: GroupPlanCard["plan"]["steps"][number]["deliverables"];
  outputFolder?: GroupPlanProgress["outputFolder"];
}) {
  const t = useT();
  const opener = useOpenFile(peer, groupId);
  // Files in a step's own workspace reach the output folder only when that workspace is merged.
  const landed = !step.workspace || step.workspace === "merged" || step.workspace === "shared";
  if (step.status !== "passed" || !landed || !files.length) return null;
  return (
    <span className={styles.stepFiles}>
      {files.map((file) => {
        const name = file.path.split("/").at(-1);
        const icon = <Icon name={IMAGE.test(file.path) ? "image" : "file"} size={13} />;
        if (!outputFolder?.exists)
          return (
            <span key={file.id} className={styles.stepFile} title={file.path}>
              {icon}
              <span>{name}</span>
            </span>
          );
        const path = [outputFolder.path, file.path].filter(Boolean).join("/");
        return (
          <button
            key={file.id}
            type="button"
            className={styles.stepFile}
            title={file.path}
            aria-label={t("group.brief.open", { path: file.path })}
            aria-busy={opener.busy === path}
            disabled={!!opener.busy}
            onClick={() => void opener.open({ folderId: outputFolder.folderId, path })}
          >
            {icon}
            <span>{name}</span>
          </button>
        );
      })}
      {opener.failed && (
        <span className={styles.outputFolderError} role="alert">
          {t("group.openFailed")}
        </span>
      )}
    </span>
  );
}
