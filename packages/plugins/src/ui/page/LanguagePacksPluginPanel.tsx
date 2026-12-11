import { inspectLanguagePack, languagePackTemplate, type TranslationKey } from "@pibot/i18n";
import {
  LANGUAGE_PACK_MAX_BYTES,
  type LanguagePack,
  LanguagePackSchema,
} from "@pibot/protocol-base";
import { useRpc, useSettings } from "@pibot/renderer-kit";
import { Button, Chip, Icon } from "@pibot/ui";
import { useEffect, useRef, useState } from "react";
import { ConnectorPanel } from "./ConnectorPanel.tsx";
import styles from "./LanguagePacksPluginPanel.module.css";

interface PendingImport {
  json: string;
  pack: LanguagePack;
  inspection: ReturnType<typeof inspectLanguagePack>;
}

function parsePack(json: string): LanguagePack | TranslationKey {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return "languagePacks.error.invalidJson";
  }
  const parsed = LanguagePackSchema.safeParse(raw);
  return parsed.success ? parsed.data : "languagePacks.error.format";
}

export function LanguagePacksPluginPanel({ close }: { close(): void }) {
  const { peer } = useRpc();
  const { t, settings, update, languagePacks } = useSettings();
  const fileInput = useRef<HTMLInputElement>(null);
  const downloadUrl = useRef<string | undefined>(undefined);
  const [busy, setBusy] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [error, setError] = useState<TranslationKey>();
  const [pending, setPending] = useState<PendingImport>();

  useEffect(
    () => () => {
      if (downloadUrl.current) URL.revokeObjectURL(downloadUrl.current);
    },
    [],
  );

  const run = async (name: string, failure: TranslationKey, work: () => Promise<unknown>) => {
    setBusy(name);
    setError(undefined);
    setNotice(undefined);
    try {
      await work();
    } catch {
      setError(failure);
    } finally {
      setBusy(undefined);
    }
  };

  const exportTemplate = () =>
    run("export", "languagePacks.error.export", async () => {
      const { json, filename } = languagePackTemplate();
      if (downloadUrl.current) URL.revokeObjectURL(downloadUrl.current);
      downloadUrl.current = URL.createObjectURL(new Blob([json], { type: "application/json" }));
      const anchor = document.createElement("a");
      anchor.href = downloadUrl.current;
      anchor.download = filename;
      anchor.click();
      setNotice(t("languagePacks.exported", { filename }));
    });

  const pick = (file: File) =>
    run("pick", "languagePacks.error.invalidJson", async () => {
      setPending(undefined);
      if (file.size > LANGUAGE_PACK_MAX_BYTES) {
        setError("languagePacks.error.too_large");
        return;
      }
      const json = await file.text();
      const pack = parsePack(json);
      if (typeof pack === "string") setError(pack);
      else setPending({ json, pack, inspection: inspectLanguagePack(pack) });
    });

  const confirmImport = ({ json, inspection }: PendingImport) =>
    run("import", "languagePacks.error.import", async () => {
      if (!peer) return;
      const { coverage } = inspection;
      const entry = await peer.call("languagePacks.import", { json, coverage });
      setPending(undefined);
      setNotice(t("languagePacks.importSuccess", { name: entry.name }));
    });

  const entries = languagePacks?.entries ?? [];
  return (
    <ConnectorPanel title={t("languagePacks.title")} close={close} busy={!!busy}>
      <div className={styles.panel}>
        <p className={styles.heroNote}>{t("languagePacks.note")}</p>
        <div className={styles.actions}>
          <Button variant="secondary" disabled={!!busy} onClick={() => void exportTemplate()}>
            <Icon name="download" size={14} />
            {t("languagePacks.exportTemplate")}
          </Button>
          <Button
            variant="primary"
            disabled={!peer || !!busy}
            onClick={() => fileInput.current?.click()}
          >
            <Icon name="file" size={14} />
            {t("languagePacks.importFile")}
          </Button>
          <input
            ref={fileInput}
            className={styles.hiddenInput}
            type="file"
            accept=".json,application/json"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void pick(file);
            }}
          />
        </div>

        {notice && (
          <p role="status" className={styles.notice}>
            {notice}
          </p>
        )}
        {error && (
          <p role="alert" className={styles.error}>
            {t(error)}
          </p>
        )}

        {pending && (
          <div className={styles.confirmCard}>
            <h3 className={styles.confirmTitle}>
              {t("languagePacks.confirmTitle", { name: pending.pack.name })}
            </h3>
            <p className={styles.confirmText}>
              {t("languagePacks.confirmSummary", { coverage: pending.inspection.coverage })}
            </p>
            {pending.inspection.locked > 0 && (
              <p className={styles.confirmWarning}>
                <Icon name="warning" size={14} />
                <span>
                  {t("languagePacks.confirmBlocked", { count: pending.inspection.locked })}
                </span>
              </p>
            )}
            {pending.inspection.invalid > 0 && (
              <p className={styles.confirmWarning}>
                <Icon name="warning" size={14} />
                <span>
                  {t("languagePacks.confirmInvalid", { count: pending.inspection.invalid })}
                </span>
              </p>
            )}
            <div className={styles.confirmActions}>
              <Button variant="ghost" disabled={!!busy} onClick={() => setPending(undefined)}>
                {t("common.cancel")}
              </Button>
              <Button
                variant="primary"
                disabled={!peer || !!busy}
                onClick={() => void confirmImport(pending)}
              >
                {t(busy === "import" ? "languagePacks.importing" : "languagePacks.confirmAction")}
              </Button>
            </div>
          </div>
        )}

        <section className={styles.section}>
          <h3 className={styles.sectionTitle}>{t("languagePacks.installedHeading")}</h3>
          {entries.length === 0 && <p className={styles.empty}>{t("languagePacks.noImported")}</p>}
          <div className={styles.list}>
            {entries.map((entry) => {
              const active = settings?.language === entry.locale;
              const removing = `remove:${entry.locale}`;
              return (
                <div key={entry.locale} className={styles.item}>
                  <div className={styles.itemInfo}>
                    <div className={styles.itemTitle}>
                      <span>{entry.name}</span>
                      {entry.englishName !== entry.name && (
                        <span className={styles.itemSub}>({entry.englishName})</span>
                      )}
                      {active && <Chip tone="ok">{t("languagePacks.active")}</Chip>}
                    </div>
                    {entry.coverage !== null && (
                      <div className={styles.itemSub}>
                        {t("languagePacks.coverage", { percent: entry.coverage })}
                      </div>
                    )}
                  </div>
                  <div className={styles.itemActions}>
                    {!active && (
                      <Button
                        variant="primary"
                        disabled={!peer || !!busy}
                        onClick={() =>
                          void run("use", "languagePacks.error.use", () =>
                            update({ language: entry.locale }),
                          )
                        }
                      >
                        {t("languagePacks.use")}
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      disabled={!peer || !!busy}
                      onClick={() =>
                        void run(removing, "languagePacks.error.remove", async () =>
                          peer?.call("languagePacks.remove", { locale: entry.locale }),
                        )
                      }
                    >
                      <Icon name="trash" size={14} />
                      {t(busy === removing ? "languagePacks.removing" : "languagePacks.remove")}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </ConnectorPanel>
  );
}
