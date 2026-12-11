export function resolveCredentialLanguage(language: string, locale: string): "zh" | "en" {
  const effective = language === "system" ? locale : language;
  return effective.toLowerCase().startsWith("zh") ? "zh" : "en";
}
