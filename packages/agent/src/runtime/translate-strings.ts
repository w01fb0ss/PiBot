import { AgentError } from "../core/errors.ts";
import type { TranslateStringsTarget } from "../core/types.ts";
import { translateStringsPrompts } from "./prompts/translate-strings.ts";

export function translateStringsInstruction(target: TranslateStringsTarget): string {
  const clean = (value: string) => value.replace(/[\r\n]+/g, " ").trim();
  return translateStringsPrompts.translateStringsInstruction({
    englishName: clean(target.englishName),
    name: clean(target.name),
    locale: clean(target.locale),
    direction: target.direction ?? "ltr",
  });
}

function stripFence(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i);
  if (fenced?.[1]) return fenced[1].trim();
  const first = trimmed.indexOf("{");
  const last = trimmed.lastIndexOf("}");
  if (first >= 0 && last > first) return trimmed.slice(first, last + 1);
  return trimmed;
}

/** Parses a JSON object response and keeps only string values for keys present in `expected`. */
export function parseTranslatedStrings(
  raw: string,
  expected: Readonly<Record<string, string>>,
): Record<string, string> {
  let decoded: unknown;
  try {
    decoded = JSON.parse(stripFence(raw));
  } catch {
    throw new AgentError("provider_error");
  }
  if (!decoded || typeof decoded !== "object" || Array.isArray(decoded))
    throw new AgentError("provider_error");
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(decoded as Record<string, unknown>)) {
    if (!Object.hasOwn(expected, key) || typeof value !== "string") continue;
    out[key] = value;
  }
  return out;
}
