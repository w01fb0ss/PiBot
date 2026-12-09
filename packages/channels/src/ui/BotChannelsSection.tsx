import type { ChannelAccount, ChannelAlias } from "@pibot/channels-contract";
import type { Bot } from "@pibot/protocol";
import { NavigationContext, useRpc, useRpcEvent, useSettings } from "@pibot/renderer-kit";
import { Button, TextField } from "@pibot/ui";
import { useCallback, useContext, useEffect, useState } from "react";
import styles from "./channels.module.css";

const ALIAS_PATTERN = /^[a-z][a-z0-9_]{1,31}$/;

/** Shown in Bot profile: where the Bot can be reached in messaging apps, and its optional alias. */
export function BotChannelsSection({ bot }: { bot: Bot }) {
  const { t, language } = useSettings();
  const { peer } = useRpc();
  const navigation = useContext(NavigationContext);
  const [accounts, setAccounts] = useState<ChannelAccount[]>([]);
  const [savedAlias, setSavedAlias] = useState("");
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<
    "channels.profile.aliasInvalid" | "channels.profile.aliasTaken"
  >();

  const load = useCallback(async () => {
    if (!peer) return;
    try {
      const [acctRes, aliasRes] = await Promise.all([
        peer.call("channels.list", {}),
        peer.call("channels.aliases.list", {}),
      ]);
      setAccounts(acctRes.accounts.filter((a) => a.enabled));
      const found = aliasRes.aliases.find(
        (a: ChannelAlias) => a.target.kind === "bot" && a.target.botId === bot.id,
      );
      const nextAlias = found?.alias ?? "";
      setSavedAlias(nextAlias);
      setDraft(nextAlias);
    } catch {
      // Messaging apps capability may be unavailable in a minimal host; keep section quiet.
    }
  }, [peer, bot.id]);

  useEffect(() => {
    void load();
  }, [load]);

  useRpcEvent("channels.changed", () => {
    void load();
  });

  const saveAlias = async () => {
    if (!peer) return;
    const value = draft.trim().toLowerCase();
    if (!value) {
      setBusy(true);
      setErrorKey(undefined);
      try {
        await peer.call("channels.aliases.remove", { target: { kind: "bot", botId: bot.id } });
        setSavedAlias("");
        setDraft("");
      } finally {
        setBusy(false);
      }
      return;
    }
    if (!ALIAS_PATTERN.test(value)) {
      setErrorKey("channels.profile.aliasInvalid");
      return;
    }
    setBusy(true);
    setErrorKey(undefined);
    try {
      await peer.call("channels.aliases.set", {
        target: { kind: "bot", botId: bot.id },
        alias: value,
      });
      setSavedAlias(value);
      setDraft(value);
    } catch (error) {
      const msg = error instanceof Error ? error.message : "";
      setErrorKey(
        msg.includes("alias_taken")
          ? "channels.profile.aliasTaken"
          : "channels.profile.aliasInvalid",
      );
    } finally {
      setBusy(false);
    }
  };

  const sep = language === "zh" ? "、" : ", ";
  const platformNames = accounts.map((a) => t(`channels.platform.${a.platform}`)).join(sep);
  const dirty = draft.trim().toLowerCase() !== savedAlias;

  return (
    <section className={styles.profileSection} aria-label={t("channels.profile.title")}>
      <div className={styles.profileHead}>
        <strong>{t("channels.profile.title")}</strong>
        {navigation && (
          <Button variant="ghost" onClick={() => navigation.openSettings("remote", "messaging")}>
            {t("channels.profile.openSettings")}
          </Button>
        )}
      </div>
      <p className={styles.profileNote}>
        {accounts.length > 0
          ? t("channels.profile.connected", { platforms: platformNames, name: bot.name })
          : t("channels.profile.empty")}
      </p>
      {!bot.isMain && (
        <>
          <div className={styles.aliasRow}>
            <div className={styles.aliasField}>
              <TextField
                label={t("channels.profile.alias")}
                placeholder={t("channels.profile.aliasPlaceholder")}
                value={draft}
                maxLength={32}
                disabled={busy}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => {
                  setDraft(e.target.value);
                  setErrorKey(undefined);
                }}
              />
            </div>
            {dirty && (
              <Button variant="primary" disabled={busy} onClick={() => void saveAlias()}>
                {t("channels.save")}
              </Button>
            )}
            {savedAlias && !dirty && (
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => {
                  setDraft("");
                  void peer
                    ?.call("channels.aliases.remove", { target: { kind: "bot", botId: bot.id } })
                    .then(() => setSavedAlias(""));
                }}
              >
                {t("channels.profile.aliasClear")}
              </Button>
            )}
          </div>
          <p
            className={errorKey ? `${styles.profileNote} ${styles.errorNote}` : styles.profileNote}
          >
            {t(errorKey ?? "channels.profile.aliasHint")}
          </p>
        </>
      )}
    </section>
  );
}
