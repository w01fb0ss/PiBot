import { compileLanguagePack, compileMobileStrings } from "@pibot/i18n";
import { File, Paths } from "expo-file-system";
import { z } from "zod";

const StringsSchema = z.record(z.string(), z.string());
const SavedPackSchema = z.object({
  locale: z.string(),
  label: z.string(),
  importedAt: z.string(),
  strings: StringsSchema,
  mobileStrings: StringsSchema,
});
export type SavedPack = z.infer<typeof SavedPackSchema>;

const packFile = () => new File(Paths.document, "language-pack.json");

/** The last language read from the computer, so the app keeps it while the computer is away. */
export function readSavedPack(): SavedPack | undefined {
  try {
    const file = packFile();
    return file.exists ? SavedPackSchema.parse(JSON.parse(file.textSync())) : undefined;
  } catch {
    // A damaged copy only costs the translation until the computer is online again.
    return undefined;
  }
}

/** Throws when the phone has no space; the language then lasts until the app restarts. */
export function writeSavedPack(pack: SavedPack | undefined) {
  const file = packFile();
  if (!pack) {
    if (file.exists) file.delete();
    return;
  }
  if (!file.exists) file.create({ intermediates: true });
  file.writeSync(JSON.stringify(pack));
}

/** Locked text is filtered here too: a newer app may lock more than the one that saved the copy. */
export function compileSavedPack(pack: SavedPack | undefined) {
  return pack
    ? {
        locale: pack.locale,
        shared: compileLanguagePack(pack.locale, pack.strings, "ltr").overrides,
        mobile: compileMobileStrings(pack.mobileStrings),
      }
    : undefined;
}
