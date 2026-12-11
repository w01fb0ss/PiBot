// ACP `session/request_permission` → Pi Bot's own gate. The agent's request
// is judged as the Pi Bot tool it resembles, so permission levels, remembered grants, YOLO limits,
// danger rules, the approval card and the audit all apply unchanged. Pi Bot only answers; the
// agent performs the action itself, inside its outer sandbox (none on Windows).
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { RequestPermissionParams, SessionUpdate, ToolKind } from "@pibot/acp-schemas";
import type { LocalToolCall } from "@pibot/agent";
import {
  askForUnmappedAction,
  auditText,
  authorizeDelegatedAction,
  type DelegatedDecision,
  type DelegatedReach,
  delegatedCommandReach,
  delegatedWriteOutside,
  type LocalService,
  type ToolRunContext,
} from "@pibot/brain/kit";
import type { ExternalAgentId } from "@pibot/external-agents-contract";
import { externalAgentPermissionDenial } from "@pibot/policy";
import { BRIDGE_TOOLS } from "../bridge/bridge-tools.ts";
import { maskAccount } from "../privacy/account-mask.ts";

type Requested = RequestPermissionParams["toolCall"];
type CallUpdate = Extract<SessionUpdate, { sessionUpdate: "tool_call" | "tool_call_update" }>;
const MAX_ANNOUNCED_CALLS = 500;
const MAX_COMMAND_CHARS = 100_000;
const MAX_PATHS = 8;

const string = (value: unknown) => (typeof value === "string" && value ? value : undefined);
const field = (input: unknown, ...names: string[]) => {
  if (!input || typeof input !== "object") return undefined;
  for (const name of names) {
    const value = string((input as Record<string, unknown>)[name]);
    if (value) return value;
  }
  return undefined;
};

/**
 * The command an agent asked to run: Claude sends a string, Codex an argv (often `sh -lc …`),
 * Antigravity a string in `CommandLine`.
 */
function commandOf(rawInput: unknown): string | undefined {
  const raw = rawInput as Record<string, unknown> | null | undefined;
  if (!raw || typeof raw !== "object") return undefined;
  const command = raw.command ?? raw.cmd ?? raw.CommandLine ?? raw.commandLine;
  if (typeof command === "string" && command.trim()) return command;
  if (Array.isArray(command) && command.every((part) => typeof part === "string")) {
    const argv = command as string[];
    if (argv.length === 3 && /(^|\/)(ba|z)?sh$/.test(argv[0] ?? "") && /^-l?c$/.test(argv[1] ?? ""))
      return argv[2];
    return argv
      .map((part) => (/^[\w./=:@%+-]+$/.test(part) ? part : `'${part.replaceAll("'", "'\\''")}'`))
      .join(" ");
  }
  return undefined;
}

/**
 * What an agent's step or request names, read only from its structured input and locations
 * (never from the title, which is a label and can differ from what runs). Paths stay as the agent
 * wrote them; answerPermission resolves relative ones against the session folder.
 */
interface InputFacts {
  /** The step reported a command, even one too long to judge (then `command` is absent). */
  commandReported: boolean;
  command?: string;
  /** The folder the command runs in (Claude/Codex `cwd`, Antigravity `Cwd`, OpenCode `workdir`). */
  cwd?: string;
  paths: string[];
  url?: string;
  /** A web search's terms (Claude, OpenCode `query`; Cursor `searchTerm`). */
  query?: string;
  /** A local search names what or where to look (`pattern`, `path`, `query`). */
  searchScope: boolean;
  /** OpenCode's ask for a folder outside the project (`parentDir` / `directories`). */
  directories: string[];
  /** OpenCode's web search reports which service answers it. */
  provider?: string;
  /** What Antigravity's own argument names say the step does, for a request reported as "other". */
  namedKind?: "edit" | "read" | "search";
  /** `namedKind` comes only from a file permission URI, which says less than a tool's arguments. */
  namedFromUri?: boolean;
  /**
   * The whole new content of the file a write step creates or replaces (Antigravity
   * `write_to_file` `CodeContent`; Claude Code and OpenCode `content`), so Pi Bot can write it
   * for a sandboxed agent. Absent for partial edits (replacements, diffs, appends).
   */
  newContent?: string;
  /** Antigravity's write_to_file without `Overwrite`: it must not replace an existing file. */
  createOnly?: boolean;
}

/** Larger contents are not carried: Pi Bot then cannot write that file for the agent. */
const MAX_CONTENT_CHARS = 16 * 1024 * 1024;
/** Argument names of partial edits, whose `content` (if any) is not the whole file. */
const PARTIAL_EDIT = [
  "old_string",
  "oldString",
  "new_string",
  "newString",
  "edits",
  "patch",
  "diff",
];

