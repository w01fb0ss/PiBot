import { isAbsolute } from "node:path";
import type { LocalToolCall } from "@pibot/agent";
import { isSharedTempItem, type SandboxBlock, type SandboxBlockKind } from "@pibot/execution";
import {
  applyWindowsCommandConsent,
  applyYolo,
  explainPolicyResult,
  type PolicyResult,
  WINDOWS_READ_ONLY,
  WINDOWS_REQUIRES_APPROVAL,
  YOLO_NOT_COVERED,
} from "@pibot/policy";
import type { ApprovalFact } from "@pibot/protocol-base";
import { SettingsRepo } from "@pibot/storage";
import { auditAutoAllow } from "../../core/auto-allow.ts";
import type { ToolRunContext } from "../../core/local-types.ts";
import { runYolo } from "../../core/yolo.ts";
import type { LocalService } from "../../local-service.ts";
import { prepareTool } from "../tools/local-prepare.ts";
import { SandboxBlockRegistry } from "../tools/outside-sandbox.ts";
import { markSandboxRerun, recordSandboxNotices } from "../tools/sandbox-notices.ts";

export interface DelegatedDecision {
  allowed: boolean;
  /** Fixed reason code for the audit and the agent's step; never display text. */
  reason: string;
}

function requestedFacts(call: LocalToolCall, result: PolicyResult): ApprovalFact[] {
  const path = typeof call.input.path === "string" ? call.input.path : undefined;
  const command = typeof call.input.command === "string" ? call.input.command : undefined;
  return result.facts.map((fact) => {
    if (fact.kind !== "read" && fact.kind !== "write") return fact;
    if (path && fact.value === result.path?.path) return { ...fact, value: path };
    // realpath resolves /proc/self in the brain, although the agent executes in its own process.
    // Only restore a spelling actually present in this request; never rewrite policy facts.
    const prefix = `/proc/${process.pid}/`;
    const original = fact.value.startsWith(prefix)
      ? `/proc/self/${fact.value.slice(prefix.length)}`
      : undefined;
    return original && command?.includes(original) ? { ...fact, value: original } : fact;
  });
}

/**
 * An external agent runs its own tools, but whenever it asks first
 * (`session/request_permission`) the answer goes through Pi Bot's ordinary gate. The action is
 * judged as the Pi Bot tool it resembles (a command as `run_command`, an edit as `write_file`,
 * …), so the Bot's permission levels, remembered grants, YOLO limits, danger rules, the card and
 * the audit are exactly those of a Pi Bot Bot doing the same thing. Pi Bot only answers: the
 * agent performs the action itself, inside the agent's outer sandbox (none on Windows).
 */
