import type { AvailableLanguageOption } from "@pibot/renderer-kit";

export interface LanguageSegmentOption {
  readonly value: string;
  readonly label: string;
}

/**
 * "Follow the system" stays available after a pack is imported; the pack in use (or the first
 * one) joins as a fourth choice under its own name so the control stays compact:
 * - No imported language pack: `[ System | 中文 | English ]`
 * - With imported language pack(s): `[ System | <pack> | 中文 | English ]`
 * Other imported packs are chosen on the Language packs page.
 */
export function languageSegmentControl(input: {
  setting: string | undefined;
  resolvedLanguage: string;
  packs: readonly AvailableLanguageOption[];
  systemLabel: string;
  zhLabel: string;
  enLabel: string;
}): { value: string; options: readonly LanguageSegmentOption[] } {
  const setting = input.setting ?? "system";
  const featured =
    input.packs.find((pack) => pack.locale === setting) ??
    input.packs.find((pack) => pack.locale === input.resolvedLanguage) ??
    input.packs[0];
  return {
    value: setting,
    options: [
      { value: "system", label: input.systemLabel },
      ...(featured ? [{ value: featured.locale, label: featured.name }] : []),
      { value: "zh", label: input.zhLabel },
      { value: "en", label: input.enLabel },
    ],
  };
}
