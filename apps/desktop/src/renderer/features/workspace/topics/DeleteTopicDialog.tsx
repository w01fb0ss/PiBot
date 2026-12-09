import { useAction, useRpc, useT } from "@pibot/renderer-kit";
import { Button, Icon } from "@pibot/ui";
import { topicDeleteError } from "../../chat/topics/use-topic-archive.ts";
import { Overlay } from "../Overlay.tsx";
import styles from "../workspace.module.css";

export function DeleteTopicDialog({
  botId,
  topicId,
  name,
  close,
  deleted,
}: {
  botId: string;
  topicId: string;
  name?: string;
  close(): void;
  deleted(): void;
}) {
  const t = useT();
  const { peer } = useRpc();
  const task = useAction();
  return (
    <Overlay icon="trash" tone="red" title={t("topic.deleteTitle")} close={close} busy={task.busy}>
      {name && <p>{name}</p>}
      <p>{t("topic.deleteBody")}</p>
      <div className={`${styles.actions} ${styles.actionsEnd}`}>
        <Button
          variant="secondary"
          data-dialog-initial-focus=""
          disabled={task.busy}
          onClick={close}
        >
          {t("common.cancel")}
        </Button>
        <Button
          className={styles.deleteButton}
          disabled={!peer || task.busy}
          loading={task.busy}
          onClick={() => {
            if (!peer) return;
            void task
              .run<unknown>(
                (signal) =>
                  peer.call("topics.delete", { botId, topicId }, { signal, timeoutMs: 30000 }),
                topicDeleteError,
              )
              .then((result) => {
                if (result) deleted();
              });
          }}
        >
          <Icon name="trash" />
          {t("workspace.deletePermanently")}
        </Button>
      </div>
      {task.error && (
        <p role="alert" className={styles.error}>
          {t(task.error)}
        </p>
      )}
    </Overlay>
  );
}