export async function authorizeDelegatedAction(
  local: LocalService,
  context: ToolRunContext,
  call: LocalToolCall,
  options: {
    /** Windows: no sandbox around the agent; a command can never be allowed silently. */
    unisolated: boolean;
    /** Managed Codex asks for commands even when ordinary read-only calls would pass. */
    confirmReadOnlyCommand?: boolean;
    signal: AbortSignal;
    title(language: "zh" | "en"): string;
    /** The delegating Bot's run, whose topic shows the card (see `cardScope`). */
    cardContext?: ToolRunContext;
  },
): Promise<DelegatedDecision> {
  const { signal } = options;
  const judge = async (): Promise<PolicyResult> => {
    const result = await judgeOnce();
    // "Allow this round" for the category, with YOLO's exceptions (the conversation's own YOLO
    // was already applied while preparing).
    if (
      result.decision !== "ask" ||
      !local.approvals.runAllows(context, local.approvals.cardCategory(call, result))
    )
      return result;
    const applied = applyYolo(result, true);
    return applied.decision === "allow" ? applied : result;
  };
  const judgeOnce = async (): Promise<PolicyResult> => {
    const prepared = await prepareTool(local, { ...context, signal }, call, signal);
    if (
      options.confirmReadOnlyCommand &&
      !options.unisolated &&
      call.tool === "run_command" &&
      prepared.result.decision === "allow" &&
      prepared.result.reason === "readonly_command"
    ) {
      const asks = explainPolicyResult(
        { ...prepared.result, decision: "ask", reason: "permission_ask" },
        "level",
        "permission_ask",
      );
      return applyYolo(asks, runYolo(local, context));
    }
    if (!options.unisolated || call.tool !== "run_command" || prepared.result.decision === "deny")
      return prepared.result;
    if (prepared.result.reason === WINDOWS_READ_ONLY) {
      // The ACP agent owns the shell and its startup state. The native PowerShell proof
      // does not describe that process.
      return explainPolicyResult(
        { ...prepared.result, decision: "ask", reason: WINDOWS_REQUIRES_APPROVAL },
        "boundary",
        WINDOWS_REQUIRES_APPROVAL,
      );
    }
    const consent =
      runYolo(local, context) &&
      new SettingsRepo(local.deps.db).get().yoloUnisolatedCommands === true;
    if (local.deps.platform === "win32")
      return applyWindowsCommandConsent(prepared.result, consent);
    return applyYolo(
      explainPolicyResult(
        { ...prepared.result, decision: "ask", reason: "windows_unisolated", canRemember: false },
        "boundary",
        "windows_unisolated",
      ),
      consent,
      { unisolatedCommands: true },
    );
  };
  const decided = (result: PolicyResult): DelegatedDecision | undefined => {
    if (result.decision === "deny") return { allowed: false, reason: result.reason };
    if (result.decision === "allow") {
      auditAutoAllow(local, context, call, result);
      return { allowed: true, reason: result.reason };
    }
    return undefined;
  };
  // Settled without a card: no need to wait behind a card that is open.
  const settled = decided(await judge());
  if (settled) return settled;
  let answeredByYolo = false;
  const isolation =
    options.unisolated && call.tool === "run_command" && local.deps.platform === "win32"
      ? { available: false, reason: "windows_unisolated" }
      : { available: !options.unisolated };
  const scope = cardScope(context, options.cardContext, signal);
  const status = await queuedCard(local, scope, async () => {
    // Judged again after the wait: the earlier card's answer (allow this round, a remembered
    // grant) may already settle this request.
    const result = await judge();
    const now = decided(result);
    if (now) return now;
    return local.approvals.request(
      scope,
      call,
      options.cardContext ? { ...result, canRemember: false } : result,
      isolation,
      judge,
      undefined,
      {
        requested() {},
        resolved: (_approval, by) => {
          answeredByYolo = by === "yolo";
        },
      },
      undefined,
      { title: options.title, facts: requestedFacts(call, result) },
    );
  });
  if (typeof status !== "string") return status;
  if (
    status === "allowed" &&
    options.unisolated &&
    local.deps.platform === "win32" &&
    answeredByYolo &&
    (await judge()).reason !== "yolo"
  )
    return { allowed: false, reason: "changed" };
  return { allowed: status === "allowed", reason: status === "allowed" ? "approved" : status };
}

export interface DelegatedReach {
  /** Files the command changes outside the agent's folders. */
  outsideWrites: readonly string[];
  /** Websites the command names that the agent's own sandbox does not let through. */
  domains: readonly string[];
}

/** The agent sandbox proxy's rule: `*.name` covers subdomains only, anything else one exact host. */
function agentAllows(host: string, allowlist: readonly string[]) {
  const name = host.toLowerCase().replace(/\.$/, "");
  return allowlist.some((entry) => {
    const allowed = entry.toLowerCase();
    return allowed.startsWith("*.") ? name.endsWith(allowed.slice(1)) : name === allowed;
  });
}

/**
 * What a command reaches that a sandboxed agent's own terminal cannot, as Pi Bot's own command
 * policy sees it: files outside the agent's folders, and websites outside the network allowlist
 * its sandbox was launched with. That sandbox is fixed at launch, so allowing the agent's request
 * would only let it fail; Pi Bot runs such a command itself instead (owner 2026-12-02). Both are
 * empty when the command stays inside or policy refuses it outright. A command whose websites
 * are unknown is not counted: there is nothing to name on a card or to limit the run to.
 */
export async function delegatedCommandReach(
  local: LocalService,
  context: ToolRunContext,
  call: LocalToolCall,
  /** Undefined: the caller does not know the agent's allowlist, so websites are not counted. */
  agentNetwork: readonly string[] | undefined,
  signal: AbortSignal,
): Promise<DelegatedReach> {
  if (call.tool !== "run_command") return { outsideWrites: [], domains: [] };
  const { result } = await prepareTool(local, { ...context, signal }, call, signal);
  if (result.decision === "deny") return { outsideWrites: [], domains: [] };
  const domains =
    agentNetwork && result.analysis?.network
      ? [...new Set(result.analysis.domains)].filter((domain) => !agentAllows(domain, agentNetwork))
      : [];
  return { outsideWrites: result.outsideWrites ?? [], domains };
}

