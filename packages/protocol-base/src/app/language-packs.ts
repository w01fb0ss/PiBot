import { z } from "zod";
import { LanguageTagSchema } from "./language-schema.ts";
import { hasUnsafeControlChars } from "./language-security.ts";

export const LANGUAGE_PACK_MAX_BYTES = 4 * 1024 * 1024;
const MAX_ENTRIES = 20_000;

/** Built-in languages cannot be replaced, and "xx" is the exported template's placeholder. */
export const LanguagePackLocaleSchema = LanguageTagSchema.refine(
  (value) => value !== "zh" && value !== "en" && value !== "xx",
  "reserved_language",
);

const LabelSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .refine((value) => !hasUnsafeControlChars(value), "unsafe_control_chars");
const DirectionSchema = z.enum(["ltr", "rtl"]);
// Text that cannot be shown safely is dropped one by one when the pack is compiled, so a single
// untranslated or broken line does not cost the whole file.
const StringsSchema = z
  .record(z.string().min(1).max(160), z.string().max(4000))
  .refine((value) => Object.keys(value).length <= MAX_ENTRIES, "too_many_entries");

/** A language pack file: text tables only. Unknown fields are ignored. */
export const LanguagePackSchema = z.object({
  format: z.literal(1),
  locale: LanguagePackLocaleSchema,
  name: LabelSchema,
  englishName: LabelSchema,
  version: z.number().int().positive(),
  direction: DirectionSchema.optional(),
  strings: StringsSchema,
  mobileStrings: StringsSchema.optional(),
});
export type LanguagePack = z.infer<typeof LanguagePackSchema>;

export const LanguagePackEntrySchema = z.strictObject({
  locale: LanguagePackLocaleSchema,
  name: LabelSchema,
  englishName: LabelSchema,
  version: z.number().int().positive(),
  /** Share of the translatable desktop text the pack covers. */
  coverage: z.number().int().min(0).max(100).nullable(),
  /** Changes whenever the file is imported again. */
  importedAt: z.iso.datetime(),
});
export type LanguagePackEntry = z.infer<typeof LanguagePackEntrySchema>;

export const LanguagePackStateSchema = z.strictObject({
  entries: z.array(LanguagePackEntrySchema),
});
export type LanguagePackState = z.infer<typeof LanguagePackStateSchema>;

/** One slice of a pack: a whole pack can exceed the phone link's 1 MB message limit. */
export const LanguagePackPartSchema = z.strictObject({
  importedAt: z.iso.datetime(),
  direction: DirectionSchema,
  strings: StringsSchema,
  mobileStrings: StringsSchema,
  next: z.number().int().positive().nullable(),
});
export type LanguagePackPart = z.infer<typeof LanguagePackPartSchema>;

const localeParams = z.strictObject({ locale: LanguagePackLocaleSchema });

export const LanguagePackMethods = {
  "languagePacks.list": {
    params: z.union([z.undefined(), z.strictObject({})]),
    result: LanguagePackStateSchema,
  },
  "languagePacks.import": {
    params: z.strictObject({
      json: z.string().min(2).max(LANGUAGE_PACK_MAX_BYTES),
      coverage: z.number().int().min(0).max(100).optional(),
    }),
    result: LanguagePackEntrySchema,
  },
  /** Falls back to the system language when the removed pack was in use. */
  "languagePacks.remove": { params: localeParams, result: z.strictObject({ ok: z.literal(true) }) },
  /** null when there is no such pack or part. */
  "languagePacks.read": {
    params: localeParams.extend({ part: z.number().int().min(0).max(1000) }),
    result: LanguagePackPartSchema.nullable(),
  },
} as const;

export const LanguagePackEvents = {
  "languagePacks.changed": LanguagePackStateSchema,
} as const;
