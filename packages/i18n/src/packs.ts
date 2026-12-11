import { en } from "./en.ts";
import { MOBILE_MESSAGES_EN } from "./mobile-en.ts";
import {
  hasMatchingPlaceholders,
  hasUnsafeControlChars,
  isLockedMobileSecurityKey,
  isLockedSecurityKey,
} from "./security-lock.ts";
import type { TranslationKey } from "./zh.ts";

type Table = Readonly<Record<string, string>>;

/** Text of an imported language that may be shown in place of English. */
export type LanguagePackOverrides = Readonly<Partial<Record<TranslationKey, string>>>;

export interface CompiledLanguagePack {
  readonly locale: string;
  readonly direction: "ltr" | "rtl";
  readonly overrides: LanguagePackOverrides;
}

/** Keeps what can replace its English original; blank lines count as not translated yet. */
function compile(raw: Table, originals: Table, isLocked: (key: string) => boolean) {
  const accepted: Record<string, string> = Object.create(null);
  let locked = 0;
  let invalid = 0;
  for (const [key, value] of Object.entries(raw)) {
    if (isLocked(key)) {
      locked++;
      continue;
    }
    const original = Object.hasOwn(originals, key) ? originals[key] : undefined;
    if (original === undefined || !value.trim()) continue;
    if (hasUnsafeControlChars(value) || !hasMatchingPlaceholders(original, value)) invalid++;
    else accepted[key] = value;
  }
  return { accepted, locked, invalid };
}

export function compileLanguagePack(
  locale: string,
  strings: Table,
  direction: "ltr" | "rtl",
): CompiledLanguagePack {
  const { accepted } = compile(strings, en, isLockedSecurityKey);
  return { locale, direction, overrides: accepted as LanguagePackOverrides };
}

export function compileMobileStrings(strings: Table): Table {
  return compile(strings, MOBILE_MESSAGES_EN, isLockedMobileSecurityKey).accepted;
}

const unlocked = (table: Table, isLocked: (key: string) => boolean) =>
  Object.fromEntries(
    Object.entries(table)
      .filter(([key]) => !isLocked(key))
      .sort(([a], [b]) => a.localeCompare(b)),
  );

/** The file to translate: every line a pack may replace, in English. */
export function languagePackTemplate() {
  const template = {
    format: 1,
    locale: "xx",
    name: "Language name, in that language",
    englishName: "Language name, in English",
    version: 1,
    direction: "ltr",
    strings: unlocked(en, isLockedSecurityKey),
    mobileStrings: unlocked(MOBILE_MESSAGES_EN, isLockedMobileSecurityKey),
  };
  return { filename: "pibot-english.json", json: `${JSON.stringify(template, null, 2)}\n` };
}

/** What importing a pack will change, for the confirmation. */
export function inspectLanguagePack(pack: { strings: Table; mobileStrings?: Table }) {
  const desktop = compile(pack.strings, en, isLockedSecurityKey);
  const mobile = compile(pack.mobileStrings ?? {}, MOBILE_MESSAGES_EN, isLockedMobileSecurityKey);
  const total = Object.keys(en).filter((key) => !isLockedSecurityKey(key)).length;
  // Lines left exactly as exported are not translated yet.
  const translated = Object.entries(desktop.accepted).filter(
    ([key, value]) => value !== en[key as TranslationKey],
  ).length;
  return {
    coverage: Math.min(100, Math.round((translated / total) * 100)),
    locked: desktop.locked + mobile.locked,
    invalid: desktop.invalid + mobile.invalid,
  };
}
