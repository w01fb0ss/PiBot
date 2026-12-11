// Presents the setup and management controls for a selected provider.
import {
  CHATGPT_CODEX_PROVIDER,
  MAGPIE_PROVIDER,
  type Provider,
  providerPlan,
  sponsorProvider,
} from "@pibot/models-contract/full";
import type { useTask } from "@pibot/renderer-kit";
import {
  modelDisplayName,
  setupStyles as styles,
  TaskStatus,
  useRpc,
  useT,
} from "@pibot/renderer-kit";
import { Button, Chip, TextField } from "@pibot/ui";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { requirePeer, saveKey, testProvider, writeCredential } from "../../setup/operations.ts";
import modelStyles from "../models.module.css";
import { ChatGPTSignIn } from "./ChatGPTSignIn.tsx";
import { ClaudePlanNote } from "./ClaudePlanNote.tsx";
import { CloudProviderForm } from "./cloud-provider.tsx";
import { CustomProviderForm } from "./custom-provider.tsx";
import { MagpieProviderForm } from "./magpie.tsx";
import { modelCountText } from "./model-count.ts";
import { OpenRouterConnect } from "./OpenRouterConnect.tsx";
import detailStyles from "./provider-detail.module.css";
import { providerMonogram } from "./provider-monogram.ts";

