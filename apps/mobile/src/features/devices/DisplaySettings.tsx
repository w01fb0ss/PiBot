import { Text, View } from "react-native";
import { useAvailableLanguagePacks, useLanguage, useText } from "../../runtime/context.tsx";
import { type DisplayPrefs, useDisplay } from "../../theme/display.tsx";
import { type } from "../../theme/scale.ts";
import { useColors } from "../../theme/use-theme.ts";
import { ErrorLine, ListCard, SectionTitle, Segmented, Separator } from "../../ui/controls.tsx";

function Choice<K extends keyof DisplayPrefs>({
  title,
  field,
  options,
  value,
}: {
  title: string;
  field: K;
  options: { value: DisplayPrefs[K]; label: string }[];
  value?: DisplayPrefs[K];
}) {
  const colors = useColors(),
    display = useDisplay();
  return (
    <View style={{ paddingVertical: 12, paddingHorizontal: 14, gap: 8 }}>
      <Text style={[type.rowTitle, { color: colors.text }]}>{title}</Text>
      <Segmented
        options={options}
        value={value ?? display.prefs[field]}
        onChange={(next) => display.update({ [field]: next } as Partial<DisplayPrefs>)}
      />
    </View>
  );
}
/** 「通用」: language and appearance, like the computer; saved on this phone only. */
export function DisplaySettings() {
  const t = useText(),
    display = useDisplay(),
    language = useLanguage(),
    packs = useAvailableLanguagePacks();
  const featured =
    packs.find((pack) => pack.locale === display.prefs.language) ??
    packs.find((pack) => pack.locale === language) ??
    packs[0];
  // Like the computer: "follow the system" stays after a pack is imported; the pack in use (or the
  // first one) joins as a fourth choice, and the saved choice is shown as it is.
  const languageOptions: { value: DisplayPrefs["language"]; label: string }[] = [
    { value: "system", label: t("followSystem") },
    ...(featured ? [{ value: featured.locale, label: featured.label }] : []),
    { value: "zh", label: t("langZh") },
    { value: "en", label: t("langEn") },
  ];
  const languageValue = display.prefs.language;
  return (
    <>
      <SectionTitle title={t("generalSection")} />
      <ListCard>
        <Choice
          title={t("languageTitle")}
          field="language"
          options={languageOptions}
          value={languageValue}
        />
        <Separator />
        <Choice
          title={t("appearanceTitle")}
          field="appearance"
          options={[
            { value: "system", label: t("followSystem") },
            { value: "light", label: t("themeLight") },
            { value: "dark", label: t("themeDark") },
          ]}
        />
      </ListCard>
      {display.saveFailed && <ErrorLine text={t("displaySaveFailed")} />}
    </>
  );
}
