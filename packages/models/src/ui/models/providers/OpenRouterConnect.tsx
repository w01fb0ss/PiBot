import type { ProviderAuthState } from "@pibot/models-contract/full";
import {
  KeychainErrorCard,
  setupStyles as styles,
  TaskStatus,
  useRpc,
  useT,
  useTask,
} from "@pibot/renderer-kit";
import { Button, TextField } from "@pibot/ui";
import { useEffect, useRef, useState } from "react";
import { requirePeer, writeCredential } from "../../setup/operations.ts";
import css from "./plan-signin.module.css";
import { useChatGPTLogin } from "./use-chatgpt-login.ts";

const OPENROUTER_PROVIDER = "openrouter";

function openRouterErrorKey(error: ProviderAuthState["error"]) {
  switch (error) {
    case "cancelled":
      return "openrouter.connect.error.cancelled" as const;
    case "timeout":
      return "openrouter.connect.error.timeout" as const;
    case "network":
      return "openrouter.connect.error.network" as const;
    case "auth_failed":
      return "openrouter.connect.error.auth_failed" as const;
    default:
      return "openrouter.connect.error.internal" as const;
  }
}

/**
 * One-click OpenRouter OAuth PKCE connect card: opens OpenRouter in the user's browser,
 * exchanges the one-time S256 PKCE code for a user-scoped API key, saves it encrypted in
 * system storage, and refreshes the live OpenRouter model catalog.
 */
export function OpenRouterConnect({
  configured,
  busy: parentBusy,
  blocked,
  compact = false,
  onConnected,
}: {
  configured: boolean;
  busy: boolean;
  blocked: boolean;
  compact?: boolean;
  onConnected(): Promise<void>;
}) {
  const t = useT();
  const { peer } = useRpc();
  const task = useTask("openrouter-pkce");
  const login = useChatGPTLogin(OPENROUTER_PROVIDER, true, "disconnected");
  const [pasted, setPasted] = useState("");
  const prevState = useRef(login.state.state);
  const onConnectedRef = useRef(onConnected);
  onConnectedRef.current = onConnected;
  const { state, error } = login.state;
  const disabled = parentBusy || task.busy || blocked || !peer;

  useEffect(() => {
    const previous = prevState.current;
    prevState.current = state;
    if (previous === "connecting" && state === "connected") {
      void onConnectedRef.current();
    }
  }, [state]);

  const start = () =>
    void task.run(async () => {
      await login.apply(() =>
        writeCredential(() =>
          requirePeer(peer).call("providers.login", { providerId: OPENROUTER_PROVIDER }),
        ),
      );
    });

  return (
    <div className={styles.stack}>
      <TaskStatus task={task} />
      {state === "error" &&
        (error === "secrets_unavailable" ? (
          <KeychainErrorCard onRetry={start} busy={task.busy} />
        ) : (
          <p className={css.band} data-tone="danger" role="alert">
            {t(openRouterErrorKey(error))}
          </p>
        ))}
      {state === "disconnected" && error === "cancelled" && (
        <p className={css.band} data-tone="warn" role="status">
          {t("openrouter.connect.error.cancelled")}
        </p>
      )}
      {state === "connecting" ? (
        <>
          <p role="status">{t("openrouter.connect.browser")}</p>
          {login.step?.kind === "manual_code" && (
            <details className={css.manual}>
              <summary>{t("openrouter.connect.manual")}</summary>
              <form
                className={styles.stack}
                onSubmit={(event) => {
                  event.preventDefault();
                  const value = pasted;
                  setPasted("");
                  void task.run(() => login.input(value));
                }}
              >
                <p className={styles.note}>{t("openrouter.connect.manualHint")}</p>
                <TextField
                  label={t("openrouter.connect.manualField")}
                  type="password"
                  autoComplete="off"
                  value={pasted}
                  disabled={disabled}
                  onChange={(event) => setPasted(event.target.value)}
                />
                <Button type="submit" variant="secondary" disabled={disabled || !pasted.trim()}>
                  {t("openrouter.connect.manualSubmit")}
                </Button>
              </form>
            </details>
          )}
          <div className={css.actions}>
            <Button
              variant="secondary"
              disabled={!peer}
              onClick={() =>
                void task.run(async () => {
                  await requirePeer(peer).call("providers.cancelLogin", {
                    providerId: OPENROUTER_PROVIDER,
                  });
                })
              }
            >
              {t("common.cancel")}
            </Button>
          </div>
        </>
      ) : (
        <div className={styles.stack}>
          <div className={css.actions}>
            <Button
              variant={configured ? "secondary" : "primary"}
              className={compact && !configured ? css.wide : undefined}
              loading={task.busy}
              disabled={disabled}
              onClick={start}
            >
              {t(configured ? "openrouter.connect.reconnect" : "openrouter.connect.button")}
            </Button>
          </div>
          {!(compact && configured) && (
            <p className={styles.note}>{t("openrouter.connect.note")}</p>
          )}
        </div>
      )}
    </div>
  );
}
