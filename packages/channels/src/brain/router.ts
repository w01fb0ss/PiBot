import type { ChannelTarget } from "@pibot/channels-contract";

export interface DirectoryEntry {
  target: ChannelTarget;
  name: string;
  /** Lower-cased keys this entry answers to: its name, alias, full pinyin and initials. */
  keys: string[];
  /** Keys eligible for fuzzy edit-distance matching (excludes short initials to avoid noise). */
  fuzzyKeys?: string[];
  /** Only actual names and aliases, not abbreviations used for approximate lookup. */
  addressKeys?: string[];
}
/** Bots and groups the sender may reach, plus Pi; built per message from the cached lists. */
export interface Directory {
  pi: DirectoryEntry;
  entries: DirectoryEntry[];
}

export type Route =
  | {
      kind: "target";
      target: ChannelTarget;
      text: string;
      via: "reply" | "topic" | "name" | "default";
    }
  | { kind: "multi_bot"; bots: DirectoryEntry[]; text: string }
  | {
      kind: "choose";
      name: string;
      options: DirectoryEntry[];
      text: string;
      fuzzy?: boolean;
      switching?: boolean;
    }
  | { kind: "switch"; target: ChannelTarget | null }
  | { kind: "help"; start: boolean }
  | { kind: "unavailable" }
  | { kind: "unknown_command"; name: string }
  | { kind: "not_found"; name: string }
  | { kind: "not_allowed"; name: string };

const normalize = (name: string) => name.trim().toLowerCase().replace(/\s+/g, "");
export const addressKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");
const entries = (directory: Directory) => [directory.pi, ...directory.entries];
const exact = (directory: Directory, name: string) =>
  entries(directory).filter((e) => e.keys.includes(normalize(name)));
/** "小研：…", "小研, …", "@小研 …": the name and what follows. */
const LEADING = /^@?([^\s:：,，@]{1,32})\s*[:：,，]\s*([\s\S]*)$/;
const AT = /(^|\s)@([^\s@:：,，]{1,32})/g;

/** Bounded Levenshtein distance; stops early once distance exceeds `max`. */
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const curr = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const val = Math.min(
        (prev[j] as number) + 1,
        (curr[j - 1] as number) + 1,
        (prev[j - 1] as number) + cost,
      );
      curr.push(val);
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > max) return max + 1;
    prev = curr;
  }
  return prev[b.length] as number;
}

function exactOrPrefix(directory: Directory, name: string): DirectoryEntry[] {
  const key = normalize(name);
  if (!key) return [];
  const all = entries(directory);
  const hits = exact(directory, name);
  if (hits.length) return hits;
  // Unique prefix of a name, so "/xiao" or "@研究" still finds one; several -> the person picks.
  return key.length >= 2 ? all.filter((e) => e.keys.some((k) => k.startsWith(key))) : [];
}

function fuzzyLookup(directory: Directory, name: string): DirectoryEntry[] {
  const key = normalize(name);
  if (key.length < 2) return [];
  const maxDist = key.length >= 6 ? 2 : 1;
  const all = [directory.pi, ...directory.entries];
  const scored: { entry: DirectoryEntry; score: number }[] = [];
  for (const entry of all) {
    const candidates = entry.fuzzyKeys ?? entry.keys;
    let best = Number.POSITIVE_INFINITY;
    for (const k of candidates) {
      if (k.length < 2) continue;
      if (k.includes(key) || key.includes(k)) {
        best = Math.min(best, 0.5 + Math.abs(k.length - key.length) * 0.05);
        continue;
      }
      const d = editDistance(key, k, maxDist);
      if (d <= maxDist) best = Math.min(best, d + 1);
    }
    if (Number.isFinite(best)) scored.push({ entry, score: best });
  }
  scored.sort((a, b) => a.score - b.score);
  return scored.slice(0, 6).map((s) => s.entry);
}

function stripMentions(text: string, tokens: string[]): string {
  let out = text;
  for (const token of tokens) {
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`(^|\\s)@${escaped}(?=\\s|$|[:：,，])`, "g"), "$1");
  }
  return out.replace(/\s{2,}/g, " ").trim();
}

