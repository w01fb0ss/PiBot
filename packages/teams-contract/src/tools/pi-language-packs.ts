import {
  type CapabilityToolSpec,
  hasUnsafeControlChars,
  LanguagePackLocaleSchema,
} from "@pibot/protocol-base";
import { z } from "zod";

const label = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .refine((value) => !hasUnsafeControlChars(value), "unsafe_control_chars");

export const piLanguagePackTools = {
  language_pack_import: {
    mainBotOnly: true,
    schema: z.strictObject({
      path: z.string().trim().min(1).max(4096),
      use: z.boolean().optional(),
    }),
    description:
      "Import a local interface language pack JSON file (max 4 MB) after confirmation. Set use: true to switch to it after import.",
    policy: { category: "settings_change", operation: "language_pack" },
    attributes: { readOnly: false },
  },
  language_pack_remove: {
    mainBotOnly: true,
    schema: z.strictObject({
      locale: LanguagePackLocaleSchema,
    }),
    description:
      "Remove an imported interface language pack after confirmation. Falls back to the system language if it is currently in use.",
    policy: { category: "settings_change", operation: "language_pack" },
    attributes: { readOnly: false },
  },
  language_pack_create: {
    mainBotOnly: true,
    schema: z.strictObject({
      locale: LanguagePackLocaleSchema,
      name: label,
      englishName: label,
      direction: z.enum(["ltr", "rtl"]).optional(),
      use: z.boolean().optional(),
    }),
    description:
      "Translate Pi Bot's English interface strings in batches using Pi's model, save pibot-locale-<locale>.json in Pi's folder, and import it only after a second confirmation. Partial progress is saved so stopping and asking again continues. Set use: true to switch after import.",
    policy: { category: "settings_change", operation: "language_pack" },
    attributes: { readOnly: false },
  },
} as const satisfies Record<string, CapabilityToolSpec>;
