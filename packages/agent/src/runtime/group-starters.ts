import { z } from "zod";
import { groupStartersPrompts } from "./prompts/group-starters.ts";

const CJK_OR_FULLWIDTH =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303F\uFF00-\uFFEF]/u;

/** Weight CJK/fullwidth characters as 2 units and Latin/ASCII as 1 (40 CJK == 80 Latin == 80). */
function starterVisualLength(text: string): number {
  let units = 0;
  for (const char of text) units += CJK_OR_FULLWIDTH.test(char) ? 2 : 1;
  return units;
}

const GroupStarterSchema = z
  .string()
  .transform((value) =>
    Array.from(value)
      .filter((char) => char === "\t" || char === "\n" || !/\p{Cc}/u.test(char))
      .join("")
      .replace(/\s+/g, " ")
      .trim(),
  )
  .pipe(
    z
      .string()
      .min(1)
      .refine((value) => starterVisualLength(value) <= 80, "starter_too_long"),
  );

export const GeneratedGroupStartersSchema = z
  .array(GroupStarterSchema)
  .length(3)
  .refine((items) => new Set(items).size === 3, "duplicate_starters");

/** Coordinator starter generation: one bounded completion outside any chat session. */
export function groupStartersInstruction(language: "zh" | "en") {
  return groupStartersPrompts.groupStartersInstruction[language];
}

export function parseGroupStarters(text: string): string[] {
  let value = text.replace(/\r\n?/g, "\n").trim();
  const fenced = /^```[\w-]*\n([\s\S]*?)\n```$/.exec(value);
  if (fenced?.[1]) value = fenced[1].trim();
  return GeneratedGroupStartersSchema.parse(JSON.parse(value));
}
