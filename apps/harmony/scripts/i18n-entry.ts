import { harmonyExtraEn, harmonyExtraZh } from "./i18n/harmony-extra.ts";
import { en, formatText, type TextVars, zh } from "./i18n/messages.ts";

const mergedEn: Record<string, string> = { ...en, ...harmonyExtraEn };
const mergedZh: Record<string, string> = { ...zh, ...harmonyExtraZh };

let currentLang: "zh" | "en" = "zh";

export function setI18nLanguage(lang: string): void {
  currentLang = lang === "en" ? "en" : "zh";
}

export function getI18nLanguage(): "zh" | "en" {
  return currentLang;
}

export function translateKey(key: string, varsJson?: string, lang?: string): string {
  const effectiveLang = lang === "en" || lang === "zh" ? lang : currentLang;
  const catalog = effectiveLang === "en" ? mergedEn : mergedZh;
  const raw = Object.hasOwn(catalog, key) ? catalog[key] : key;
  if (!varsJson) return raw;
  try {
    const vars = JSON.parse(varsJson) as TextVars;
    return formatText(raw, vars);
  } catch {
    return raw;
  }
}