/** The whole new content of a write step, from its structured input only. */
function wholeContent(raw: Record<string, unknown>) {
  const value =
    typeof raw.CodeContent === "string"
      ? // Antigravity appends instead of replacing with `Append`.
        raw.Append === true
        ? undefined
        : raw.CodeContent
      : typeof raw.content === "string" && !PARTIAL_EDIT.some((name) => name in raw)
        ? raw.content
        : undefined;
  return value !== undefined && value.length <= MAX_CONTENT_CHARS ? value : undefined;
}

/**
 * Antigravity sends its tools' own arguments as rawInput (as it sends `CommandLine` / `Cwd` for
 * commands): `TargetFile` for write_to_file / replace_file_content / multi_replace_file_content,
 * `AbsolutePath` for view_file, `DirectoryPath` for list_dir, `SearchPath` for grep_search and
 * `SearchDirectory` for find_by_name; its file permission interaction names the file as
 * `absolutePathUri`. Each also says what the step does when the request reports no kind. A file
 * permission ask does not say whether it reads or writes: without the step's own arguments it is
 * judged as a write, the stricter check.
 */
const NAMED_KINDS = [
  ["TargetFile", "edit"],
  ["AbsolutePath", "read"],
  ["DirectoryPath", "search"],
  ["SearchPath", "search"],
  ["SearchDirectory", "search"],
  ["absolutePathUri", "edit"],
  ["AbsolutePathUri", "edit"],
] as const;

