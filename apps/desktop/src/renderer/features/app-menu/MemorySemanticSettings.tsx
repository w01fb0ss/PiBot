import type { MemorySemanticStatus, MethodParams } from "@pibot/protocol";
import { AppSelect, SettingsLine, SettingsRow, useRpc, useT } from "@pibot/renderer-kit";
import { Button, IconTile, Switch } from "@pibot/ui";
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import styles from "../workspace/memory/settings/memory-settings.module.css";
import menu from "./app-menu.module.css";

type Configure = MethodParams["memory.semantic.configure"];
type SemanticState = {
  status?: MemorySemanticStatus;
  busy: boolean;
  failed: boolean;
  configure(params: Configure): void;
  detect(): void;
};
const SemanticContext = createContext<SemanticState | undefined>(undefined);

export function MemorySemanticProvider({ children }: { children: ReactNode }) {
  const { peer } = useRpc();
  const [status, setStatus] = useState<MemorySemanticStatus>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const version = useRef(0);

  useEffect(() => {
    if (!peer) return;
    const lifetime = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      const requested = version.current;
      try {
        const value = await peer.call(
          "memory.semantic.status",
          {},
          {
            signal: lifetime.signal,
            timeoutMs: 4_000,
          },
        );
        if (!lifetime.signal.aborted && requested === version.current) setStatus(value);
      } catch {
        // Older owners and disconnected sessions leave this optional control unavailable.
      } finally {
        if (!lifetime.signal.aborted) timer = setTimeout(() => void refresh(), 1000);
      }
    };
    void refresh();
    return () => {
      lifetime.abort();
      clearTimeout(timer);
    };
  }, [peer]);
  const configure = (params: Configure) => {
    if (!peer || busy) return;
    version.current++;
    setBusy(true);
    setFailed(false);
    void peer
      .call("memory.semantic.configure", params)
      .then((value) => {
        setStatus(value);
      })
      .catch(() => setFailed(true))
      .finally(() => setBusy(false));
  };
  const detect = () => {
    if (!peer) return;
    const requested = version.current;
    void peer
      .call("memory.semantic.status", { detect: true })
      .then((value) => {
        if (requested === version.current) setStatus(value);
      })
      .catch(() => {
        // No local embedding source is advertised until a loopback probe succeeds.
      });
  };
  return (
    <SemanticContext.Provider value={{ status, busy, failed, configure, detect }}>
      {children}
    </SemanticContext.Provider>
  );
}

function Progress({ status }: { status: MemorySemanticStatus }) {
  const t = useT();
  if (status.phase === "download") return t("memorySettings.semantic.downloading");
  if (status.phase === "indexing")
    return t("memorySettings.semantic.indexing", {
      count: status.indexed,
      total: status.indexed + status.pending,
    });
  if (status.problem) return t(`memorySettings.semantic.problem.${status.problem}`);
  return status.enabled
    ? t("memorySettings.semantic.ready", {
        model: status.source === "builtin" ? t("memorySettings.semantic.builtin") : "Ollama",
        count: status.indexed,
      })
    : t("memorySettings.semantic.off");
}

function Recovery({ state }: { state: SemanticState }) {
  const t = useT();
  const issue = state.status?.problem;
  if (!issue && !state.failed) return null;
  return (
    <div className={styles.toolbar}>
      {issue !== "unsupported" && (
        <Button
          variant="pill"
          className={styles.small}
          disabled={state.busy}
          onClick={() =>
            state.configure(
              state.failed && !state.status?.enabled
                ? { action: "enable", source: "builtin" }
                : { action: issue === "index" ? "rebuild" : "retry" },
            )
          }
        >
          {t(
            issue === "index" ? "memorySettings.semantic.rebuild" : "memorySettings.semantic.retry",
          )}
        </Button>
      )}
      {state.status?.enabled && (
        <Button
          variant="pill"
          className={styles.small}
          disabled={state.busy}
          onClick={() => state.configure({ action: "disable" })}
        >
          {t("memorySettings.semantic.turnOff")}
        </Button>
      )}
    </div>
  );
}

export function MemorySemanticInvitation() {
  const state = useContext(SemanticContext);
  const t = useT();
  const status = state?.status;
  if (
    !state ||
    !status ||
    (!status.offered && !["download", "error", "indexing"].includes(status.phase))
  )
    return null;
  return (
    <div className={`${styles.card} ${menu.semanticCard}`} aria-live="polite">
      <IconTile icon="search" tone="teal" />
      <div className={menu.semanticCopy}>
        {status.offered ? (
          <>
            <strong>{t("memorySettings.semantic.inviteTitle")}</strong>
            <p>{t("memorySettings.semantic.inviteBody")}</p>
          </>
        ) : (
          <p>
            <Progress status={status} />
          </p>
        )}
        {state.failed && <p role="alert">{t("memorySettings.semantic.failed")}</p>}
      </div>
      {status.offered ? (
        <div className={styles.toolbar}>
          <Button
            variant="pill"
            className={styles.small}
            disabled={state.busy}
            onClick={() => state.configure({ action: "dismiss" })}
          >
            {t("memorySettings.semantic.dismiss")}
          </Button>
          <Button
            variant="pill"
            className={styles.small}
            disabled={state.busy}
            onClick={() => state.configure({ action: "enable", source: "builtin" })}
          >
            {t("memorySettings.semantic.accept")}
          </Button>
        </div>
      ) : (
        <Recovery state={state} />
      )}
    </div>
  );
}

export function MemorySemanticSetting({ disabled, open }: { disabled: boolean; open: boolean }) {
  const state = useContext(SemanticContext);
  const t = useT();
  const detect = state?.detect;
  const latest = useRef(detect);
  latest.current = detect;
  useEffect(() => {
    if (open) latest.current?.();
  }, [open]);
  if (!state?.status) return null;
  const { status } = state;
  return (
    <>
      <SettingsRow
        icon="search"
        tone="teal"
        label={t("memorySettings.semantic.label")}
        note={<Progress status={status} />}
      >
        <Switch
          label={t("memorySettings.semantic.label")}
          checked={status.enabled}
          disabled={disabled || state.busy}
          onCheckedChange={(value) =>
            state.configure(
              value ? { action: "enable", source: status.source } : { action: "disable" },
            )
          }
        />
      </SettingsRow>
      {status.ollama && (
        <SettingsRow label={t("memorySettings.semantic.source")}>
          <AppSelect
            label={t("memorySettings.semantic.source")}
            hideLabel
            value={status.source}
            disabled={disabled || state.busy}
            options={[
              { value: "builtin", label: t("memorySettings.semantic.builtin") },
              { value: "ollama", label: status.ollama },
            ]}
            change={(value) =>
              state.configure({
                action: "enable",
                source: value === "ollama" ? "ollama" : "builtin",
              })
            }
          />
        </SettingsRow>
      )}
      {(status.problem || state.failed) && (
        <SettingsLine tone="danger" role="alert" action={<Recovery state={state} />}>
          {state.failed && t("memorySettings.semantic.failed")}
        </SettingsLine>
      )}
    </>
  );
}
