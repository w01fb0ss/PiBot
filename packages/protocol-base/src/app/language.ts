/** Built-in interface languages bundled directly in every Pi Bot build. */
export const BUILTIN_LANGUAGES = ["zh", "en"] as const;
export type BuiltinLanguage = (typeof BUILTIN_LANGUAGES)[number];

/** Open BCP-47 language code; built-ins stay highlighted for autocomplete. */
export type Language = BuiltinLanguage | (string & {});
export type LanguageSetting = "system" | Language;

const BCP47_CANONICAL = /^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|[0-9]{3}))?$/;
const FORBIDDEN_LANGUAGE_KEYS = new Set(["system", "__proto__", "constructor", "prototype"]);

/** Normalizes BCP-47 tags into canonical casing, returning null when malformed or unsafe. */
export function normalizeLanguageTag(input: string): string | null {
  const trimmed = input.trim();
  if (trimmed.length < 2 || trimmed.length > 35) return null;
  const lowered = trimmed.toLowerCase();
  if (FORBIDDEN_LANGUAGE_KEYS.has(lowered)) return null;
  if (/[^A-Za-z0-9_-]/.test(trimmed)) return null;

  const rawParts = trimmed.replaceAll("_", "-").split("-");
  if (rawParts.some((part) => part.length === 0)) return null;
  const primary = rawParts[0]?.toLowerCase() ?? "";
  if (!/^[a-z]{2,3}$/.test(primary)) return null;

  const result = [primary];
  let index = 1;
  const maybeScript = rawParts[index];
  if (maybeScript && /^[A-Za-z]{4}$/.test(maybeScript)) {
    result.push(`${maybeScript[0]?.toUpperCase() ?? ""}${maybeScript.slice(1).toLowerCase()}`);
    index++;
  }
  const maybeRegion = rawParts[index];
  if (maybeRegion && (/^[A-Za-z]{2}$/.test(maybeRegion) || /^[0-9]{3}$/.test(maybeRegion))) {
    result.push(maybeRegion.toUpperCase());
    index++;
  }
  if (index !== rawParts.length) return null;

  const canonical = result.join("-");
  return BCP47_CANONICAL.test(canonical) ? canonical : null;
}

/** Ordered fallback chain from specific subtags to general, always terminating at `"en"`. */
export function fallbackLanguageChain(language: string): readonly string[] {
  const normalized = normalizeLanguageTag(language);
  if (!normalized) return ["en"];
  const parts = normalized.split("-");
  const chain: string[] = [];
  for (let len = parts.length; len >= 1; len--) {
    const tag = parts.slice(0, len).join("-");
    if (!chain.includes(tag)) chain.push(tag);
  }
  if (!chain.includes("en")) chain.push("en");
  return chain;
}

/**
 * Resolves `"system"` or an explicit BCP-47 language tag against `systemLocale` and optional
 * installed/bundled language packs. Without `availableLanguages`, `"system"` resolves to `"zh"`
 * or `"en"` identically to v0.2.0 and explicit valid BCP-47 tags pass through normalized.
 */
export function resolveLanguage(
  setting: LanguageSetting,
  systemLocale: string,
  availableLanguages?: readonly string[],
): Language {
  const available = new Set<string>(BUILTIN_LANGUAGES);
  if (availableLanguages) {
    for (const tag of availableLanguages) {
      const normalized = normalizeLanguageTag(tag);
      if (normalized) available.add(normalized);
    }
  }
  if (setting === "system") {
    for (const candidate of fallbackLanguageChain(systemLocale)) {
      if (available.has(candidate)) return candidate;
    }
    return "en";
  }
  const normalized = normalizeLanguageTag(setting);
  if (!normalized) return "en";
  if (!availableLanguages) return normalized;
  for (const candidate of fallbackLanguageChain(normalized)) {
    if (available.has(candidate)) return candidate;
  }
  return "en";
}

/** Maps any language setting or BCP-47 tag to built-in `"zh" | "en"` (fallback `"en"`). */
export function toBuiltinLanguage(language: LanguageSetting, systemLocale = "en"): BuiltinLanguage {
  const effective =
    language === "system" ? normalizeLanguageTag(systemLocale) : normalizeLanguageTag(language);
  return effective?.split("-")[0] === "zh" ? "zh" : "en";
}

/** Converts a Pi Bot language tag into a safe BCP-47 locale for `Intl` APIs and `<html lang>`. */
export function toIntlLocale(language: string): string {
  const normalized = normalizeLanguageTag(language);
  if (!normalized) return "en";
  return normalized === "zh" ? "zh-CN" : normalized;
}

/** Picks the best matching value from a localized `{ zh, en, ... }` object, falling back to `en`. */
export function pickLocalized<T>(
  table: Readonly<{ zh: T; en: T } & Partial<Record<string, T>>>,
  language: Language,
): T {
  for (const candidate of fallbackLanguageChain(language)) {
    if (Object.hasOwn(table, candidate)) {
      const value = table[candidate];
      if (value !== undefined) return value;
    }
  }
  return table.en;
}
