import { z } from "zod";
import { normalizeLanguageTag } from "./language.ts";

export const LanguageTagSchema = z
  .string()
  .max(35)
  .refine((value) => normalizeLanguageTag(value) === value, "invalid_language_tag");

export const LanguageSettingSchema = z.union([z.literal("system"), LanguageTagSchema]);
