export { localizedPlanStepTitle } from "@pibot/teams-contract/i18n";

import { imageErrorKey } from "@pibot/images-contract/i18n";
import { en } from "./en.ts";
import {
  fallbackLanguageChain,
  type Language,
  toBuiltinLanguage,
  toIntlLocale,
} from "./language.ts";
import type { LanguagePackOverrides } from "./packs.ts";
import { isLockedSecurityKey } from "./security-lock.ts";
import { type TranslationKey, zh } from "./zh.ts";

export type { ManagedResourceKey } from "@pibot/workspaces-contract/i18n";
export { en } from "./en.ts";
export { isolationReasonText } from "./isolation.ts";
export {
  BUILTIN_LANGUAGES,
  type BuiltinLanguage,
  fallbackLanguageChain,
  type Language,
  type LanguageSetting,
  normalizeLanguageTag,
  pickLocalized,
  resolveLanguage,
  toBuiltinLanguage,
  toIntlLocale,
} from "./language.ts";
export {
  type CompiledLanguagePack,
  compileLanguagePack,
  compileMobileStrings,
  inspectLanguagePack,
  type LanguagePackOverrides,
  languagePackTemplate,
} from "./packs.ts";
export {
  hasMatchingPlaceholders,
  hasUnsafeControlChars,
  isLockedMobileSecurityKey,
  isLockedSecurityKey,
} from "./security-lock.ts";
export { type TranslationKey, type TranslationTable, zh } from "./zh.ts";

export type TranslationVars = Readonly<Record<string, string | number>>;

const BUILTIN_TABLES = { zh, en } as const;

// Hermes on Android has no Intl.PluralRules (the phone crashed on every receipt line); zh has
// no plural forms and en only distinguishes exactly 1. Unknown BCP-47 tags also fall back safely.
function pluralCategory(language: Language, count: number): string {
  if (typeof Intl !== "undefined" && typeof Intl.PluralRules === "function") {
    try {
      return new Intl.PluralRules(toIntlLocale(language)).select(count);
    } catch {
      // Unrecognized tag in the host Intl build falls back to English plural rules.
    }
  }
  return toBuiltinLanguage(language) === "en" && count === 1 ? "one" : "other";
}

function lookupBuiltin(key: TranslationKey, language: Language, count: number | undefined): string {
  for (const candidate of fallbackLanguageChain(language)) {
    if (candidate !== "zh" && candidate !== "en") continue;
    const table = BUILTIN_TABLES[candidate];
    if (typeof count === "number" && Object.hasOwn(table, `${key}.one`)) {
      const pluralKey = `${key}.${pluralCategory(candidate, count)}`;
      if (Object.hasOwn(table, pluralKey)) return table[pluralKey as TranslationKey];
    }
    if (Object.hasOwn(table, key)) return table[key];
  }
  // Keys built at run time (a value label such as `language.<pack locale>`) can be missing; show
  // the key rather than throw, which failed the whole tool call that only wanted a label.
  return en[key] ?? key;
}

