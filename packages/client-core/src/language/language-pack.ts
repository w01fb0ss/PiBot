import type { LanguagePackPart } from "@pibot/protocol";

/** Puts a language pack's parts together; null when it is gone or was replaced meanwhile. */
export async function readLanguagePack(
  read: (part: number) => Promise<LanguagePackPart | null>,
): Promise<Omit<LanguagePackPart, "next"> | null> {
  let whole: Omit<LanguagePackPart, "next"> | undefined;
  for (let part: number | null = 0; part !== null; ) {
    const slice: LanguagePackPart | null = await read(part);
    if (!slice || (whole && whole.importedAt !== slice.importedAt)) return null;
    const { next, ...rest } = slice;
    whole = {
      ...rest,
      strings: { ...whole?.strings, ...rest.strings },
      mobileStrings: { ...whole?.mobileStrings, ...rest.mobileStrings },
    };
    part = next;
  }
  return whole ?? null;
}