/** A `file://` URI as a path; any other scheme names nothing on this computer. */
function localPath(value: string | undefined) {
  if (!value || !/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return value;
  if (!/^file:\/\//i.test(value)) return undefined;
  try {
    return fileURLToPath(value);
  } catch {
    // A malformed or remote-host file URI names no file here; without a path the card stays.
    return undefined;
  }
}

/** Files an ACP `diff` content block changes (Antigravity attaches one to its edit asks). */
function diffPaths(content: unknown) {
  if (!Array.isArray(content)) return [];
  return content
    .slice(0, MAX_PATHS)
    .map((item) =>
      item && typeof item === "object" && (item as { type?: unknown }).type === "diff"
        ? string((item as { path?: unknown }).path)
        : undefined,
    )
    .filter((path): path is string => !!path && path.length <= 4096);
}

function inputFacts(
  rawInput: unknown,
  locations: Requested["locations"],
  kind?: ToolKind | null,
  content?: unknown,
) {
  const located = (locations ?? []).map((location) => location.path);
  const named = [
    field(rawInput, "file_path", "filePath", "filepath", "path", "Path", "notebook_path"),
    ...NAMED_KINDS.map(([name]) => localPath(field(rawInput, name))),
    // A move writes its destination too (security review: judge both ends).
    ...(kind === "move"
      ? [field(rawInput, "new_path", "newPath", "destination", "target", "to")]
      : []),
    ...diffPaths(content),
  ].filter((path): path is string => !!path);
  const [namedBy, namedKind] = NAMED_KINDS.find(([name]) => field(rawInput, name)) ?? [];
  const raw = rawInput && typeof rawInput === "object" ? (rawInput as Record<string, unknown>) : {};
  const newContent = wholeContent(raw);
  const directories = [
    field(rawInput, "parentDir"),
    ...(Array.isArray(raw.directories) ? raw.directories : []),
  ]
    .filter((item): item is string => typeof item === "string" && !!item)
    .slice(0, MAX_PATHS);
  const command = commandOf(rawInput);
  const facts: InputFacts = {
    commandReported: !!command,
    ...(command && command.length <= MAX_COMMAND_CHARS ? { command } : {}),
    paths: [...new Set([...located, ...named])].slice(0, MAX_PATHS),
    searchScope: !!field(rawInput, "pattern", "path", "query"),
    directories,
  };
  const cwd = field(rawInput, "Cwd", "cwd", "workdir");
  const url = field(rawInput, "url", "uri");
  const query = field(rawInput, "query", "searchTerm");
  const provider = field(rawInput, "provider");
  if (cwd) facts.cwd = cwd;
  if (namedKind) facts.namedKind = namedKind;
  if (namedBy?.endsWith("Uri")) facts.namedFromUri = true;
  if (newContent !== undefined) facts.newContent = newContent;
  if (typeof raw.TargetFile === "string" && raw.Overwrite !== true) facts.createOnly = true;
  if (url) facts.url = url.slice(0, 32_768);
  if (query) facts.query = query.slice(0, 2000);
  if (provider) facts.provider = provider;
  return facts;
}

/**
 * Audit reason of an agent's command Pi Bot ran itself because it writes outside the agent's
 * folders or reaches websites its sandbox blocks; the run, its card and its audit are Pi Bot's
 * own, so it is not counted again here.
 */
export const PIBOT_RAN_FOR_AGENT = "pibot_ran_for_agent";
/** The same, when the person or policy refused Pi Bot's run: its card already counted it. */
export const PIBOT_RUN_REFUSED = "pibot_run_refused";
/** Audit reason of an agent's ask to call a Pi Bot bridge tool, answered without a card. */
export const PIBOT_BRIDGE_GATED = "pibot_bridge_gated";
const CHANGES = new Set<ToolKind>(["execute", "edit", "delete", "move"]);
const PIBOT_TITLE = /^mcp(?:\.|__)pibot(?:\.|__)([a-z_]{1,64})$/;
/**
 * Antigravity names MCP tools `mcp_<server>_<tool>` and titles the ask `Run mcp_pibot_<tool>` or
 * `Run <tool> from MCP server pibot`, also when it reports the kind as a command. Taking such an
 * ask for a bridge call is safe either way: the title is one bare word (no arguments a command
 * could carry), the name must be a bridge tool, and the call itself still passes Pi Bot's gate.
 */
const PIBOT_RUN_TITLE =
  /^(?:Run )?(?:mcp_pibot_([a-z_]{1,64})|([a-z_]{1,64}) from MCP server pibot)$/;

/**
 * Antigravity 1.5 reports every MCP call as a command titled `MCP Tool <tool>`. The title does not
 * name the server (another server may have a tool of the same name), so the server comes from its
 * `call_mcp_tool` arguments. A step that also carries a command or a file is not taken for one.
 */
export function antigravityMcpCall(toolCall: {
  rawInput?: unknown;
  title?: string | null | undefined;
}): { server: string; tool: string } | undefined {
  const raw = toolCall.rawInput as Record<string, unknown> | null | undefined;
  if (!raw || typeof raw !== "object") return undefined;
  const server = string(raw.ServerName);
  const tool = string(raw.ToolName);
  if (!server || !tool || toolCall.title !== `MCP Tool ${tool}`) return undefined;
  const others = Object.keys(raw).filter(
    (key) => !["ServerName", "ToolName", "Arguments"].includes(key),
  );
  return others.length ? undefined : { server, tool };
}

/**
 * OpenCode titles an MCP call `<server>_<tool>` and names the server nowhere else. Its ask about an
 * outside folder has the same kind and a title the model writes, but always carries arguments,
 * while its MCP ask carries none: anything with arguments or a location keeps its card.
 */
function openCodeBridgeTitle(toolCall: {
  rawInput?: unknown;
  locations?: unknown;
  title?: string | null | undefined;
  kind?: ToolKind | null | undefined;
}) {
  const { rawInput, locations } = toolCall;
  if (toolCall.kind !== "other" || !rawInput || typeof rawInput !== "object") return undefined;
  if (Object.keys(rawInput).length || (Array.isArray(locations) && locations.length))
    return undefined;
  return /^pibot_([a-z_]{1,64})$/.exec(toolCall.title ?? "")?.[1];
}

/**
 * The Pi Bot bridge tool an agent's step is a call of, as agents name their MCP calls
 * (Codex: rawInput `{ server, tool }` and title `mcp.pibot.<tool>`; Cursor: rawInput
 * `{ providerIdentifier, toolName }`; Claude: `mcp__pibot__<tool>`; Antigravity and OpenCode: see above).
 */
function pibotTool(
  toolCall: {
    rawInput?: unknown;
    locations?: unknown;
    title?: string | null | undefined;
    kind?: ToolKind | null | undefined;
    _meta?: unknown;
  },
  agentId?: ExternalAgentId,
) {
  const raw = toolCall.rawInput as
    | { server?: unknown; tool?: unknown; providerIdentifier?: unknown; toolName?: unknown }
    | null
    | undefined;
  // Codex: `{ server, tool }`; Cursor: `{ providerIdentifier, toolName }`.
  const fromRaw =
    raw && typeof raw === "object"
      ? raw.server === "pibot" && typeof raw.tool === "string"
        ? raw.tool
        : raw.providerIdentifier === "pibot" && typeof raw.toolName === "string"
          ? raw.toolName
          : undefined
      : undefined;
  // Codex reports every MCP call as kind "execute"; its adapter marks them in `_meta`, which the
  // model cannot write. Without that marker the title and rawInput are the only clues, so a step
  // that is a command or file change is never taken for a bridge call (it keeps its own card).
  const run = PIBOT_RUN_TITLE.exec(toolCall.title ?? "");
  const antigravity = antigravityMcpCall(toolCall);
  if (antigravity)
    return antigravity.server === "pibot" && BRIDGE_TOOLS.has(antigravity.tool)
      ? antigravity.tool
      : undefined;
  const named = mcpMarked(toolCall._meta, "is_mcp_tool_call")
    ? fromRaw
    : run
      ? (run[1] ?? run[2])
      : toolCall.kind && CHANGES.has(toolCall.kind)
        ? undefined
        : (fromRaw ??
          PIBOT_TITLE.exec(toolCall.title ?? "")?.[1] ??
          (agentId === "opencode" ? openCodeBridgeTitle(toolCall) : undefined));
  return named && BRIDGE_TOOLS.has(named) ? named : undefined;
}

/**
 * An MCP tool call as agents title it (`mcp__server__tool`, `mcp.server.tool`, Antigravity's
 * `Run mcp_server_tool` / `Run tool from MCP server server`), in words a person reads; the raw
 * title stays on the card's detail row. Antigravity's single underscores cannot split a server
 * name from a tool name, so its form is shown as one tool name.
 */
function plainMcpTitle(
  title: string,
  language: "zh" | "en",
  call?: { server: string; tool: string },
) {
  const words = (value: string) => value.replace(/[_-]+/g, " ").trim();
  const match =
    (call ? ["", call.server.slice(0, 64), call.tool.slice(0, 128)] : undefined) ??
    /^(?:Run )?mcp(?:__|\.)([\w-]{1,64})(?:__|\.)([\w.-]{1,128})$/.exec(title) ??
    /^Run ([\w.-]{1,128}) from MCP server ([\w-]{1,64})$/.exec(title)?.slice(0, 3).reverse();
  if (match?.[1] && match[2])
    return language === "zh"
      ? `使用 ${match[1]} 的工具「${words(match[2])}」`
      : `use the "${words(match[2])}" tool of ${match[1]}`;
  const single = /^(?:Run )?mcp_([\w-]{1,192})$/.exec(title)?.[1];
  if (single)
    return language === "zh" ? `使用工具「${words(single)}」` : `use the "${words(single)}" tool`;
  return undefined;
}

function mcpMarked(meta: unknown, key: "is_mcp_tool_call" | "is_mcp_tool_approval") {
  return !!meta && typeof meta === "object" && (meta as Record<string, unknown>)[key] === true;
}

interface AnnouncedCall {
  executes: boolean;
  commandReported: boolean;
  kind?: ToolKind;
  status?: string;
  title?: string | null;
  facts: InputFacts;
}

/** Facts of a later update win; what it omits stays as announced earlier. */
function mergeFacts(previous: InputFacts | undefined, next: InputFacts): InputFacts {
  if (!previous) return next;
  // A command the step reports (even one too long to judge) is never replaced by an earlier one.
  const { command: _command, ...earlier } = previous;
  return {
    ...(next.commandReported ? earlier : previous),
    ...next,
    commandReported: next.commandReported || previous.commandReported,
    paths: next.paths.length ? next.paths : previous.paths,
    directories: next.directories.length ? next.directories : previous.directories,
    searchScope: next.searchScope || previous.searchScope,
    // A file permission URI ("File <path>") says less than the step's own tool arguments.
    ...(next.namedFromUri && previous.namedKind && !previous.namedFromUri
      ? { namedKind: previous.namedKind, namedFromUri: false }
      : {}),
  };
}

/** ACP permissions can refer to an earlier step by ID and omit its kind and input. */
export class TurnPermissionCalls {
  private readonly calls = new Map<string, AnnouncedCall>();
  private readonly bridgeCalls = new Set<string>();
  private capacityReached = false;

  constructor(readonly agentId?: ExternalAgentId) {}

  record(update: CallUpdate) {
    const { toolCallId } = update;
    const previous = this.calls.get(toolCallId);
    // ACP may ask about an older call at any time in the turn. Preserve facts already stored.
    if (!previous && this.calls.size >= MAX_ANNOUNCED_CALLS) {
      this.capacityReached = true;
      return false;
    }
    const kind = update.kind ?? previous?.kind;
    const own = inputFacts(update.rawInput, update.locations, kind, update.content);
    const facts = mergeFacts(previous?.facts, own);
    const commandReported = previous?.commandReported === true || own.commandReported;
    const executes = previous?.executes === true || kind === "execute" || commandReported;
    if (commandReported) this.bridgeCalls.delete(toolCallId);
    else if (
      // Cursor names the tool only in a later update; a command or change never becomes one.
      (update.sessionUpdate === "tool_call" || !(kind && CHANGES.has(kind))) &&
      pibotTool({ ...update, kind: executes ? "execute" : kind }, this.agentId)
    )
      this.bridgeCalls.add(toolCallId);
    const status = update.status ?? previous?.status;
    // A finished step is not asked about any more; its file content is not kept for the turn.
    if (status === "completed" || status === "failed") delete facts.newContent;
    this.calls.delete(toolCallId);
    this.calls.set(toolCallId, {
      executes,
      commandReported,
      ...(kind ? { kind } : {}),
      ...(status ? { status } : {}),
      title: update.title ?? previous?.title,
      facts,
    });
    return this.isBridge(toolCallId);
  }

  get(toolCallId: string) {
    return this.calls.get(toolCallId);
  }

  /**
   * Files the agent reported writing this turn: the structured paths of its edit and move steps
   * (never a title, never a command), absolute against the session folder. Steps that failed or
   * whose request Pi Bot refused (`skip`) wrote nothing of their own.
   */
  written(cwd: string, skip: ReadonlySet<string>) {
    const paths = new Set<string>();
    for (const [id, call] of this.calls) {
      if (call.executes || call.status === "failed" || skip.has(id)) continue;
      // A file permission URI alone does not say the step writes (it may only read).
      const kind =
        !call.kind || call.kind === "other"
          ? call.facts.namedFromUri
            ? undefined
            : call.facts.namedKind
          : call.kind;
      if (kind !== "edit" && kind !== "move") continue;
      for (const path of call.facts.paths) paths.add(resolve(cwd, path));
    }
    return [...paths];
  }

  /**
   * Cursor asks about its web fetch and web search under its own ids (`web_fetch_0`,
   * `web_search_0`) without the URL or terms; they are on the step it announced. Only a single
   * such step in flight can be the one asked about.
   */
  inFlight(kind: "fetch" | "search"): AnnouncedCall | undefined {
    const open = [...this.calls.values()].filter(
      (call) =>
        call.kind === kind &&
        call.status !== "completed" &&
        call.status !== "failed" &&
        (kind === "fetch" ? !!call.facts.url : !!call.facts.query),
    );
    return open.length === 1 ? open[0] : undefined;
  }

  historyIncomplete(toolCallId: string): boolean {
    return this.capacityReached && !this.calls.has(toolCallId);
  }

  isBridge(toolCallId: string) {
    return this.bridgeCalls.has(toolCallId);
  }
}

const CURSOR_WEB_ID = /^web_(fetch|search)_\d{1,6}$/;
const LOCAL_KINDS = new Set<ToolKind>(["edit", "delete", "move", "read", "search"]);

/**
 * Pi Bot tool calls that stand for this request; empty means "no policy to judge it by" (the card).
 * A web search is judged as Pi Bot's own web search, so it passes or asks as for any Bot.
 */
function mappedCalls(
  kind: ToolKind,
  facts: InputFacts,
  root: string,
  commandFolder: string | undefined,
  webSearch: boolean,
): Omit<LocalToolCall, "id">[] {
  // The same file can arrive as a location, an argument and a diff, relative or absolute.
  const paths = [...new Set(facts.paths.map((path) => resolve(root, path)))];
  if (kind === "execute") {
    return facts.command && commandFolder
      ? [{ tool: "run_command", input: { command: facts.command, cwd: commandFolder } }]
      : [];
  }
  if (webSearch) return facts.query ? [{ tool: "web_search", input: { query: facts.query } }] : [];
  if (kind === "edit" || kind === "delete" || kind === "move")
    return paths.map((path) => ({ tool: "write_file", input: { path, content: "" } }));
  if (kind === "read") return paths.map((path) => ({ tool: "read_file", input: { path } }));
  if (kind === "search") {
    // A search that names neither what nor where may be a web search: it keeps the card.
    if (!paths.length && !facts.searchScope) return [];
    return (paths.length ? paths : [root]).map((path) => ({ tool: "list_dir", input: { path } }));
  }
  if (kind === "fetch") {
    if (facts.url) return [{ tool: "web_fetch", input: { url: facts.url } }];
    return facts.query ? [{ tool: "web_search", input: { query: facts.query } }] : [];
  }
  return [];
}

/** A command Pi Bot runs for a sandboxed agent, and why its own terminal could not. */
export interface AgentCommand {
  command: string;
  cwd: string;
  /** It changes files outside the agent's folders. */
  outsideWrites: boolean;
  /** Websites it names that the agent's sandbox blocks; the run reaches only its card's websites. */
  domains: readonly string[];
}

export interface PermissionScope {
  local: LocalService;
  context: ToolRunContext;
  agentName: string;
  cwd: string;
  unisolated: boolean;
  confirmReadOnlyCommand?: boolean;
  /** The run that handed this work over; its topic shows the cards. */
  cardContext?: ToolRunContext;
  announcedCalls?: TurnPermissionCalls;
  beforeWrite?: (path: string) => Promise<void>;
  /**
   * Sandboxed agents: the network allowlist the agent's sandbox was launched with. A command that
   * names a website outside it is run by Pi Bot (`runForAgent`), never by widening the list.
   */
  agentNetwork?: readonly string[];
  /**
   * Sandboxed agents: runs a command that writes outside the agent's folders or reaches websites
   * outside `agentNetwork` as Pi Bot's own command (card, executor, audit), limited to the
   * websites its card names, and hands the result to the agent; false when it did not run.
   */
  runForAgent?: (input: AgentCommand) => Promise<boolean>;
  /**
   * Sandboxed agents: writes a whole file the agent asked to create or replace outside its
   * folders as Pi Bot's own write (card, checked write path, audit) and tells the agent; false
   * when it was not written.
   */
  writeForAgent?: (input: AgentFileWrite) => Promise<boolean>;
  /** Sandboxed agents: a partial change outside its folders, which nobody can make for it. */
  cannotChangeForAgent?: (paths: readonly string[]) => void;
  audit(decision: DelegatedDecision, kind: ToolKind, mapped: boolean): void;
}

/** A whole file Pi Bot writes for a sandboxed agent outside the agent's folders. */
export interface AgentFileWrite {
  path: string;
  content: string;
  /** The agent did not ask to replace an existing file. */
  createOnly: boolean;
}

/** Audit reason of a file Pi Bot wrote for an agent; its own card and audit count it. */
export const PIBOT_WROTE_FOR_AGENT = "pibot_wrote_for_agent";
/** The same, when Pi Bot's write was refused or did not happen. */
export const PIBOT_WRITE_REFUSED = "pibot_write_refused";
/** A partial change outside the agent's folders, refused with a note to the agent. */
export const AGENT_OUTSIDE_CHANGE_REFUSED = "agent_outside_change_refused";

/** The files of these writes that land outside the agent's folders, as policy resolves them. */
async function outsideWrites(
  scope: PermissionScope,
  calls: readonly Omit<LocalToolCall, "id">[],
  id: string,
  signal: AbortSignal,
) {
  const outside: string[] = [];
  for (const [index, call] of calls.entries()) {
    try {
      if (
        typeof call.input.path === "string" &&
        (await delegatedWriteOutside(
          scope.local,
          scope.context,
          { ...call, id: `${id}-w${index}` },
          signal,
        ))
      )
        outside.push(call.input.path);
    } catch {
      // Not judged here: the ordinary gate below judges the same write and fails closed.
    }
  }
  return outside;
}

function chooseOption(
  params: RequestPermissionParams,
  order: readonly ("allow_once" | "reject_once" | "reject_always")[],
) {
  for (const kind of order) {
    const option = params.options.find((item) => item.kind === kind);
    if (option) return { outcome: { outcome: "selected", optionId: option.optionId } };
  }
  return { outcome: { outcome: "cancelled" } };
}

/** An error's name and code for the log (SQLite, RPC and exec errors carry fixed codes). */
function errorKind(error: unknown) {
  if (!(error instanceof Error)) return { errorName: typeof error };
  const { code, errcode } = error as { code?: unknown; errcode?: unknown };
  return {
    errorName: error.name.slice(0, 64),
    ...(typeof code === "string" || typeof code === "number"
      ? { code: String(code).slice(0, 64) }
      : {}),
    ...(typeof errcode === "number" ? { errcode } : {}),
  };
}

export async function answerPermission(
  scope: PermissionScope,
  params: RequestPermissionParams,
  signal: AbortSignal,
) {
  const { local, context } = scope;
  const requested = params.toolCall;
  const announcedCalls = scope.announcedCalls;
  const webId = CURSOR_WEB_ID.exec(requested.toolCallId)?.[1] as "fetch" | "search" | undefined;
  const announced =
    announcedCalls?.get(requested.toolCallId) ??
    (webId ? announcedCalls?.inFlight(webId) : undefined);
  const own = inputFacts(
    requested.rawInput,
    requested.locations,
    requested.kind,
    (requested as { content?: unknown }).content,
  );
  // The request's own fields win; what it omits comes from the step the agent announced.
  const facts = mergeFacts(announced?.facts, own);
  const command = facts.command;
  const reportedKind = requested.kind ?? announced?.kind ?? "other";
  // OpenCode asks about a folder outside the project as kind "other"; the step it announced says
  // what it does there.
  const outside = reportedKind === "other" && own.directories.length > 0;
  const outsideKind =
    outside && !command && announced?.kind && LOCAL_KINDS.has(announced.kind)
      ? announced.kind
      : undefined;
  // Antigravity asks about a file outside its workspace as "other" (titled `File <path>`); the
  // argument names of its tool say what the step does with that file.
  const namedKind = reportedKind === "other" && !outside ? facts.namedKind : undefined;
  // Some adapters label commands by what they do, such as reading a file or searching a folder.
  const kind: ToolKind =
    announced?.executes || command ? "execute" : (outsideKind ?? namedKind ?? reportedKind);
  // A command runs where the request says, else where the announced same command said, else in
  // the session folder. OpenCode's outside-folder ask names the folder; with several, the card.
  const announcedCwd = announced?.facts.command === command ? announced?.facts.cwd : undefined;
  const commandFolder = own.cwd
    ? resolve(scope.cwd, own.cwd)
    : outside
      ? own.directories.length === 1
        ? resolve(scope.cwd, own.directories[0] as string)
        : announcedCwd
          ? resolve(scope.cwd, announcedCwd)
          : undefined
      : announcedCwd
        ? resolve(scope.cwd, announcedCwd)
        : scope.cwd;
  // Agents' own web search, judged as Pi Bot's web search (Cursor's id, OpenCode's search service).
  const webSearch =
    webId === "search" ||
    (kind === "other" && !!own.query && !!own.provider && !outside && !command);
  const toolCall = { ...requested, kind };
  const title = auditText(
    maskAccount(requested.title ?? announced?.title ?? ""),
    local.deps.redactor,
    300,
  );
  const id = `acp-${requested.toolCallId}`.slice(0, 200);
  const mcpCall = antigravityMcpCall(requested);
  const cardTitle = (language: "zh" | "en") => {
    const action = auditText(
      plainMcpTitle(title, language, mcpCall) ?? title,
      local.deps.redactor,
      300,
    );
    return language === "zh"
      ? `${scope.agentName} 请求：${action || "执行一个操作"}`
      : `${scope.agentName} asks: ${action || "to perform an action"}`;
  };
  // Pi Bot's bridge tools check their own policy before running.
  const bridge =
    !command &&
    !announced?.commandReported &&
    (!!pibotTool(toolCall, announcedCalls?.agentId) ||
      (announcedCalls?.isBridge(requested.toolCallId) === true &&
        // Codex's MCP approval names only the call id; its adapter's marker says it is one.
        (mcpMarked(params._meta, "is_mcp_tool_approval") || !CHANGES.has(kind))));
  // The outside folder itself is where the file goes, not a file to judge.
  const files = outsideKind
    ? facts.paths.filter((path) => !own.directories.includes(path))
    : facts.paths;
  const calls = bridge
    ? []
    : mappedCalls(
        kind,
        { ...facts, paths: files.length ? files : facts.paths },
        scope.cwd,
        commandFolder,
        webSearch,
      );
  const denial = externalAgentPermissionDenial(params.options);
  if (denial) {
    scope.audit({ allowed: false, reason: denial }, kind, bridge || calls.length > 0);
    return denial === "external_agent_ambiguous_options"
      ? { outcome: { outcome: "cancelled" } }
      : chooseOption(params, ["reject_once"]);
  }
  if (!command && announcedCalls?.historyIncomplete(requested.toolCallId)) {
    scope.audit({ allowed: false, reason: "authorization_failed" }, "other", false);
    return chooseOption(params, ["reject_once", "reject_always"]);
  }
  if (bridge) {
    scope.audit({ allowed: true, reason: PIBOT_BRIDGE_GATED }, kind, true);
    return chooseOption(params, ["allow_once"]);
  }
  const conflictingKind =
    kind === "execute" && reportedKind !== "execute" && reportedKind !== "other";
  if (
    calls.length === 0 &&
    commandFolder &&
    (command || announced?.commandReported || conflictingKind)
  ) {
    // A command with missing or oversized input cannot be judged by command policy.
    scope.audit({ allowed: false, reason: "authorization_failed" }, kind, false);
    return chooseOption(params, ["reject_once", "reject_always"]);
  }
  // A sandboxed agent's terminal is fixed at launch to its folders and its network allowlist, so a
  // card allowing it to write elsewhere or reach another website could only let it fail (owner
  // 2026-12-02): Pi Bot runs that command itself, after its own card, and the agent's own attempt
  // is refused so the command never runs twice. The agent's allowlist itself never widens.
  const single = calls.length === 1 ? calls[0] : undefined;
  if (
    !scope.unisolated &&
    scope.runForAgent &&
    kind === "execute" &&
    single?.tool === "run_command" &&
    typeof single.input.command === "string" &&
    typeof single.input.cwd === "string"
  ) {
    let reach: DelegatedReach = { outsideWrites: [], domains: [] };
    try {
      reach = await delegatedCommandReach(
        local,
        context,
        { ...single, id },
        scope.agentNetwork,
        signal,
      );
    } catch {
      // Not judged here: the ordinary gate below judges the same call and fails closed.
    }
    if (reach.outsideWrites.length || reach.domains.length) {
      let ran = false;
      try {
        ran = await scope.runForAgent({
          command: single.input.command,
          cwd: single.input.cwd,
          outsideWrites: reach.outsideWrites.length > 0,
          domains: reach.domains,
        });
      } catch {
        // Pi Bot's own run recorded its failure; the agent's request is refused either way.
      }
      scope.audit(
        { allowed: false, reason: ran ? PIBOT_RAN_FOR_AGENT : PIBOT_RUN_REFUSED },
        kind,
        true,
      );
      return chooseOption(params, ["reject_once", "reject_always"]);
    }
  }
  // The same for files (owner 2026-12-05): a card allowing the agent to change a file outside
  // its folders could only let its own attempt fail. A whole new file Pi Bot writes itself, after
  // its own card; a partial edit nobody can make for it, so the agent is told to ask for the
  // folder. Either way the agent's own attempt is refused, so the file is never written twice.
  const outsideFiles =
    !scope.unisolated &&
    scope.writeForAgent &&
    (kind === "edit" || kind === "delete" || kind === "move") &&
    calls.length > 0 &&
    calls.every((call) => call.tool === "write_file")
      ? await outsideWrites(scope, calls, id, signal)
      : [];
  if (outsideFiles.length && scope.writeForAgent) {
    const content = facts.newContent;
    const path = typeof single?.input.path === "string" ? single.input.path : undefined;
    let reason = AGENT_OUTSIDE_CHANGE_REFUSED;
    if (kind === "edit" && path && content !== undefined) {
      let wrote = false;
      try {
        wrote = await scope.writeForAgent({ path, content, createOnly: facts.createOnly === true });
      } catch {
        // Pi Bot's own write recorded its failure; the agent's request is refused either way.
      }
      reason = wrote ? PIBOT_WROTE_FOR_AGENT : PIBOT_WRITE_REFUSED;
    } else scope.cannotChangeForAgent?.(outsideFiles);
    scope.audit({ allowed: false, reason }, kind, true);
    return chooseOption(params, ["reject_once", "reject_always"]);
  }
  // An unclassified action may also run a command outside the Windows sandbox.
  const unisolatedCommand = scope.unisolated && (kind === "execute" || kind === "other");
  const ask = () =>
    askForUnmappedAction(
      local,
      context,
      { id, tool: "external_agent", input: {} },
      {
        signal,
        title: cardTitle,
        cwd: scope.cwd,
        detail: title,
        unisolatedCommand,
        ...(scope.cardContext ? { cardContext: scope.cardContext } : {}),
      },
    );
  let decision: DelegatedDecision = { allowed: true, reason: "no_action" };
  try {
    if (!calls.length) decision = await ask();
    else
      for (const [index, call] of calls.entries()) {
        decision = await authorizeDelegatedAction(
          local,
          context,
          { ...call, id: calls.length > 1 ? `${id}-${index}` : id },
          {
            unisolated: scope.unisolated,
            ...(scope.confirmReadOnlyCommand ? { confirmReadOnlyCommand: true } : {}),
            signal,
            title: cardTitle,
            ...(scope.cardContext ? { cardContext: scope.cardContext } : {}),
          },
        );
        if (!decision.allowed) break;
      }
  } catch (error) {
    // Fail closed: nothing below may leave an earlier "allowed" standing.
    decision = { allowed: false, reason: "authorization_failed" };
    // Only the error's kind: its message may carry the command or a path.
    if (!signal.aborted)
      local.deps.logger.warn(
        JSON.stringify({
          module: "external-agent",
          event: "permission_authorization_failed",
          botId: context.botId,
          runId: context.runId,
          actionKind: kind,
          ...errorKind(error),
        }),
      );
    try {
      // Command preparation must succeed before command policy can allow the request.
      if (!signal.aborted && kind !== "execute" && !unisolatedCommand) decision = await ask();
    } catch {
      // Stopped while the card was open: handled below.
    }
    if (signal.aborted) {
      // Stop while the card was open: tell the agent the request was cancelled, and keep the row.
      scope.audit({ allowed: false, reason: "stopped" }, kind, calls.length > 0);
      return { outcome: { outcome: "cancelled" } };
    }
  }
  if (decision.allowed && scope.beforeWrite)
    for (const call of calls)
      if (call.tool === "write_file" && typeof call.input.path === "string")
        await scope.beforeWrite(call.input.path).catch(() => {
          // Bookkeeping cannot grant or revoke the already decided permission.
          local.deps.logger.warn("External agent before-image unavailable");
        });
  // An allow reaching here was decided by Pi Bot's gate, which wrote its own approval record
  // (automatic or a card); the records page therefore keeps this row behind 「显示内部事件」
  // (protocol-base audit-quiet.ts).
  scope.audit(decision, kind, calls.length > 0);
  return chooseOption(params, decision.allowed ? ["allow_once"] : ["reject_once", "reject_always"]);
}
