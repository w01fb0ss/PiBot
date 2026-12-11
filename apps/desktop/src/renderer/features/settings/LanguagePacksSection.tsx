import { SettingsRow, useNavigation, useSettings } from "@pibot/renderer-kit";
import { Button } from "@pibot/ui";

/**
 * Compact shortcut inside Settings › General that links directly to the built-in
 * Language Packs plugin drawer in Connections › Apps.
 */
export function LanguagePacksSection({ disabled }: { disabled: boolean }) {
  const { t, availableLanguagePacks = [] } = useSettings();
  const navigation = useNavigation();

  const note =
    availableLanguagePacks.length > 0
      ? t("languagePacks.settingsSummaryCount", { count: availableLanguagePacks.length })
      : t("languagePacks.settingsSummaryEmpty");

  return (
    <SettingsRow icon="globe" tone="teal" label={t("languagePacks.title")} note={note}>
      <Button
        variant="secondary"
        disabled={disabled}
        onClick={() => {
          navigation.closeSettings();
          navigation.navigate({ name: "connectors", builtinPlugin: "language-packs" });
        }}
      >
        {t("languagePacks.openPlugin")}
      </Button>
    </SettingsRow>
  );
}
