import {
  en,
  formatText,
  type MobileKey,
  type TextVars,
  zh,
} from "../../mobile/src/i18n/messages.ts";

let currentLang: "zh" | "en" = "zh";

export function setI18nLanguage(lang: string): void {
  currentLang = lang === "en" ? "en" : "zh";
}

export function getI18nLanguage(): "zh" | "en" {
  return currentLang;
}

export function translateKey(key: string, varsJson?: string, lang?: string): string {
  const effectiveLang = lang === "en" || lang === "zh" ? lang : currentLang;
  const catalog = effectiveLang === "en" ? en : zh;
  const raw = Object.hasOwn(catalog, key) ? catalog[key as MobileKey] : key;
  if (!varsJson) return raw;
  try {
    const vars = JSON.parse(varsJson) as TextVars;
    return formatText(raw, vars);
  } catch {
    return raw;
  }
}