function lookupPack(
  key: TranslationKey,
  language: Language,
  count: number | undefined,
  packOverrides: LanguagePackOverrides,
): string | undefined {
  if (typeof count === "number") {
    const pluralKey = `${key}.${pluralCategory(language, count)}` as TranslationKey;
    if (!isLockedSecurityKey(pluralKey) && Object.hasOwn(packOverrides, pluralKey)) {
      const value = packOverrides[pluralKey];
      if (typeof value === "string" && value.length > 0) return value;
    }
  }
  if (Object.hasOwn(packOverrides, key)) {
    const value = packOverrides[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return undefined;
}

// Renderer and tray menus can use different translators without shared mutable state.
export function t(
  key: TranslationKey,
  vars?: TranslationVars,
  language: Language = "en",
  packOverrides?: LanguagePackOverrides,
): string {
  const count = typeof vars?.count === "number" ? vars.count : undefined;
  const template =
    (packOverrides && !isLockedSecurityKey(key)
      ? lookupPack(key, language, count, packOverrides)
      : undefined) ?? lookupBuiltin(key, language, count);
  const applyHanSpacing = toBuiltinLanguage(language) === "zh";
  return template.replace(
    /\{(\w+)\}/g,
    (placeholder: string, name: string, offset: number, whole: string) => {
      if (!vars || !Object.hasOwn(vars, name)) return placeholder;
      const value = String(vars[name]);
      return applyHanSpacing
        ? spaced(value, whole[offset - 1], whole[offset + placeholder.length])
        : value;
    },
  );
}

const HAN = /\p{Script=Han}/u;
const LATIN = /[A-Za-z0-9]/;
/**
 * Chinese text puts a space between Han characters and Latin letters or digits ("请 OpenCode 审查").
 * Names and numbers arrive through placeholders, so the template cannot hold the space itself:
 * "请{name}审查" must read "请小审审查" and "请 OpenCode 审查" alike.
 */
function spaced(value: string, before: string | undefined, after: string | undefined) {
  const lead = before && HAN.test(before) && LATIN.test(value.charAt(0)) ? " " : "";
  const tail = after && HAN.test(after) && LATIN.test(value.charAt(value.length - 1)) ? " " : "";
  return `${lead}${value}${tail}`;
}

export function createTranslator(language: Language, packOverrides?: LanguagePackOverrides) {
  return (key: TranslationKey, vars?: TranslationVars) => t(key, vars, language, packOverrides);
}

export function directRunPermissionStatusKey(
  source: "auto" | "user",
  strictIsolation?: boolean,
): TranslationKey {
  if (source === "auto") return "permissions.sandboxAutoOutside";
  return strictIsolation
    ? "permissions.sandboxUserOutsidePaused"
    : "permissions.sandboxUserOutside";
}

export function commandNetworkNoteKey(
  platform: string | undefined,
  allowAll: boolean,
): TranslationKey {
  if (platform === "win32")
    return allowAll ? "permissions.networkOnWindows" : "permissions.networkOffWindows";
  if (platform === "darwin" || platform === "linux")
    return allowAll ? "permissions.networkOn" : "permissions.networkOff";
  return allowAll ? "permissions.networkOnUnknown" : "permissions.networkOffUnknown";
}

/** Look up only fixed, translated check codes. Never render an unknown code as text. */
export function policyReasonKey(code: string): TranslationKey | undefined {
  const key = `policy.reason.${code}`;
  return Object.hasOwn(zh, key) ? (key as TranslationKey) : undefined;
}

/** Only fixed catalog keys qualify; external error text never becomes a translation key. */
export function failureReasonKey(code: string): TranslationKey | undefined {
  if (code === "proxy_unavailable") return "errors.proxy_unavailable_no_address";
  if (code === "proxy_auth_failed") return "errors.proxy_auth_failed_no_address";
  if (code === "image_approval_declined") return "media.error.approvalDeclined";
  if (code === "image_replacement_approval_declined")
    return "media.error.replacementApprovalDeclined";
  if (code === "image_request_incomplete") return "media.error.permission_denied";
  for (const prefix of ["errors.", "connectors.failure.", "remote.status.", "policy.reason."]) {
    const key = `${prefix}${code}`;
    if (Object.hasOwn(zh, key)) return key as TranslationKey;
  }
  return undefined;
}

/** Localized error/failure reason; never leaks an unknown internal code into UI copy. */
export function runErrorText(
  code: string | null | undefined,
  translate: (key: TranslationKey, vars?: TranslationVars) => string,
  options?: { ambiguousPermissionDenied?: boolean },
): string | undefined {
  if (!code) return undefined;
  if (options?.ambiguousPermissionDenied && code === "permission_denied")
    return translate("errors.action_not_allowed");
  const key = failureReasonKey(code);
  return translate(key ?? "errors.genericFailure");
}

export function imageRunErrorText(
  code: string,
  translate: (key: TranslationKey, vars?: TranslationVars) => string,
): string {
  return translate(imageErrorKey(code) ?? failureReasonKey(code) ?? "media.multi.failureGeneric");
}
