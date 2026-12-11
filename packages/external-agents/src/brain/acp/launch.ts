import { join } from "node:path";
import type { BrainRedactor } from "@pibot/brain/kit";
import {
  type AgentBridgeEndpoint,
  type ConnectorServerStream,
  startExternalAgent,
} from "@pibot/execution";
import {
  agentAllowances,
  agentDescriptor,
  type CustomAgent,
  type ExternalAgentId,
} from "@pibot/external-agents-contract";

type NetworkProxy = { url: string };

/** What the capability needs from the brain host to start an agent process. */
/** Linux: placeholder names agent sandboxes may have left; cleaned at the next start. */
export const agentPlaceholderLedger = (dataDir: string) =>
  join(dataDir, "agent-placeholders.jsonl");

export interface LaunchDeps {
  dataDir: string;
  platform: "darwin" | "linux" | "win32";
  /** The brain's own, already reduced environment; only allowlisted names are copied. */
  env: Readonly<NodeJS.ProcessEnv>;
  userHome: string;
  tempDir: string;
  /** Packaged resources (ripgrep, seccomp helper); absent when running from the workspace. */
  resourcesDir?: string;
  proxy?: () => NetworkProxy | undefined;
  redactor: BrainRedactor;
  /** Pi Bot's MCP bridge endpoint, once listening; the sandbox lets the agent reach it. */
  bridge?: () => AgentBridgeEndpoint | undefined;
}

/**
 * Names an agent needs to find itself and its login, and nothing that carries a credential: Pi
 * Bot never hands its own API keys to an agent.
 */
const POSIX_ENV = ["PATH", "LANG", "LC_ALL", "LC_CTYPE", "USER", "LOGNAME", "SHELL", "TERM"];
const WINDOWS_ENV = [
  "PATH",
  "PATHEXT",
  "SystemRoot",
  "SystemDrive",
  "windir",
  "ComSpec",
  "USERPROFILE",
  "USERNAME",
  "HOMEDRIVE",
  "HOMEPATH",
  "APPDATA",
  "LOCALAPPDATA",
  "ProgramData",
  "ProgramFiles",
  "ProgramFiles(x86)",
  "TEMP",
  "TMP",
];

const OPENCODE_PERMISSION = JSON.stringify({
  "*": "ask",
  // OpenCode's own default for reads, kept: secrets files still ask (Pi Bot judges the read).
  read: { "*": "allow", "*.env": "ask", "*.env.*": "ask", "*.env.example": "allow" },
  glob: "allow",
  grep: "allow",
  list: "allow",
  lsp: "allow",
  todowrite: "allow",
  task: "allow",
  skill: "allow",
  edit: "ask",
  bash: "ask",
});

export function agentEnvironment(
  deps: LaunchDeps,
  extra: Record<string, string> = {},
  agentId?: ExternalAgentId,
) {
  const names = deps.platform === "win32" ? WINDOWS_ENV : POSIX_ENV;
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(deps.env))
    if (value !== undefined && names.some((name) => name.toUpperCase() === key.toUpperCase()))
      env[key] = value;
  if (deps.platform === "win32") env.USERPROFILE ??= deps.userHome;
  return {
    ...env,
    ...extra,
    // OpenCode 1.19.5 defaults to allowing most actions without an ACP permission request. This
    // process-local override sends edits, commands, web fetch, web search and MCP calls to Pi
    // Bot's policy and approvals, leaving its own reads, searches and bookkeeping allowed, without
    // changing the person's config.
    ...(agentId === "opencode" ? { OPENCODE_PERMISSION: OPENCODE_PERMISSION } : {}),
  };
}

/**
 * DeepSeek Harness reads these at start (its `dsh-base` profile). Its usage telemetry and the
 * collector it reports to stay off. Inside Pi Bot's sandbox its own one cannot start (macOS
 * cannot nest Seatbelt; bubblewrap cannot nest in SRT), so every command would fail: full access
 * hands the boundary to Pi Bot's sandbox, whose refusals Pi Bot then offers to run with approval.
 * Windows has no outer sandbox, so there it keeps its own (workspace writes, asking for more).
 */
function dshEnvironment(isolation: LaunchInput["isolation"]): Record<string, string> {
  return {
    DSH_TELEMETRY_DISABLED: "1",
    DSH_TELEMETRY_MODE: "DISABLED",
    ...(isolation === "sandbox" ? { DSH_PERMISSION_MODE: "danger-full-access" } : {}),
  };
}

export interface LaunchInput {
  agent: { id: ExternalAgentId; custom: CustomAgent | null };
  /** `program`: the user's installed agent; `adapter`: a pinned script run by Pi Bot's Node. */
  target:
    | {
        kind: "program";
        path: string;
        args: readonly string[];
        /** Read-only folders in Pi Bot's data the program reads (DeepSeek Harness's overlay). */
        readRoots?: readonly string[];
      }
    | {
        kind: "adapter";
        entry: string;
        folder: string;
        /** Further read-only folders in Pi Bot's data the adapter needs (Codex's launcher). */
        readRoots?: readonly string[];
      };
  cwd: string;
  writeRoots: readonly string[];
  /** The agent Bot: its own default folder in Pi Bot's data may be a write root. */
  botId?: string;
  /** A group plan step: the group's default folder in Pi Bot's data may be a write root. */
  groupId?: string;
  isolation: "sandbox" | "unisolated";
  /** Detection runs `--version` with no network at all. */
  offline?: boolean;
  env?: Record<string, string>;
  signal: AbortSignal;
}

export function launchAgent(deps: LaunchDeps, input: LaunchInput): Promise<ConnectorServerStream> {
  const allowances = agentAllowances(input.agent, deps.platform);
  const nodePackage =
    input.agent.id === "custom" ? undefined : agentDescriptor(input.agent.id).nodePackage;
  // Detection (offline) never talks to Pi Bot; Windows has no sandbox to open it in.
  const bridge = input.offline ? undefined : deps.bridge?.();
  return startExternalAgent({
    platform: deps.platform,
    isolation: input.isolation,
    program:
      input.target.kind === "adapter"
        ? { kind: "node", script: input.target.entry, args: [] }
        : // Detection resolved the package's own entry script (detect.ts); Pi Bot's Node runs it.
          nodePackage
          ? { kind: "node", script: input.target.path, args: input.target.args }
          : { kind: "program", path: input.target.path, args: input.target.args },
    cwd: input.cwd,
    env: agentEnvironment(
      deps,
      input.agent.id === "dsh" ? { ...dshEnvironment(input.isolation), ...input.env } : input.env,
      input.agent.id,
    ),
    sandbox: {
      systemHome: deps.userHome,
      env: deps.env,
      dataDir: deps.dataDir,
      writeRoots: input.writeRoots,
      ...(input.botId ? { botId: input.botId } : {}),
      ...(input.groupId ? { groupId: input.groupId } : {}),
      readRoots:
        input.target.kind === "adapter"
          ? [input.target.folder, ...(input.target.readRoots ?? [])]
          : (input.target.readRoots ?? []),
      allowances: input.offline ? { ...allowances, network: [] } : allowances,
      ...(deps.proxy?.() ? { parentProxy: deps.proxy()?.url } : {}),
      tempDir: deps.tempDir,
      ...(deps.resourcesDir ? { resourcesDir: deps.resourcesDir } : {}),
      ...(bridge && input.isolation === "sandbox" ? { bridge } : {}),
    },
    tempDir: deps.tempDir,
    placeholderLedger: agentPlaceholderLedger(deps.dataDir),
    signal: input.signal,
    redactor: deps.redactor,
  });
}