/**
 * Whether a file change a sandboxed agent asks for lands outside the agent's folders, where its
 * own process cannot write whatever a card allows (the sandbox is fixed at launch). False when
 * policy refuses the change outright: the ordinary gate then refuses it with its own reason.
 */
export async function delegatedWriteOutside(
  local: LocalService,
  context: ToolRunContext,
  call: LocalToolCall,
  signal: AbortSignal,
): Promise<boolean> {
  if (call.tool !== "write_file") return false;
  const { result } = await prepareTool(local, { ...context, signal }, call, signal);
  return result.decision !== "deny" && !!result.path && !result.path.root;
}

/**
 * How Pi Bot reruns an agent's command its sandbox refused: outside it, with these writes, or as
 * its own sandboxed command that reaches only the websites its card names (`networkOnly`).
 */
export type DelegatedRerun =
  | { outsideSandbox: true }
  | { writePaths: string[] }
  | { networkOnly: true };

/** Refusals a run in Pi Bot's own sandbox can answer once the command's websites are let through. */
const NETWORK_BLOCKS: ReadonlySet<SandboxBlockKind> = new Set(["network", "system_service"]);

/**
 * A sandboxed agent's own command that its sandbox refused while it ran. That sandbox is fixed at
 * launch and never widens, so (owner 2026-12-05) Pi Bot shows the block in the chat as it does
 * after a blocked command of its own Bots, and records it for exactly this command and folder in
 * this run, so that Pi Bot's own rerun of the command (`rerun`) can offer the card a person
 * confirms for that one run. No rerun when policy refuses the command, the block touches what
 * stays closed even outside the sandbox (Pi Bot's data, other Bots, protected stores), the strict
 * sandbox setting is on, or this platform has no run outside the sandbox (Windows runs agents
 * unisolated). `noticed`: the chat already shows the block.
 */
export async function recordDelegatedSandboxBlock(
  local: LocalService,
  context: ToolRunContext,
  call: LocalToolCall,
  block: SandboxBlock,
  signal: AbortSignal,
  /** The network allowlist the agent's sandbox was launched with; undefined: not known. */
  agentNetwork?: readonly string[],
): Promise<{
  noticed: boolean;
  rerun?: DelegatedRerun;
  /** How Pi Bot's run ended, shown on the agent's step beside its block. */
  finish?: (outcome: "done" | "failed" | "refused") => void;
}> {
  const command = call.input.command;
  const cwd = call.input.cwd;
  if (call.tool !== "run_command" || typeof command !== "string" || typeof cwd !== "string")
    return { noticed: false };
  context.sandboxBlocks ??= new SandboxBlockRegistry();
  const prepared = await prepareTool(local, { ...context, signal }, call, signal);
  if (prepared.result.decision === "deny") return { noticed: false };
  recordSandboxNotices(local, context, prepared, block);
  const noticed = !!context.conversationId;
  const finish = (outcome: "done" | "failed" | "refused") =>
    markSandboxRerun(local, context, { command, cwd }, prepared.cwd, outcome);
  // A command refused only for websites outside the agent's allowlist (owner 2026-12-09: a plain
  // curl must not need the "runs as you" card) is Pi Bot's own sandboxed command that reaches just
  // the websites it names, judged like any of its commands: site rules, rememberable grants.
  // Anything else the sandbox refused keeps the route below.
  if (
    agentNetwork &&
    block.kinds.length > 0 &&
    block.kinds.every((kind) => NETWORK_BLOCKS.has(kind)) &&
    !prepared.result.outsideWrites?.length &&
    prepared.result.analysis?.network &&
    prepared.result.analysis.domains.some((domain) => !agentAllows(domain, agentNetwork))
  )
    return { noticed, rerun: { networkOnly: true }, finish };
  if (
    new SettingsRepo(local.deps.db).get().strictSandbox === true ||
    (local.deps.platform !== "darwin" && local.deps.platform !== "linux")
  )
    return { noticed };
  // A temp file the command's tool dropped into a temp folder shared with other runs (Apple's
  // diff in /tmp, a sibling of Pi Bot's own temp folders) cannot be opened on its own. Beside
  // writes the person can allow it must not turn the rerun into a run outside the sandbox; alone
  // it stays a plain refusal, offered that way.
  const routed = block.items.filter((item) => !isSharedTempItem(item));
  const route: SandboxBlock = routed.some((item) => item.kind === "outside_workplace_write")
    ? { kinds: [...new Set(routed.map((item) => item.kind))], items: routed }
    : block;
  if (context.sandboxBlocks.record({ command, cwd }, prepared.cwd, route))
    return { noticed, rerun: { outsideSandbox: true }, finish };
  if (block.kinds.includes("protected_path") || block.kinds.includes("protected_read"))
    return { noticed };
  // Only writes outside the agent's folders: Pi Bot's own outside-write card names each path.
  // Device and process paths are never a place to open (policy cannot even resolve /dev/fd/N).
  const writes = block.items
    .filter(
      (item) =>
        item.kind === "outside_workplace_write" &&
        isAbsolute(item.target) &&
        !/^\/(?:dev|proc)\//.test(item.target),
    )
    .map((item) => item.target);
  return writes.length
    ? { noticed, rerun: { writePaths: [...new Set(writes)].slice(0, 8) }, finish }
    : { noticed };
}

