import type { ChannelAccount, ChannelPlatform } from "@pibot/channels-contract";
import {
  KeychainErrorCard,
  layoutStyles,
  NavigationContext,
  Overlay,
  SettingsFold,
  SettingsLine,
  SettingsPage,
  SettingsSection,
  useSettings,
} from "@pibot/renderer-kit";
import { Button, Switch } from "@pibot/ui";
import { useContext, useState } from "react";
import { ConnectWizard } from "./ConnectWizard.tsx";
import styles from "./channels.module.css";
import { NotifySettings } from "./NotifySettings.tsx";
import { channelPersonName } from "./names.ts";
import { PeopleAndGroups } from "./PeopleAndGroups.tsx";
import { PLATFORM_VISUALS } from "./platforms.ts";
import { useChannels } from "./use-channels.ts";

export function ChannelsSettingsPage() {
  const { t, language } = useSettings();
  const navigation = useContext(NavigationContext);
  const channels = useChannels();
  const [wizardPlatform, setWizardPlatform] = useState<ChannelPlatform>();
  const [removingAccount, setRemovingAccount] = useState<ChannelAccount>();

  if (channels.loading) {
    return (
      <SettingsPage>
        <p className={layoutStyles.lead}>{t("channels.lead")}</p>
        <SettingsLine role="status">{t("channels.loading")}</SettingsLine>
      </SettingsPage>
    );
  }

  const byPlatform = new Map(channels.accounts.map((a) => [a.platform, a]));
  const ownerByAccount = new Map(
    channels.people.filter((p) => p.role === "owner").map((p) => [p.accountId, p]),
  );
  const connectedCount = channels.accounts.filter(
    (a) => a.enabled && a.status === "connected",
  ).length;
  const platformsTitle =
    connectedCount > 0
      ? t("channels.section.platformsConnected", { count: connectedCount })
      : t("channels.section.platforms");

  return (
    <SettingsPage>
      <p className={layoutStyles.lead}>{t("channels.lead")}</p>

      {channels.keychainError && (
        <KeychainErrorCard onRetry={() => void channels.reload()} busy={channels.busy} />
      )}
      {!channels.keychainError && channels.error && (
        <SettingsLine
          role="alert"
          tone="danger"
          action={
            <Button
              variant="secondary"
              disabled={channels.busy}
              onClick={() => void channels.reload()}
            >
              {t("channels.retry")}
            </Button>
          }
        >
          {t("channels.loadFailed")}
        </SettingsLine>
      )}

      <SettingsSection title={platformsTitle}>
        {PLATFORM_VISUALS.map((visual) => {
          const account = byPlatform.get(visual.platform);
          const platformName = t(`channels.platform.${visual.platform}`);
          const ownerRecord = account ? ownerByAccount.get(account.id) : undefined;
          const owner = ownerRecord ? channelPersonName(t, ownerRecord, account) : undefined;
          const letter = language === "zh" ? visual.letterZh : visual.letterEn;

          const note = !account ? (
            t(`channels.tagline.${visual.platform}`)
          ) : !account.enabled ? (
            <span className={styles.statusLine} role="status">
              <i className={styles.statusDot} data-state="off" aria-hidden="true" />
              {[t("channels.status.off"), account.label].filter(Boolean).join(" · ")}
            </span>
          ) : account.status === "error" ? (
            <span className={`${styles.statusLine} ${styles.errorNote}`} role="alert">
              <i className={styles.statusDot} data-state="error" aria-hidden="true" />
              {account.failure
                ? t(`channels.failure.${account.failure}`, { platform: platformName })
                : t("channels.status.error")}
            </span>
          ) : account.status === "connecting" ? (
            <span className={styles.statusLine} role="status">
              <i className={styles.statusDot} data-state="connecting" aria-hidden="true" />
              {[t("channels.status.connecting"), account.label].filter(Boolean).join(" · ")}
            </span>
          ) : (
            <span className={styles.statusLine} role="status">
              <i className={styles.statusDot} data-state="connected" aria-hidden="true" />
              {[
                t("channels.status.connected"),
                account.label,
                owner
                  ? t("channels.status.ownerLabel", { owner })
                  : t("channels.status.waitingOwner", { platform: platformName }),
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          );

          return (
            <div key={visual.platform} className={styles.platformRow}>
              <span className={styles.platformTile} data-tone={visual.tone} aria-hidden="true">
                {letter}
              </span>
              <div className={styles.rowText}>
                <strong>{platformName}</strong>
                <small>{note}</small>
              </div>
              <div className={styles.rowControl}>
                {!account ? (
                  <Button
                    variant="secondary"
                    disabled={channels.busy}
                    onClick={() => setWizardPlatform(visual.platform)}
                  >
                    {t("channels.connect")}
                  </Button>
                ) : (
                  <>
                    {account.status === "error" &&
                      account.failure === "network_unreachable" &&
                      navigation && (
                        <Button
                          variant="secondary"
                          disabled={channels.busy}
                          onClick={() => navigation.openSettings("general", "network-proxy")}
                        >
                          {t("channels.openProxy")}
                        </Button>
                      )}
                    {account.status === "error" &&
                      (account.failure === "credentials_invalid" ||
                        account.failure === "permission_missing" ||
                        account.failure === "app_not_published") && (
                        <Button
                          variant="secondary"
                          disabled={channels.busy}
                          onClick={() => setWizardPlatform(visual.platform)}
                        >
                          {t("channels.reconnect")}
                        </Button>
                      )}
                    {!account.enabled && (
                      <Button
                        variant="ghost"
                        disabled={channels.busy}
                        onClick={() => setRemovingAccount(account)}
                      >
                        {t("channels.remove")}
                      </Button>
                    )}
                    <Switch
                      label={platformName}
                      checked={account.enabled}
                      disabled={channels.busy}
                      onCheckedChange={(enabled) => void channels.setEnabled(account.id, enabled)}
                    />
                  </>
                )}
              </div>
            </div>
          );
        })}
      </SettingsSection>

      <PeopleAndGroups
        accounts={channels.accounts}
        pairings={channels.pairings}
        people={channels.people}
        conversations={channels.conversations}
        bots={channels.bots}
        groups={channels.groups}
        busy={channels.busy}
        onResolvePairing={channels.resolvePairing}
        onUpdatePerson={channels.updatePerson}
        onRemovePerson={channels.removePerson}
        onUpdateConversation={channels.updateConversation}
      />

      <NotifySettings
        notify={channels.notify}
        accounts={channels.accounts}
        people={channels.people}
        conversations={channels.conversations}
        busy={channels.busy}
        onSave={channels.saveNotify}
      />

      <SettingsFold title={t("channels.privacy.title")}>
        <SettingsLine>{t("channels.privacy.body")}</SettingsLine>
      </SettingsFold>

      {wizardPlatform && (
        <ConnectWizard
          platform={wizardPlatform}
          busy={channels.busy}
          onConnect={channels.connect}
          onClose={() => setWizardPlatform(undefined)}
        />
      )}

      {removingAccount && (
        <Overlay
          title={t("channels.remove")}
          icon="trash"
          tone="red"
          busy={channels.busy}
          close={() => setRemovingAccount(undefined)}
          footer={
            <div className={styles.footerRow}>
              <div className={styles.footerActions}>
                <Button
                  variant="secondary"
                  disabled={channels.busy}
                  onClick={() => setRemovingAccount(undefined)}
                >
                  {t("channels.cancel")}
                </Button>
                <Button
                  variant="secondary"
                  className={styles.dangerButton}
                  disabled={channels.busy}
                  onClick={() => {
                    const id = removingAccount.id;
                    setRemovingAccount(undefined);
                    void channels.removeAccount(id);
                  }}
                >
                  {t("channels.remove")}
                </Button>
              </div>
            </div>
          }
        >
          <p className={styles.stepText}>
            {t("channels.removeConfirm", {
              platform: t(`channels.platform.${removingAccount.platform}`),
            })}
          </p>
        </Overlay>
      )}
    </SettingsPage>
  );
}
