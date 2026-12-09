import type { DiscoverySourceId } from "@pibot/plugins-contract/full";
import { entryManifest, type McpEntry } from "./mcp.ts";

export type Unavailable = "internal" | "empty" | "invalid";

/**
 * What marks a configuration as the source tool's own internal service, which can only start
 * inside that tool. Structural, not a list of item names:
 * - variables the tool sets for its bundled services at run time (Pi Bot has no value for them,
 *   and asking the person to type one in would be meaningless);
 * - a command inside the tool's application bundle (its own helper binary).
 * A server that merely runs the tool's CLI (`codex mcp-server`) works wherever it is installed and
 * is not matched. Only patterns seen in real configurations are listed; other tools get no guess.
 */
const TOOL_PIECES: Partial<Record<DiscoverySourceId, { variables: RegExp; bundle: RegExp }>> = {
  codex: {
    // The Codex app's runtime (CODEX_APP_RUNTIME_CLI_PATH…) and its browser service tokens.
    variables: /^(?:CODEX_APP_|BROWSER_USE_ACCESS_)/,
    bundle: /[\\/]Codex\.app[\\/]/i,
  },
};

const REFERENCE = /\$\{?(?:env:)?([A-Za-z_][A-Za-z0-9_]*)/g;

function references(values: readonly string[]): string[] {
  return values.flatMap((value) => [...value.matchAll(REFERENCE)].map((match) => match[1] ?? ""));
}

function usesToolPieces(
  source: DiscoverySourceId,
  server: { command?: string; strings: readonly string[]; names: readonly string[] },
): boolean {
  const pieces = TOOL_PIECES[source];
  if (!pieces) return false;
  const names = [...server.names, ...references(server.strings)];
  if (names.some((name) => pieces.variables.test(name))) return true;
  return !!server.command && pieces.bundle.test(server.command);
}

/**
 * Known before anyone ticks it: an MCP entry that only works inside its tool, or one whose
 * configuration the bring-over conversion refuses (the same `entryManifest` the import runs).
 */
export function mcpUnavailable(
  source: DiscoverySourceId,
  entry: McpEntry,
): Unavailable | undefined {
  const strings = [
    entry.command ?? "",
    ...entry.args,
    ...Object.values(entry.env),
    entry.url ?? "",
    ...Object.values(entry.headers),
  ];
  if (
    usesToolPieces(source, {
      ...(entry.command ? { command: entry.command } : {}),
      strings,
      names: [...Object.keys(entry.env), ...entry.passthrough],
    })
  )
    return "internal";
  try {
    entryManifest(entry, { id: "probe", name: entry.name, description: { zh: "", en: "" } });
  } catch {
    // The conversion throws only for configurations it cannot express; bringing it over would
    // fail with the same reason, so it is not offered.
    return "invalid";
  }
  return undefined;
}

/** Plugin MCP servers (`.mcp.json` / manifest `mcpServers`) that only work inside the tool. */
export function pluginServersInternal(
  source: DiscoverySourceId,
  servers: Readonly<Record<string, unknown>>,
): boolean {
  return Object.values(servers).some((raw) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
    const server = raw as Record<string, unknown>;
    const env =
      server.env && typeof server.env === "object" && !Array.isArray(server.env)
        ? (server.env as Record<string, unknown>)
        : {};
    const strings = [
      server.command,
      ...(Array.isArray(server.args) ? server.args : []),
      ...Object.values(env),
      server.url,
    ].filter((value): value is string => typeof value === "string");
    return usesToolPieces(source, {
      ...(typeof server.command === "string" ? { command: server.command } : {}),
      strings,
      names: Object.keys(env),
    });
  });
}
