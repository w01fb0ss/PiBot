import { type BuiltinLanguage, type Settings, toBuiltinLanguage } from "@pibot/protocol-base";

export function resolvePersonaLanguage(
  language: Settings["language"],
  locale: string,
): BuiltinLanguage {
  return toBuiltinLanguage(language, locale);
}