/**
 * An agent request Pi Bot cannot map to one of its tools (mode switches, the agent's own MCP
 * tools, unknown kinds) always asks a person: there is no policy to judge it by, so neither a
 * remembered grant nor YOLO answers it.
 */
export async function askForUnmappedAction(
  local: LocalService,
  context: ToolRunContext,
  call: LocalToolCall,
  options: {
    signal: AbortSignal;
    title(language: "zh" | "en"): string;
    detail: string;
    cwd?: string;
    unisolatedCommand?: boolean;
    cardContext?: ToolRunContext;
  },
): Promise<DelegatedDecision> {
  const windowsDirectRun = options.unisolatedCommand && local.deps.platform === "win32";
  const reason = windowsDirectRun ? WINDOWS_REQUIRES_APPROVAL : "external_agent_request";
  const result: PolicyResult = explainPolicyResult(
    {
      decision: "ask",
      reason,
      risk: "normal",
      category: "run_command",
      facts: [
        ...(options.detail
          ? [{ kind: "warning" as const, value: options.detail.slice(0, 500) }]
          : []),
        ...(options.cwd ? [{ kind: "cwd" as const, value: options.cwd }] : []),
      ],
      canRemember: false,
      // YOLO does not answer it (nothing to judge it by); the card says so first.
      explanation: runYolo(local, context)
        ? [{ axis: "yolo", code: YOLO_NOT_COVERED, effect: "ask" }]
        : [],
    },
    "boundary",
    reason,
  );
  const scope = cardScope(context, options.cardContext, options.signal);
  const status = await queuedCard(local, scope, () =>
    local.approvals.request(
      scope,
      call,
      result,
      windowsDirectRun ? { available: false, reason: "windows_unisolated" } : { available: true },
      async () => result,
      undefined,
      undefined,
      undefined,
      { title: options.title },
    ),
  );
  return { allowed: status === "allowed", reason: status === "allowed" ? "approved" : status };
}

/**
 * A run shows one pending card at a time (the approvals table allows one per run and topic), and
 * Pi Bot's own steps wait for theirs in this run's approval queue. An agent's request waits in the
 * same queue: asked while another card of the run was open (Pi Bot's offer to rerun the agent's
 * blocked command), creating its card failed and the request was refused without one.
 */
function queuedCard<T>(local: LocalService, scope: ToolRunContext, card: () => Promise<T>) {
  return local.approvals.serial(scope.runId, scope.signal, card);
}

/**
 * An agent working on a hand-off from another Bot asks in the topic it was handed the
 * work from, so the person who is watching that topic answers it. The decision above was made on
 * the agent's own context (its permissions and folders); only the card moves. It never remembers
 * a grant (the delegating Bot's grants are not the agent's) and never pauses the delegating run:
 * an unanswered card simply refuses this one request.
 */
function cardScope(
  context: ToolRunContext,
  card: ToolRunContext | undefined,
  signal: AbortSignal,
): ToolRunContext {
  if (!card) return { ...context, signal };
  const { pauseForApproval: _pause, ...rest } = card;
  return { ...rest, signal: AbortSignal.any([signal, card.signal]) };
}
