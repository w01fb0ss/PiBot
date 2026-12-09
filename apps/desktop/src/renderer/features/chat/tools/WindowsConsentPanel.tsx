// Explain this computer's Windows direct-run consent on the card that asks for it.
import { approvalStyles as styles, useSettings } from "@pibot/renderer-kit";
import { Button } from "@pibot/ui";

/**
 * "Agree and run directly" opens this first: the consent is device-wide and outlives the card, so
 * the person reads what it covers and what still asks before the card records it.
 */
export function WindowsConsentPanel({
  disabled,
  busy,
  agree,
  cancel,
}: {
  disabled: boolean;
  busy: boolean;
  agree(): void;
  cancel(): void;
}) {
  const { t } = useSettings();
  return (
    <section className={styles.context} aria-label={t("approval.windowsConsentTitle")}>
      <p>
        <strong>{t("approval.windowsConsentTitle")}</strong>
      </p>
      <p>{t("approval.windowsConsentBody")}</p>
      <p>{t("approval.windowsConsentStillAsks")}</p>
      <p>{t("approval.windowsConsentScope")}</p>
      <div className={styles.actions}>
        <Button variant="secondary" disabled={busy} onClick={cancel}>
          {t("common.cancel")}
        </Button>
        <Button loading={busy} disabled={disabled} onClick={agree}>
          {t("approval.windowsConsentAgree")}
        </Button>
      </div>
    </section>
  );
}
