import type {
  ChannelAccount,
  ChannelCredentials,
  ChannelFailure,
  ChannelPlatform,
} from "@pibot/channels-contract";
import { NavigationContext, Overlay, SettingsLine, useSettings } from "@pibot/renderer-kit";
import { Button, Switch, TextField } from "@pibot/ui";
import { useContext, useState } from "react";
import styles from "./channels.module.css";
import { platformVisual } from "./platforms.ts";
import { parseChannelFailure } from "./use-channels.ts";

interface ConnectWizardProps {
  platform: ChannelPlatform;
  busy: boolean;
  onConnect(credentials: ChannelCredentials): Promise<ChannelAccount>;
  onClose(): void;
}

export function ConnectWizard({ platform, busy, onConnect, onClose }: ConnectWizardProps) {
  const { t, language } = useSettings();
  const navigation = useContext(NavigationContext);
  const visual = platformVisual(platform);
  const platformName = t(`channels.platform.${platform}`);
  const companyName = t(`channels.company.${platform}`);

  const credentialsStep = platform === "feishu" ? 5 : 4;
  const successStep = credentialsStep + 1;
  const [step, setStep] = useState(1);
  const [failure, setFailure] = useState<ChannelFailure>();
  const [submitting, setSubmitting] = useState(false);

  // Credential fields (never persisted to React state outside this modal's lifetime).
  const [token, setToken] = useState("");
  const [appId, setAppId] = useState("");
  const [appSecret, setAppSecret] = useState("");
  const [lark, setLark] = useState(false);
  const [secondToken, setSecondToken] = useState("");

  const buildCredentials = (): ChannelCredentials | undefined => {
    switch (platform) {
      case "telegram":
        return token.trim() ? { platform: "telegram", token: token.trim() } : undefined;
      case "feishu":
        return appId.trim() && appSecret.trim()
          ? { platform: "feishu", appId: appId.trim(), appSecret: appSecret.trim(), lark }
          : undefined;
      case "dingtalk":
        return appId.trim() && appSecret.trim()
          ? { platform: "dingtalk", clientId: appId.trim(), clientSecret: appSecret.trim() }
          : undefined;
      case "wecom":
        return appId.trim() && appSecret.trim()
          ? { platform: "wecom", botId: appId.trim(), secret: appSecret.trim() }
          : undefined;
      case "slack":
        return token.trim() && secondToken.trim()
          ? { platform: "slack", botToken: token.trim(), appToken: secondToken.trim() }
          : undefined;
      case "discord":
        return token.trim() ? { platform: "discord", token: token.trim() } : undefined;
    }
  };

  const canSubmit = !!buildCredentials() && !busy && !submitting;

  const submit = async () => {
    const credentials = buildCredentials();
    if (!credentials) return;
    setSubmitting(true);
    setFailure(undefined);
    try {
      await onConnect(credentials);
      setStep(successStep);
    } catch (error) {
      setFailure(parseChannelFailure(error));
    } finally {
      setSubmitting(false);
    }
  };

  const tile = (
    <span className={styles.platformTile} data-tone={visual.tone} aria-hidden="true">
      {language === "zh" ? visual.letterZh : visual.letterEn}
    </span>
  );

  const footer =
    step === 1 ? (
      <div className={styles.footerRow}>
        <Button variant="secondary" onClick={onClose}>
          {t("channels.cancel")}
        </Button>
        <Button variant="primary" onClick={() => setStep(2)}>
          {t("channels.disclosure.accept")}
        </Button>
      </div>
    ) : step === 2 ? (
      <div className={styles.footerRow}>
        <Button variant="secondary" onClick={() => setStep(1)}>
          {t("channels.back")}
        </Button>
        <Button variant="primary" onClick={() => setStep(3)}>
          {t("channels.next")}
        </Button>
      </div>
    ) : step === 3 ? (
      <div className={styles.footerRow}>
        <Button variant="secondary" onClick={() => setStep(2)}>
          {t("channels.back")}
        </Button>
        <Button variant="primary" onClick={() => setStep(4)}>
          {t("channels.next")}
        </Button>
      </div>
    ) : step < credentialsStep ? (
      <div className={styles.footerRow}>
        <Button variant="secondary" onClick={() => setStep(step - 1)}>
          {t("channels.back")}
        </Button>
        <Button variant="primary" onClick={() => setStep(step + 1)}>
          {t("channels.next")}
        </Button>
      </div>
    ) : step === credentialsStep ? (
      <div className={styles.footerRow}>
        <Button variant="secondary" disabled={submitting} onClick={() => setStep(step - 1)}>
          {t("channels.back")}
        </Button>
        <Button variant="primary" disabled={!canSubmit} onClick={() => void submit()}>
          {submitting ? t("channels.connecting") : t("channels.connect")}
        </Button>
      </div>
    ) : (
      <div className={styles.footerRow}>
        <div className={styles.footerActions}>
          <Button variant="primary" onClick={onClose}>
            {t("channels.done")}
          </Button>
        </div>
      </div>
    );

  return (
    <Overlay
      title={t("channels.wizard.title", { platform: platformName })}
      titleIcon={tile}
      tone={visual.tone}
      busy={submitting}
      close={onClose}
      footer={footer}
    >
      <div className={styles.wizardBody}>
        {step <= credentialsStep && (
          <span className={styles.stepBadge}>
            {t("channels.wizard.stepOf", { current: step, total: credentialsStep })}
          </span>
        )}

        {step === 1 && (
          <div className={styles.disclosureBox}>
            <h2 className={styles.stepTitle}>{t("channels.disclosure.title")}</h2>
            <p className={styles.stepText}>
              {t("channels.disclosure.body", { platform: platformName, company: companyName })}
            </p>
          </div>
        )}

        {step === 2 && (
          <>
            <h2 className={styles.stepTitle}>{t(`channels.wizard.${platform}.step1Title`)}</h2>
            <p className={styles.stepText}>{t(`channels.wizard.${platform}.step1Body`)}</p>
          </>
        )}

        {step === 3 && (
          <>
            <h2 className={styles.stepTitle}>{t(`channels.wizard.${platform}.step2Title`)}</h2>
            <p className={styles.stepText}>{t(`channels.wizard.${platform}.step2Body`)}</p>
          </>
        )}

        {step === 4 && platform === "feishu" && (
          <>
            <h2 className={styles.stepTitle}>{t("channels.wizard.feishu.step3Title")}</h2>
            <p className={styles.stepText}>{t("channels.wizard.feishu.step3Body")}</p>
            <ul className={styles.stepText}>
              <li>
                {t("channels.wizard.feishu.menuSwitch")}:{" "}
                <code className={styles.menuKey}>pibot_switch</code>
              </li>
              <li>
                {t("channels.wizard.feishu.menuPi")}:{" "}
                <code className={styles.menuKey}>pibot_pi</code>
              </li>
              <li>
                {t("channels.wizard.feishu.menuHelp")}:{" "}
                <code className={styles.menuKey}>pibot_help</code>
              </li>
            </ul>
          </>
        )}

        {step === credentialsStep && (
          <>
            <h2 className={styles.stepTitle}>{t("channels.wizard.credentialsTitle")}</h2>
            <p className={styles.stepText}>{t("channels.wizard.credentialsNote")}</p>
            <div className={styles.fieldGroup}>
              {platform === "telegram" && (
                <TextField
                  label={t("channels.field.telegramToken")}
                  type="password"
                  placeholder={t("channels.field.telegramTokenPlaceholder")}
                  value={token}
                  autoComplete="off"
                  spellCheck={false}
                  disabled={submitting}
                  onChange={(e) => setToken(e.target.value)}
                />
              )}
              {platform === "feishu" && (
                <>
                  <TextField
                    label={t("channels.field.feishuAppId")}
                    value={appId}
                    autoComplete="off"
                    spellCheck={false}
                    disabled={submitting}
                    onChange={(e) => setAppId(e.target.value)}
                  />
                  <TextField
                    label={t("channels.field.feishuAppSecret")}
                    type="password"
                    value={appSecret}
                    autoComplete="off"
                    spellCheck={false}
                    disabled={submitting}
                    onChange={(e) => setAppSecret(e.target.value)}
                  />
                  <div className={styles.switchLine}>
                    <span>{t("channels.field.feishuLark")}</span>
                    <Switch
                      label={t("channels.field.feishuLark")}
                      checked={lark}
                      disabled={submitting}
                      onCheckedChange={setLark}
                    />
                  </div>
                </>
              )}
              {platform === "dingtalk" && (
                <>
                  <TextField
                    label={t("channels.field.dingtalkClientId")}
                    value={appId}
                    autoComplete="off"
                    spellCheck={false}
                    disabled={submitting}
                    onChange={(e) => setAppId(e.target.value)}
                  />
                  <TextField
                    label={t("channels.field.dingtalkClientSecret")}
                    type="password"
                    value={appSecret}
                    autoComplete="off"
                    spellCheck={false}
                    disabled={submitting}
                    onChange={(e) => setAppSecret(e.target.value)}
                  />
                </>
              )}
              {platform === "wecom" && (
                <>
                  <TextField
                    label={t("channels.field.wecomBotId")}
                    value={appId}
                    autoComplete="off"
                    spellCheck={false}
                    disabled={submitting}
                    onChange={(e) => setAppId(e.target.value)}
                  />
                  <TextField
                    label={t("channels.field.wecomSecret")}
                    type="password"
                    value={appSecret}
                    autoComplete="off"
                    spellCheck={false}
                    disabled={submitting}
                    onChange={(e) => setAppSecret(e.target.value)}
                  />
                </>
              )}
              {platform === "slack" && (
                <>
                  <TextField
                    label={t("channels.field.slackBotToken")}
                    type="password"
                    value={token}
                    autoComplete="off"
                    spellCheck={false}
                    disabled={submitting}
                    onChange={(e) => setToken(e.target.value)}
                  />
                  <TextField
                    label={t("channels.field.slackAppToken")}
                    type="password"
                    value={secondToken}
                    autoComplete="off"
                    spellCheck={false}
                    disabled={submitting}
                    onChange={(e) => setSecondToken(e.target.value)}
                  />
                </>
              )}
              {platform === "discord" && (
                <TextField
                  label={t("channels.field.discordToken")}
                  type="password"
                  value={token}
                  autoComplete="off"
                  spellCheck={false}
                  disabled={submitting}
                  onChange={(e) => setToken(e.target.value)}
                />
              )}
            </div>
            {failure && (
              <SettingsLine
                role="alert"
                tone="danger"
                action={
                  failure === "network_unreachable" && navigation ? (
                    <Button
                      variant="secondary"
                      onClick={() => {
                        onClose();
                        navigation.openSettings("general", "network-proxy");
                      }}
                    >
                      {t("channels.openProxy")}
                    </Button>
                  ) : undefined
                }
              >
                {t(`channels.failure.${failure}`, { platform: platformName })}
              </SettingsLine>
            )}
          </>
        )}

        {step === successStep && (
          <>
            <h2 className={styles.stepTitle}>
              {t("channels.connectedSuccess", { platform: platformName })}
            </h2>
            <p className={styles.stepText}>
              {t("channels.connectedNext", { platform: platformName })}
            </p>
          </>
        )}
      </div>
    </Overlay>
  );
}
