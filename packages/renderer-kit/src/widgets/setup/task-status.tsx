import { KeychainErrorCard } from "../KeychainErrorCard.tsx";
import { isKeychainErrorKey, isKeychainTimeoutKey } from "../keychain-error.ts";
import styles from "./setup.module.css";
import type { useTask } from "./use-task.ts";

export function TaskStatus({
  task,
}: {
  task: Pick<ReturnType<typeof useTask>, "error" | "success"> &
    Partial<Pick<ReturnType<typeof useTask>, "errorKey" | "busy" | "retry">>;
}) {
  const keychain = isKeychainErrorKey(task.errorKey);
  const timeout = isKeychainTimeoutKey(task.errorKey);
  return (
    <>
      {keychain ? (
        <KeychainErrorCard onRetry={task.retry} busy={task.busy} timeout={timeout} />
      ) : (
        task.error && (
          <p role="alert" className={styles.error}>
            {task.error}
          </p>
        )
      )}
      {task.success && (
        <p role="status" className={styles.success}>
          {task.success}
        </p>
      )}
    </>
  );
}
