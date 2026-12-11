import type { ChatPeer } from "@pibot/client-core";
import { type Language, toBuiltinLanguage } from "@pibot/i18n";
import type { Bot, Group } from "@pibot/protocol";
import { useSettings } from "@pibot/renderer-kit";
import { useEffect, useMemo, useRef, useState } from "react";

type ByLanguage = { zh: string[]; en: string[] };

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((value, index) => value === b[index]);

function botStarters(
  bot: Pick<Bot, "quickPrompts" | "role">,
  catalog: ReadonlyMap<string, ByLanguage>,
  language: Language,
): readonly string[] {
  const saved = bot.quickPrompts ?? [];
  if (!saved.length) return [];
  const rolePrompts = bot.role?.id ? catalog.get(bot.role.id) : undefined;
  if (!rolePrompts) return saved;
  const current = toBuiltinLanguage(language) === "zh" ? rolePrompts.zh : rolePrompts.en;
  return (same(saved, rolePrompts.zh) || same(saved, rolePrompts.en)) && current.length
    ? current
    : saved;
}

function roundRobinMemberStarters(
  bots: readonly Pick<Bot, "quickPrompts" | "role">[],
  catalog: ReadonlyMap<string, ByLanguage>,
  language: Language,
): string[] {
  const lists = bots.map((bot) => botStarters(bot, catalog, language));
  const picked: string[] = [];
  const seen = new Set<string>();
  for (let round = 0; picked.length < 3; round++) {
    let found = false;
    for (const prompts of lists) {
      const candidate = prompts[round]?.trim();
      if (!candidate) continue;
      found = true;
      if (seen.has(candidate)) continue;
      seen.add(candidate);
      picked.push(candidate);
      if (picked.length === 3) break;
    }
    if (!found) break;
  }
  return picked;
}

/**
 * Resolves up to 3 starter suggestions for an empty group topic:
 * 1. Persisted group quickStarts (built-in template or coordinator-generated).
 * 2. Round-robin fallback from members' own quick prompts while nothing is stored yet,
 *    triggering lazy one-time generation for existing user-built groups.
 */
export function useGroupStarters({
  peer,
  group,
  bots,
  active,
}: {
  peer: ChatPeer;
  group?: Group;
  bots: readonly Bot[];
  active: boolean;
}): string[] {
  const { language } = useSettings();
  const saved = group?.quickStarts;
  const hasSaved = !!saved?.length;
  const membersKey = useMemo(
    () =>
      group
        ? `${group.id}:${group.coordinatorBotId}:${group.members
            .map((member) => member.botId)
            .slice()
            .sort()
            .join(",")}`
        : "",
    [group],
  );
  const ensured = useRef<string>("");

  useEffect(() => {
    if (!active || !group || hasSaved || ensured.current === membersKey) return;
    ensured.current = membersKey;
    const abort = new AbortController();
    void peer
      .call(
        "groups.starters.ensure",
        { groupId: group.id },
        { signal: abort.signal, timeoutMs: 10000 },
      )
      .catch(() => {
        // Fallback member starters remain usable if lazy generation cannot start.
      });
    return () => abort.abort();
  }, [active, group, hasSaved, membersKey, peer]);

  const roleIdsKey = useMemo(
    () =>
      hasSaved
        ? ""
        : bots
            .filter((bot) => bot.role?.id && bot.quickPrompts?.length)
            .map((bot) => bot.role?.id ?? "")
            .sort()
            .join(","),
    [hasSaved, bots],
  );
  const [rolePrompts, setRolePrompts] = useState<ReadonlyMap<string, ByLanguage>>(() => new Map());

  useEffect(() => {
    if (!roleIdsKey) return;
    const abort = new AbortController();
    void peer.call("builtin.catalog", undefined, { signal: abort.signal, timeoutMs: 10000 }).then(
      (catalog) => {
        if (abort.signal.aborted) return;
        const map = new Map<string, ByLanguage>();
        for (const role of catalog.roles) {
          if (role.quickPromptsByLanguage) map.set(role.id, role.quickPromptsByLanguage);
        }
        setRolePrompts(map);
      },
      () => {
        // Members' saved quick prompts remain usable when the catalog cannot be read.
      },
    );
    return () => abort.abort();
  }, [peer, roleIdsKey]);

  return useMemo(() => {
    if (saved?.length) return [...new Set(saved)].slice(0, 3);
    return roundRobinMemberStarters(bots, rolePrompts, language);
  }, [saved, bots, rolePrompts, language]);
}