/** Metadata-free text platforms, as well as native slash commands, share this parser. */
export type CommandInput = { name: string; args: string };
const SLASH = /^\/([^\s/@]+)(?:\s+([\s\S]*))?$/;
const nativeSlash = /^\/([^\s/@]+)@[^\s]+(?=\s|$)/;
const reserved = new Set(["switch", "pi", "help", "start"]);

function commandInText(text: string, directory: Directory): CommandInput | undefined {
  const trimmed = text.trim();
  const slash = SLASH.exec(trimmed);
  if (slash) {
    const name = (slash[1] as string).toLowerCase();
    return { name: name === "帮助" ? "help" : name, args: (slash[2] ?? "").trim() };
  }
  if (/^(?:回到\s*Pi|back\s+to\s+Pi)$/i.test(trimmed)) return { name: "pi", args: "" };
  if (/^(?:命令|帮助|commands|help)$/i.test(trimmed)) return { name: "help", args: "" };
  if (/^(?:切换|switch)$/i.test(trimmed)) return { name: "switch", args: "" };
  const switching = /^(?:切换|switch)\s+([^\r\n]+)$/i.exec(trimmed);
  const name = switching?.[1]?.trim();
  // A normal sentence such as "switch the topic" is not an instruction to change Bots.
  if (name && exactOrPrefix(directory, name).length) return { name: "switch", args: name };
  return undefined;
}

/** A registered /pi command with text remains a text envelope for Slack. */
export function prepareMessage(
  input: { text: string; command?: CommandInput },
  directory: Directory,
) {
  let text = input.text;
  let command = input.command;
  if (command) {
    const fromText = SLASH.exec(text.trim());
    const withSuffix = nativeSlash.exec(text);
    if (withSuffix && withSuffix[1]?.toLowerCase() === command.name.toLowerCase())
      text = text.replace(nativeSlash, (_match, name: string) => `/${name}`);
    else if (fromText?.[1]?.toLowerCase() !== command.name.toLowerCase())
      text = `/${command.name}${command.args ? ` ${command.args}` : ""}`;
    const name = command.name.toLowerCase();
    command = { name: name === "帮助" ? "help" : name, args: command.args };
  } else {
    command = commandInText(text, directory);
  }
  if (command?.name === "pi" && command.args) {
    text = command.args;
    command = commandInText(text, directory);
  }
  return { text, command };
}

export const needsCommands = (command?: CommandInput, quoted?: ChannelTarget | null) =>
  !!command && (command.name === "help" || (!reserved.has(command.name) && !quoted));

/** Match the longest complete name followed by whitespace and a nonempty body. */
function leadingAddress(directory: Directory, text: string) {
  if (text.startsWith("@")) return undefined;
  const byName = new Map<string, DirectoryEntry[]>();
  let longest = 0;
  for (const entry of entries(directory)) {
    for (const key of entry.addressKeys ?? [addressKey(entry.name), ...entry.keys]) {
      if (!key) continue;
      const matches = byName.get(key) ?? [];
      if (!matches.includes(entry)) matches.push(entry);
      byName.set(key, matches);
      longest = Math.max(longest, key.length);
    }
  }
  let found: { name: string; options: DirectoryEntry[]; text: string } | undefined;
  for (const match of text.matchAll(/\s+/g)) {
    const name = text.slice(0, match.index);
    const key = addressKey(name);
    if (key.length > longest) break;
    const options = byName.get(key);
    if (!options) continue;
    const body = text.slice(match.index + match[0].length);
    if (body.trim()) found = { name, options, text: body.trim() };
  }
  return found;
}

/**
 * Explicit control commands come first. Quote-replies go back to the writer,
 * then explicit one-message addressing, platform topics, and the remembered/default target.
 */
