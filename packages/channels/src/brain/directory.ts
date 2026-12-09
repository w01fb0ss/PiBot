import type { ChannelAlias, ChannelPerson, ChannelTarget } from "@pibot/channels-contract";
import { z } from "zod";
import type { SuggestionItem } from "./adapters/types.ts";
import type { ChannelKernelPort } from "./context.ts";
import { defaultAlias, toPinyin } from "./pinyin.ts";
import { addressKey, type Directory, type DirectoryEntry, sameTarget } from "./router.ts";

const BotRow = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable().optional(),
  isMain: z.boolean(),
  archivedAt: z.string().nullable().optional(),
});
const GroupRow = z.object({
  id: z.string(),
  name: z.string(),
  conversationId: z.string(),
  members: z
    .array(z.object({ botId: z.string() }))
    .optional()
    .default([]),
});
const key = (name: string) => name.trim().toLowerCase().replace(/\s+/g, "");
const targetIdKey = (target: ChannelTarget) =>
  target.kind === "bot" ? `bot:${target.botId}` : `group:${target.groupId}`;
const REFRESH_MS = 60_000;
const MAX_TRACKED_SENDERS = 500;
const MAX_RECENT_PER_SENDER = 50;

export interface CachedGroupInfo {
  id: string;
  name: string;
  conversationId: string;
  memberBotIds: string[];
}

export interface CachedBotInfo {
  id: string;
  name: string;
  isMain: boolean;
}

/**
 * Bots and groups by name, refreshed when they change (`bots.*` / `groups.*` events) or at most
 * once a minute, so routing a message never waits on a full list read. Automatically derives
 * Mandarin pinyin aliases and tracks recent usage per sender for ranked `@` suggestions.
 */
export class ChannelDirectory {
  private bots: z.infer<typeof BotRow>[] = [];
  private groups: z.infer<typeof GroupRow>[] = [];
  private loadedAt = 0;
  private loading?: Promise<void>;
  /** Per-sender most-recent usage timestamps by target key, for ranking `@` suggestions. */
  private readonly recentByPerson = new Map<string, Map<string, number>>();

  constructor(
    private readonly kernel: ChannelKernelPort,
    private readonly aliases: () => ChannelAlias[],
  ) {}

  invalidate() {
    this.loadedAt = 0;
  }

  /** Records that `personId` just contacted `target`, boosting it in future `@` suggestions. */
  recordUsage(personId: string, target: ChannelTarget, now = Date.now()) {
    let map = this.recentByPerson.get(personId);
    if (!map) {
      if (this.recentByPerson.size >= MAX_TRACKED_SENDERS) {
        const oldest = this.recentByPerson.keys().next().value;
        if (oldest !== undefined) this.recentByPerson.delete(oldest);
      }
      map = new Map();
      this.recentByPerson.set(personId, map);
    }
    const tk = targetIdKey(target);
    map.delete(tk);
    map.set(tk, now);
    if (map.size > MAX_RECENT_PER_SENDER) {
      const oldest = map.keys().next().value;
      if (oldest !== undefined) map.delete(oldest);
    }
  }

  private recentAt(personId: string | undefined, target: ChannelTarget): number {
    if (!personId) return 0;
    return this.recentByPerson.get(personId)?.get(targetIdKey(target)) ?? 0;
  }

  private async load(signal: AbortSignal) {
    if (Date.now() - this.loadedAt < REFRESH_MS) return;
    this.loading ??= (async () => {
      try {
        const context = { deviceId: "channels", signal };
        const bots = z
          .array(BotRow)
          .parse(await this.kernel.dispatch("bots.list", { limit: 200 }, context));
        const groups = z
          .array(GroupRow)
          .parse(await this.kernel.dispatch("groups.list", { limit: 200 }, context));
        this.bots = bots.filter((b) => !b.archivedAt);
        this.groups = groups;
        this.loadedAt = Date.now();
      } finally {
        this.loading = undefined;
      }
    })();
    await this.loading;
  }

  private buildEntry(target: ChannelTarget, name: string, aliases: ChannelAlias[]): DirectoryEntry {
    const explicit = aliases.filter((a) => sameTarget(a.target, target)).map((a) => a.alias);
    const py = toPinyin(name);
    const base = key(name);
    const fuzzyKeys = [
      ...new Set([base, ...explicit, ...(py.full && py.full !== base ? [py.full] : [])]),
    ].filter(Boolean);
    const keys = [
      ...new Set([...fuzzyKeys, ...(py.initials.length >= 2 ? [py.initials] : [])]),
    ].filter(Boolean);
    return {
      target,
      name,
      keys,
      fuzzyKeys,
      addressKeys: [...new Set([addressKey(name), ...explicit, defaultAlias(name) ?? ""])].filter(
        Boolean,
      ),
    };
  }

