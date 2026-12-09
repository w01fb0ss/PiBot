import type { MethodResults } from "@pibot/protocol";
import { layoutStyles, SettingsLine, SettingsRow, useRpc, useT } from "@pibot/renderer-kit";
import { Button } from "@pibot/ui";
import { useEffect, useRef, useState } from "react";

type Status = MethodResults["memory.localModel.status"];
type Action = "configure" | "open" | "help" | "download" | "cancel";

export function MemoryLocalModelGuide() {
  const { peer } = useRpc();
  const t = useT();
  const [status, setStatus] = useState<Status>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [revision, setRevision] = useState(0);
  const active = useRef<AbortController>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Restart polling immediately after a person takes an action.
  useEffect(() => {
    if (!peer) return;
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const value = await peer.call("memory.localModel.status", {}, { signal });
        if (signal.aborted) return;
        setStatus(value);
        if (["downloading", "stopped", "missing"].includes(value.state))
          timer = setTimeout(refresh, value.state === "downloading" ? 800 : 2500);
      } catch {
        if (!signal.aborted) setFailed(true);
      }
    };
    void refresh();
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [peer, revision]);

  const action = async (kind: Action) => {
    if (!peer || busy) return;
    const signal = active.current?.signal;
    setBusy(true);
    setFailed(false);
    try {
      switch (kind) {
        case "download":
          if (status?.model !== "qwen2.5:1.5b" && status?.model !== "qwen3:4b") return;
          await peer.call(
            "memory.localModel.download",
            { model: status.model, confirmed: true },
            { signal },
          );
          break;
        case "help":
          await peer.call("memory.localModel.help", {}, { signal });
          break;
        case "configure":
          await peer.call("memory.localModel.configure", {}, { signal });
          break;
        case "open":
          await peer.call("memory.localModel.open", {}, { signal });
          break;
        case "cancel":
          await peer.call("memory.localModel.cancel", {}, { signal });
          break;
      }
      setConfirm(false);
      setRevision((value) => value + 1);
    } catch {
      if (!signal?.aborted) setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  if (!status && !failed)
    return <SettingsLine role="status">{t("memoryLocal.checking")}</SettingsLine>;
  const state = status?.state;
  const size = status
    ? status.bytes >= 1e9
      ? `${status.bytes / 1e9} GB`
      : `${status.bytes / 1e6} MB`
    : "";
  let control: Action | undefined;
  if (state === "configure") control = "configure";
  if (state === "stopped") control = "open";
  if (state === "missing") control = "help";
  if (state === "no_model" || state === "failed") control = "download";
  if (state === "downloading") control = "cancel";
  return (
    <div className={layoutStyles.card} aria-busy={busy || undefined}>
      {state && (
        <SettingsRow
          icon="shield"
          tone="blue"
          label={t(`memoryLocal.${state}`)}
          note={t(`memoryLocal.${state}Note`, {
            model: status?.model ?? "",
            size,
            progress: status?.progress ?? 0,
          })}
        >
          {control && !confirm && (
            <Button
              variant="pill"
              disabled={busy}
              onClick={() => (control === "download" ? setConfirm(true) : void action(control))}
            >
              {t(`memoryLocal.action.${control}`)}
            </Button>
          )}
        </SettingsRow>
      )}
      {state === "downloading" && (
        <SettingsLine role="status">
          <progress
            max={100}
            value={status?.progress ?? 0}
            aria-label={t("memoryLocal.downloading")}
          />
        </SettingsLine>
      )}
      {status?.compact && (state === "no_model" || state === "failed" || state === "missing") && (
        <SettingsLine tone="warn">{t("memoryLocal.compact")}</SettingsLine>
      )}
      {confirm && (
        <SettingsLine>
          <div className={layoutStyles.card}>
            <span>{t("memoryLocal.consent", { size })}</span>
            <Button variant="pill" disabled={busy} onClick={() => setConfirm(false)}>
              {t("common.cancel")}
            </Button>
            <Button variant="pill" disabled={busy} onClick={() => void action("download")}>
              {t("memoryLocal.action.download")}
            </Button>
          </div>
        </SettingsLine>
      )}
      {failed && (
        <SettingsLine role="alert" tone="danger">
          {t("memoryLocal.error")}{" "}
          <Button
            variant="pill"
            onClick={() => {
              setFailed(false);
              setRevision((value) => value + 1);
            }}
          >
            {t("common.retry")}
          </Button>
        </SettingsLine>
      )}
    </div>
  );
}