export function route(input: {
  text: string;
  command?: CommandInput;
  quoted?: ChannelTarget | null;
  topic?: ChannelTarget | null;
  fallback: ChannelTarget | null;
  chatKind?: "dm" | "group";
  directory: Directory;
  /** Only used to reject named targets outside the sender's permissions, never to offer them. */
  knownDirectory?: Directory;
  commands?: { name: string; description: string }[];
}): Route {
  const { directory } = input;
  const known = input.knownDirectory ?? directory;
  const allowed = (options: DirectoryEntry[]) =>
    options.filter((entry) => entries(directory).some((e) => sameTarget(e.target, entry.target)));

  const picked = (
    name: string,
    options: DirectoryEntry[],
    text: string,
    switching = false,
  ): Route => {
    const hits = allowed(options);
    if (hits.length === 1) {
      const target = (hits[0] as DirectoryEntry).target;
      return switching ? { kind: "switch", target } : { kind: "target", target, text, via: "name" };
    }
    if (!hits.length) return { kind: "not_allowed", name };
    return {
      kind: "choose",
      name,
      options: hits.slice(0, 8),
      text,
      ...(switching ? { switching } : {}),
    };
  };
  const named = (name: string, text: string, switching = false): Route => {
    const found = exactOrPrefix(known, name);
    if (found.length) return picked(name, found, text, switching);
    const fuzzy = fuzzyLookup(directory, name);
    if (fuzzy.length > 0)
      return {
        kind: "choose",
        name,
        options: fuzzy.slice(0, 8),
        text,
        fuzzy: true,
        ...(switching ? { switching } : {}),
      };
    return { kind: "not_found", name };
  };
  const { text, command } = prepareMessage(input, known);
  if (command?.name === "switch") {
    if (command.args) return named(command.args, "", true);
    return {
      kind: "choose",
      name: "",
      options: entries(directory).slice(0, 8),
      text: "",
      switching: true,
    };
  }
  if (command?.name === "pi" && !command.args) return { kind: "switch", target: null };
  if (command?.name === "help" || command?.name === "start")
    return { kind: "help", start: command.name === "start" };
  if (input.quoted) return { kind: "target", target: input.quoted, text, via: "reply" };
  const current = input.topic ?? input.fallback ?? directory.pi.target;
  if (command) {
    if (input.commands?.some((item) => item.name.toLowerCase() === command.name))
      return { kind: "target", target: current, text, via: input.topic ? "topic" : "default" };
    const aliases = exact(known, command.name);
    if (aliases.length) return picked(command.name, aliases, "", true);
    return { kind: "unknown_command", name: command.name };
  }
  const direct = leadingAddress(known, text);
  if (direct) return picked(direct.name, direct.options, direct.text);

  const leading = LEADING.exec(text);
  if (leading && exactOrPrefix(known, leading[1] as string).length)
    return named(leading[1] as string, (leading[2] as string).trim());

  const rawMentions = [...text.matchAll(AT)].map((m) => m[2] as string);
  // In IM groups, humans also @mention each other; ignore tokens that have no Bot/group match at all.
  const mentions =
    input.chatKind === "group"
      ? rawMentions.filter(
          (n) => exactOrPrefix(known, n).length > 0 || fuzzyLookup(directory, n).length > 0,
        )
      : rawMentions;

  if (mentions.length >= 2) {
    const resolvedBots: DirectoryEntry[] = [];
    const seenBotIds = new Set<string>();
    const matchedTokens: string[] = [];
    for (const token of mentions) {
      const hits = exactOrPrefix(directory, token);
      if (hits.length > 1) {
        return {
          kind: "choose",
          name: token,
          options: hits.slice(0, 8),
          text: stripMentions(text, [token]),
        };
      }
      if (hits.length === 1) {
        const hit = hits[0] as DirectoryEntry;
        if (hit.target.kind === "bot" && !seenBotIds.has(hit.target.botId)) {
          seenBotIds.add(hit.target.botId);
          resolvedBots.push(hit);
          matchedTokens.push(token);
        }
      }
    }
    if (resolvedBots.length >= 2) {
      return {
        kind: "multi_bot",
        bots: resolvedBots,
        text: stripMentions(text, matchedTokens),
      };
    }
  }

  if (mentions.length === 1) {
    const name = mentions[0] as string;
    return named(name, stripMentions(text, [name]));
  }
  if (input.topic) return { kind: "target", target: input.topic, text, via: "topic" };
  return { kind: "target", target: input.fallback ?? directory.pi.target, text, via: "default" };
}

export const sameTarget = (a: ChannelTarget, b: ChannelTarget) =>
  a.kind === b.kind &&
  (a.kind === "bot" ? a.botId === (b as typeof a).botId : a.groupId === (b as typeof a).groupId);