export type Task = ReturnType<typeof useTask>;
export type ConnectionState = "unknown" | "ok" | "failed";
export function ProviderForm({
  provider,
  testModelId,
  task,
  refresh,
  onDirtyChange,
  compact = false,
  saved,
  addModelIds,
}: {
  provider: Provider;
  testModelId?: string;
  /** Offered model ids to preselect in a custom provider's list (unsaved until the user saves). */
  addModelIds?: string[];
  task: Task;
  refresh(): Promise<void>;
  onDirtyChange?(dirty: boolean): void;
  /**
   * Onboarding already names the provider (its route or provider picker) and shows the
   * task status, and a first run has nothing to manage yet; it keeps only the key path.
   */
  compact?: boolean;
  /**
   * Onboarding's next step once a key is stored (its model picker). It takes the save row's
   * place while no replacement key is typed, so the step stays one screen tall.
   */
  saved?: ReactNode;
}) {
  const { peer } = useRpc();
  const t = useT();
  const [key, setKey] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const providerKey = `${provider.id}\0${provider.auth}`;
  const [connectionState, setConnectionState] = useState<{
    key: string;
    state: ConnectionState;
  }>({ key: providerKey, state: "unknown" });
  const connection: ConnectionState =
    provider.configured && connectionState.key === providerKey ? connectionState.state : "unknown";
  const setConnection = useCallback(
    (state: ConnectionState) => setConnectionState({ key: providerKey, state }),
    [providerKey],
  );
  useEffect(() => {
    if (provider.auth === "apiKey") onDirtyChange?.(!!key);
  }, [key, provider.auth, onDirtyChange]);
  if (!provider.available)
    return (
      <aside className={styles.panel}>
        <strong>
          {t(
            provider.unavailableReason
              ? `errors.${provider.unavailableReason}`
              : "common.comingSoon",
          )}
        </strong>
      </aside>
    );
  const sponsor = sponsorProvider(provider.id);
  const showSaved =
    saved !== undefined && provider.auth === "apiKey" && provider.configured && !key;
  // A free OpenRouter account has no credit for the usual test model, so a key just saved on
  // one is tried on the free model it will start with.
  const test = async (freeModel?: string) => {
    const rpc = requirePeer(peer);
    setConnection("unknown");
    try {
      const result = await testProvider(rpc, provider.id, freeModel ?? testModelId);
      // Credential-only checks (image-only providers) make no live request, so keep the chip at
      // "Saved" rather than "Connected".
      setConnection(result.verification === "credentials" ? "unknown" : "ok");
      task.setSuccess(
        t(
          result.verification === "credentials"
            ? "media.credentialsVerified"
            : "models.testSuccess",
          { count: result.modelCount ?? 0 },
        ),
      );
    } catch (error) {
      setConnection("failed");
      throw error;
    }
  };
  // Saved API/custom/cloud credentials are not confirmed connected until a live test passes.
  // Drive the chip only from connection test results so unrelated errors sharing `task` (such as
  // AddedModels, BuiltinVideoModels, remove, or selectAuth) never show a false failure state.
  const statusChip = !provider.configured
    ? undefined
    : provider.auth === "oauth"
      ? provider.chatgpt?.state === "reauthRequired"
        ? { tone: "warn" as const, label: t("auth.state.reauthRequired") }
        : provider.chatgpt?.state === "error"
          ? { tone: "danger" as const, label: t("auth.state.error") }
          : { tone: "ok" as const, label: t("auth.state.connected") }
      : connection === "failed"
        ? { tone: "danger" as const, label: t("auth.state.notConnected") }
        : connection === "ok"
          ? { tone: "ok" as const, label: t("auth.state.connected") }
          : { tone: "neutral" as const, label: t("setup.saved") };
  return (
    <aside
      aria-label={t("models.providerSettings")}
      className={compact ? styles.stack : `${styles.panel} ${styles.stack}`}
    >
      {!compact && (
        <div className={detailStyles.providerHeading}>
          <span
            aria-hidden="true"
            className={`${modelStyles.monogram} ${detailStyles.detailMonogram}`}
            data-group={provider.group}
          >
            {providerMonogram(provider.id, provider.name)}
          </span>
          <div>
            <h2>
              {provider.name}
              {sponsor && (
                <span className={detailStyles.sponsorBadge}>
                  <Chip tone="violet">{t("models.sponsor.label")}</Chip>
                </span>
              )}
            </h2>
            <p className={styles.note}>
              {t(`models.auth.${provider.auth}`)} · {modelCountText(provider, t)}
            </p>
          </div>
          {statusChip && (
            <Chip tone={statusChip.tone} className={detailStyles.connected}>
              {statusChip.label}
            </Chip>
          )}
        </div>
      )}
      {providerPlan(provider.id) && (
        <p className={styles.note}>
          {t("models.planKey", { plan: providerPlan(provider.id)?.name ?? "" })}
        </p>
      )}
      {sponsor && <p className={styles.note}>{t("models.sponsor.note")}</p>}
      {sponsor && (
        <div className={detailStyles.sponsorLinks}>
          <a
            className={detailStyles.sponsorLink}
            href={sponsor.websiteUrl}
            target="_blank"
            rel="noreferrer"
          >
            {t("models.sponsor.getKey")}
          </a>
          <a
            className={detailStyles.sponsorLink}
            href={sponsor.docsUrl}
            target="_blank"
            rel="noreferrer"
          >
            {t("models.sponsor.docs")}
          </a>
        </div>
      )}
      {provider.baseUrl && (
        <p className={styles.note}>{t("models.endpoint", { url: provider.baseUrl })}</p>
      )}
      {provider.id === "anthropic" && !compact && <ClaudePlanNote />}
      {provider.configured &&
        provider.auth !== "oauth" &&
        (compact || provider.keyHint !== undefined || statusChip?.tone !== "neutral") && (
          <p>
            {provider.keyHint === undefined
              ? t("setup.saved")
              : t("models.keySaved", { hint: provider.keyHint })}
          </p>
        )}
      {!compact && <TaskStatus task={task} />}
      {provider.auth === "apiKey" ? (
        <>
          {provider.id === "openrouter" && (
            <OpenRouterConnect
              configured={provider.configured}
              busy={task.busy}
              blocked={task.blocked}
              compact={compact}
              onConnected={async () => {
                setKey("");
                setConnection("ok");
                await refresh();
                task.setSuccess(t("openrouter.connect.success"));
              }}
            />
          )}
          {/* Onboarding says this next to its own model line; here it names the suggested model. */}
          {!compact && provider.freeModel && provider.freeModel.id === testModelId && (
            <p className={styles.note}>
              {t("openrouter.freeAccount", { name: modelDisplayName(provider.freeModel.name) })}
            </p>
          )}
          {provider.id === "openrouter" && !(compact && provider.configured) && (
            <p className={styles.note}>{t("openrouter.connect.orManual")}</p>
          )}
          <form
            className={styles.stack}
            onSubmit={(event) => {
              event.preventDefault();
              // Without the submit button, Enter in the lone key field still submits the form.
              if (!key) return;
              void task.run(async () => {
                const rpc = requirePeer(peer);
                if (task.blocked) return;
                setConnection("unknown");
                let saved: Awaited<ReturnType<typeof saveKey>>;
                try {
                  saved = await saveKey(rpc, provider.id, key);
                } finally {
                  setKey("");
                }
                await refresh();
                await test(saved.freeModel);
              });
            }}
          >
            <TextField
              label={t("models.apiKey")}
              description={provider.envVarName}
              type="password"
              autoComplete="new-password"
              value={key}
              disabled={task.busy || task.blocked || !peer}
              placeholder={t("models.pasteKey")}
              onChange={(event) => setKey(event.target.value)}
            />
            {/* Compact: once a key is saved, its hint line stands in for the note and the import. */}
            {!(compact && provider.configured) && (
              <p className={styles.note}>{t(compact ? "models.keyNoteShort" : "models.keyNote")}</p>
            )}
            {provider.envDetected && !(compact && provider.configured) && (
              <div className={detailStyles.envRow}>
                <p>{t("models.envDetected", { name: provider.envVarName ?? "" })}</p>
                <Button
                  variant="secondary"
                  disabled={task.busy || task.blocked || !peer}
                  onClick={() =>
                    void task.run(async () => {
                      setConnection("unknown");
                      const imported = await writeCredential(() =>
                        requirePeer(peer).call("providers.importFromEnv", {
                          providerId: provider.id,
                        }),
                      );
                      setKey("");
                      await refresh();
                      await test(imported.freeModel);
                    })
                  }
                >
                  {t("models.import")}
                </Button>
              </div>
            )}
            {!showSaved && (
              <Button type="submit" loading={task.busy} disabled={!key || task.blocked || !peer}>
                {t("models.saveAndTest")}
              </Button>
            )}
          </form>
          {showSaved && saved}
        </>
      ) : provider.auth === "oauth" ? (
        // The only sign-in provider is the ChatGPT plan (订阅); the heading above names it.
        <ChatGPTSignIn
          provider={provider}
          refresh={refresh}
          lead={
            <p className={styles.note}>
              {t(provider.id === CHATGPT_CODEX_PROVIDER ? "chatgpt.codex.intro" : "chatgpt.intro")}
            </p>
          }
        />
      ) : provider.id === MAGPIE_PROVIDER.id ? (
        <MagpieProviderForm
          provider={provider}
          refresh={refresh}
          task={task}
          onDirtyChange={onDirtyChange}
          onConnectionChange={setConnection}
        />
      ) : provider.auth === "custom" ? (
        <CustomProviderForm
          provider={provider}
          testModelId={testModelId}
          addModelIds={addModelIds}
          task={task}
          refresh={refresh}
          onDirtyChange={onDirtyChange}
          onConnectionChange={setConnection}
        />
      ) : provider.available && provider.auth === "cloud" ? (
        <CloudProviderForm
          provider={provider}
          task={task}
          refresh={refresh}
          onDirtyChange={onDirtyChange}
          onConnectionChange={setConnection}
        />
      ) : (
        <>
          <strong>{t("common.comingSoon")}</strong>
          <p className={styles.note}>{t("models.cloudSoon")}</p>
        </>
      )}
      {!compact && provider.configured && provider.auth !== "oauth" && (
        <>
          {provider.auth === "apiKey" && (
            <Button
              variant="secondary"
              disabled={task.busy || !peer}
              onClick={() =>
                void task.run(async () => {
                  setConnection("unknown");
                  await requirePeer(peer).call("providers.selectAuth", {
                    providerId: provider.id,
                    auth: "apiKey",
                  });
                  await refresh();
                })
              }
            >
              {t(provider.selectedAuth === "apiKey" ? "auth.active" : "auth.use")}
            </Button>
          )}
          <Button
            variant="secondary"
            disabled={
              task.busy ||
              !peer ||
              (provider.selectedAuth !== undefined && provider.selectedAuth !== provider.auth)
            }
            onClick={() => void task.run(() => test())}
          >
            {t("models.test")}
          </Button>
          {confirmRemove ? (
            <div className={styles.stack}>
              <p>{t("models.removeConfirm", { provider: provider.name })}</p>
              <div className={styles.wrap}>
                <Button
                  disabled={task.busy || !peer}
                  onClick={() =>
                    void task.run(async () => {
                      await requirePeer(peer).call("providers.remove", {
                        providerId: provider.id,
                        ...(provider.auth === "apiKey" || provider.auth === "cloud"
                          ? { auth: provider.auth }
                          : {}),
                      });
                      setConnection("unknown");
                      setKey("");
                      setConfirmRemove(false);
                      await refresh();
                    })
                  }
                >
                  {t("setup.confirmRemove")}
                </Button>
                <Button
                  variant="ghost"
                  disabled={task.busy}
                  onClick={() => setConfirmRemove(false)}
                >
                  {t("common.cancel")}
                </Button>
              </div>
            </div>
          ) : (
            <Button variant="ghost" disabled={task.busy} onClick={() => setConfirmRemove(true)}>
              {t("setup.remove")}
            </Button>
          )}
        </>
      )}
    </aside>
  );
}