  async forPerson(person: Pick<ChannelPerson, "allowed">, signal: AbortSignal): Promise<Directory> {
    await this.load(signal);
    const aliases = this.aliases();
    const main = this.bots.find((b) => b.isMain);
    if (!main) throw new Error("channels_no_main_bot");
    const allowed = (target: ChannelTarget) =>
      person.allowed === null || person.allowed.some((t) => sameTarget(t, target));
    return {
      pi: this.buildEntry({ kind: "bot", botId: main.id }, main.name, aliases),
      entries: [
        ...this.bots
          .filter((b) => !b.isMain)
          .map((b) => this.buildEntry({ kind: "bot", botId: b.id }, b.name, aliases)),
        ...this.groups.map((g) =>
          this.buildEntry({ kind: "group", groupId: g.id }, g.name, aliases),
        ),
      ].filter((e) => allowed(e.target)),
    };
  }

  /** Unfiltered directory (used internally to distinguish "not allowed" from "not found"). */
  async all(signal: AbortSignal): Promise<Directory> {
    return this.forPerson({ allowed: null }, signal);
  }

  /** Live `@` / inline candidates: ranked by match quality + recent usage, permission-filtered. */
  async suggest(
    person: Pick<ChannelPerson, "allowed"> & { id?: string },
    query: string,
    signal: AbortSignal,
  ): Promise<SuggestionItem[]> {
    const dir = await this.forPerson(person, signal);
    const aliases = this.aliases();
    const needle = key(query);
    const needlePy = needle ? toPinyin(query).full : "";
    const candidates = [...dir.entries, dir.pi];
    const scored: { item: SuggestionItem; tier: number; recent: number; index: number }[] = [];

    for (const [index, entry] of candidates.entries()) {
      let tier = 0;
      if (needle) {
        const needles = needlePy && needlePy !== needle ? [needle, needlePy] : [needle];
        if (entry.keys.some((k) => needles.includes(k))) tier = 0;
        else if (entry.keys.some((k) => needles.some((n) => k.startsWith(n)))) tier = 1;
        else if (entry.keys.some((k) => needles.some((n) => k.includes(n)))) tier = 2;
        else continue;
      }
      const explicitAlias = aliases.find((a) => sameTarget(a.target, entry.target))?.alias;
      const alias = explicitAlias ?? defaultAlias(entry.name);
      const botDesc =
        entry.target.kind === "bot"
          ? (this.bots.find((b) => b.id === (entry.target as { botId: string }).botId)
              ?.description ?? undefined)
          : undefined;
      scored.push({
        tier,
        recent: this.recentAt(person.id, entry.target),
        index,
        item: {
          id: entry.target.kind === "bot" ? entry.target.botId : entry.target.groupId,
          kind: entry.target.kind,
          name: entry.name,
          ...(alias ? { alias } : {}),
          ...(botDesc ? { description: botDesc } : {}),
          insertText: `${entry.name} `,
        },
      });
    }

    scored.sort((a, b) => {
      if (a.tier !== b.tier) return a.tier - b.tier;
      if (a.recent !== b.recent) return b.recent - a.recent;
      return a.index - b.index;
    });

    return scored.slice(0, 50).map((s) => s.item);
  }

  /** Finds an existing Pi Bot group with the exact same unordered member Bot ID set. */
  async findGroupByMembers(
    botIds: string[],
    signal: AbortSignal,
  ): Promise<CachedGroupInfo | undefined> {
    await this.load(signal);
    const wanted = new Set(botIds);
    for (const g of this.groups) {
      const members = g.members.map((m) => m.botId);
      if (members.length !== wanted.size) continue;
      if (members.every((id) => wanted.has(id))) {
        return {
          id: g.id,
          name: g.name,
          conversationId: g.conversationId,
          memberBotIds: members,
        };
      }
    }
    return undefined;
  }

  async groupsList(signal: AbortSignal): Promise<CachedGroupInfo[]> {
    await this.load(signal);
    return this.groups.map((g) => ({
      id: g.id,
      name: g.name,
      conversationId: g.conversationId,
      memberBotIds: g.members.map((m) => m.botId),
    }));
  }

  async botsList(signal: AbortSignal): Promise<CachedBotInfo[]> {
    await this.load(signal);
    return this.bots.map((b) => ({ id: b.id, name: b.name, isMain: b.isMain }));
  }

  async name(target: ChannelTarget, signal: AbortSignal): Promise<string | undefined> {
    await this.load(signal);
    return target.kind === "bot"
      ? this.bots.find((b) => b.id === target.botId)?.name
      : this.groups.find((g) => g.id === target.groupId)?.name;
  }

  /** From the cache, for labels on streamed replies (refreshed by any routed message). */
  botName(botId: string): string | undefined {
    return this.bots.find((b) => b.id === botId)?.name;
  }

  groupName(groupId: string): string | undefined {
    return this.groups.find((g) => g.id === groupId)?.name;
  }

  mainBotId(): string | undefined {
    return this.bots.find((b) => b.isMain)?.id;
  }

  async isPi(botId: string, signal: AbortSignal) {
    await this.load(signal);
    return this.bots.find((b) => b.id === botId)?.isMain === true;
  }
}
