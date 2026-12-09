import type { ComputerRunContext } from "@pibot/brain/kit";
import { type ComputerApp, RpcError, sameAppId } from "@pibot/computer-use-contract/full";
import type { PolicyResult } from "@pibot/policy";

import type { ComputerContext } from "../../context.ts";

/** What a refused app name comes with, so the model can pick a real app instead of guessing. */
export interface IdentityUnavailable {
  /** Whether the host's installed list could be read at all (false: it is still loading). */
  listed: boolean;
  suggestions: string[];
}

const nameKey = (name: string) => name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

function bigrams(text: string): Map<string, number> {
  const chars = [...text];
  const grams = new Map<string, number>();
  // A one-character name ("画") still has one gram, so it can match.
  if (chars.length === 1) grams.set(text, 1);
  for (let i = 0; i < chars.length - 1; i++) {
    const gram = `${chars[i]}${chars[i + 1]}`;
    grams.set(gram, (grams.get(gram) ?? 0) + 1);
  }
  return grams;
}

function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a.includes(b) || b.includes(a)) return 1;
  const left = bigrams(a);
  const right = bigrams(b);
  let shared = 0;
  let total = 0;
  for (const count of left.values()) total += count;
  for (const [gram, count] of right) {
    total += count;
    shared += Math.min(count, left.get(gram) ?? 0);
  }
  return total ? (2 * shared) / total : 0;
}

/**
 * Up to five installed app names closest to what the model asked for (contained either way first,
 * then shared letter pairs). Only names from the host's own list, never a guess at an identity:
 * the model still has to name one of them, and that name goes through the same strict check.
 */
export function closeAppNames(apps: readonly ComputerApp[], requested: string): string[] {
  const wanted = nameKey(requested);
  const scored = new Map<string, number>();
  for (const app of apps) {
    const name = app.name.trim();
    if (!name || name.length > 100) continue;
    const score = Math.max(similarity(nameKey(name), wanted), similarity(nameKey(app.id), wanted));
    if (score >= 0.34 && score > (scored.get(name) ?? 0)) scored.set(name, score);
  }
  return [...scored]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 5)
    .map(([name]) => name);
}

/**
 * Names the call's apps: the run's granted apps first, then the host's installed apps. For
 * `open_app` a display name resolves to its app ID; an unknown ID keeps itself as the name.
 */
export async function resolveComputerApps(
  raw: string[],
  byName: boolean,
  held: ComputerApp[],
  installed: () => Promise<ComputerApp[]>,
  resolveName?: (name: string) => Promise<string | undefined>,
  canonicalOnly = false,
): Promise<ComputerApp[]> {
  // Models often name the app ("Notes") where an ID is expected. Grants and the host match IDs
  // only, so an unresolved name would make a grant that covers nothing (every step then failed
  // with app_not_granted). A name is resolved to the one app that carries it; open_app (byName)
  // already did this, the other tools now do too. An ambiguous name stays as written.
  const named = (list: ComputerApp[], value: string) => {
    const hits = list.filter((app) => app.name.toLowerCase() === value.toLowerCase());
    return hits.length === 1 ? hits[0] : undefined;
  };
  const known = (value: string) =>
    held.find((app) => sameAppId(app.id, value)) ?? named(held, value);
  if (raw.every((value) => known(value))) return raw.map((value) => known(value) as ComputerApp);
  const apps = await installed();
  return Promise.all(
    raw.map(async (value) => {
      const direct =
        known(value) ??
        apps.find((item) => sameAppId(item.id, value)) ??
        (byName && !canonicalOnly
          ? apps.find((item) => item.name.toLowerCase() === value.toLowerCase())
          : named(apps, value));
      if (direct) return direct;
      const id = await resolveName?.(value);
      if (canonicalOnly) {
        if (!id)
          throw new RpcError(-32602, "computer_app_identity_unavailable", {
            listed: apps.length > 0,
            suggestions: closeAppNames(apps, value),
          } satisfies IdentityUnavailable);
        return apps.find((item) => sameAppId(item.id, id)) ?? { id, name: value };
      }
      return (
        (id ? apps.find((item) => sameAppId(item.id, id)) : undefined) ?? { id: value, name: value }
      );
    }),
  );
}

/** The policy gate for one operating-the-computer call (rule 6: every tool through policy). */
export async function evaluateComputerCall(
  local: ComputerContext,
  context: ComputerRunContext,
  call: { tool: string; apps: string[]; coordinates: boolean; always: ComputerApp[] },
  signal: AbortSignal,
): Promise<PolicyResult> {
  return local.evaluate(context, call, signal);
}

/** Routine preauthorization "operate the computer: app list" (never coordinates). */
export function computerPreauthorized(
  local: ComputerContext,
  context: ComputerRunContext,
  ids: string[],
  coordinates: boolean,
): boolean {
  return local.preauthorized(context, ids, coordinates);
}
