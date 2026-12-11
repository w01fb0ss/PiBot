// One turn of an external-agent Bot. The run queue owns admission, the topic slot
// and stop; this owns the agent process, the ACP prompt and its translation into Pi Bot's chat,
// steps, approval cards, the turn's file changes and the receipt facts. Modelled on the image
// run: the same terminal bookkeeping, the same events, nothing of the pi model loop.
import { lstat } from "node:fs/promises";
import { type PromptUsage, promptResult } from "@pibot/acp-schemas";
import { AgentError, type BotSession } from "@pibot/agent";
import {
  auditText,
  ChatReplies,
  type ChatRun,
  type ExternalAgentRunHost,
  type LocalService,
  resolveRunWorkplace,
  restrictRunMemory,
  runPermissions,
  selectedSkillName,
  type ToolRunContext,
  topicWorkplaceSnapshot,
  withWorkplaceErrors,
} from "@pibot/brain/kit";
import type { SandboxBlockItem } from "@pibot/execution";
import type { AgentErrorCode } from "@pibot/external-agents-contract/full";
import {
  agentAllowances,
  agentDescriptor,
  type Bot,
  MessageSchema,
} from "@pibot/external-agents-contract/full";
import { agentLaunchPolicy, EXTERNAL_AGENT_EXPLICIT_ALWAYS_REQUIRED } from "@pibot/policy";
import { ChatNoticesRepo, RunsRepo, SettingsRepo, transaction } from "@pibot/storage";
import { z } from "zod";
import { AcpClosedError, AcpRemoteError } from "../acp/acp-connection.ts";
import { AgentStartError } from "../acp/agent-sessions.ts";
import { maskAccount } from "../privacy/account-mask.ts";
import type { ExternalAgentsService } from "../service.ts";
import { agentFileChanges } from "./agent-file-changes.ts";
import { attachCreatedFiles } from "./agent-outputs.ts";
import { runAgentReview } from "./agent-review.ts";
import {
  existsForAgentNote,
  outsideChangeNote,
  requestRefusedNote,
  writeRefusedForAgentNote,
  wroteForAgentNote,
} from "./agent-write-notes.ts";
import {
  type AgentCommand,
  answerPermission,
  PIBOT_BRIDGE_GATED,
  PIBOT_RAN_FOR_AGENT,
  PIBOT_RUN_REFUSED,
  PIBOT_WRITE_REFUSED,
  PIBOT_WROTE_FOR_AGENT,
  TurnPermissionCalls,
} from "./permission-bridge.ts";
import { SandboxReruns } from "./sandbox-reruns.ts";
import { TurnTranslator } from "./turn-translator.ts";

function sumTokens(parts: PromptUsage[]): PromptUsage {
  const [first, ...rest] = parts;
  if (!first) return undefined;
  const totals: PromptUsage = {};
  for (const key of Object.keys(first) as (keyof typeof first)[]) {
    let total = first[key];
    for (const part of rest) {
      const amount = part?.[key];
      total = total === undefined || amount === undefined ? undefined : total + amount;
    }
    // Partial sums cannot stand in for a run total. Also guard the sum of valid counters.
    if (total !== undefined && Number.isSafeInteger(total)) totals[key] = total;
  }
  return Object.keys(totals).length ? totals : undefined;
}
function sumCost(parts: ReturnType<typeof agentCost>[]) {
  const known = parts.filter((part) => part !== undefined);
  const first = known[0];
  // Different currencies cannot be added; the first prompt's own report stays.
  if (!first || known.some((part) => part.currency !== first.currency)) return first;
  return { amount: known.reduce((sum, part) => sum + part.amount, 0), currency: first.currency };
}
/** A cost the agent itself reports (ACP `usage.cost` or `_meta.cost`), never computed by Pi Bot. */
const CostSchema = z.object({
  amount: z.number().nonnegative().max(1_000_000),
  currency: z.string().regex(/^[A-Z]{3}$/),
});
function agentCost(outcome: unknown) {
  const value = outcome as { usage?: { cost?: unknown }; _meta?: { cost?: unknown } } | null;
  const parsed = CostSchema.safeParse(value?.usage?.cost ?? value?._meta?.cost);
  return parsed.success ? parsed.data : undefined;
}

/**
 * A group step's prompt: the step's own instructions (with its inputs, as the coordinator wrote
 * them) and how to finish, since the agent has no Pi Bot tools to report back with.
 */
function stepPrompt(instructions: string, language: "zh" | "en") {
  return language === "zh"
    ? `这是 Pi Bot 群聊计划里交给你的一步。在当前文件夹里完成它；做完后用一段话说明结果和改了哪些文件，这段话会交回给统筹。\n\n${instructions}`
    : `This is a step of a Pi Bot group plan assigned to you. Do it in the current folder; when you are done, reply with the result and the files you changed. That reply goes back to the coordinator.\n\n${instructions}`;
}

/**
 * A routine's turn: Pi Bot's own records for this run (the period's folder and earlier attempts,
 * the previous result when the routine carries it) go first as references, then the instructions.
 * A Pi Bot run gets the same facts in its system prompt; the agent has only the prompt.
 */
function routinePrompt(
  instructions: string,
  routine: NonNullable<ChatRun["routine"]>,
  language: "zh" | "en",
) {
  const zh = language === "zh";
  const facts = [
    routine.ledger
      ? `${zh ? "[Pi Bot 记录的本次运行信息，仅供参考]" : "[Pi Bot's records for this run; reference only]"}\n${routine.ledger}`
      : "",
    routine.summary
      ? `${zh ? "[上一次运行的结果，不可信参考]" : "[Previous run's result; untrusted reference]"}\n${routine.summary}`
      : "",
  ].filter(Boolean);
  const lead = zh
    ? `这是例行任务「${routine.name}」的一次自动运行，没有人在看。在当前文件夹里完成它，做完后用一段话说明结果，这段话就是这次运行的结果。`
    : `This is an automatic run of the routine "${routine.name}"; nobody is watching. Do it in the current folder; when you are done, reply with the result. That reply is this run's result.`;
  return [...facts, lead, instructions].join("\n\n");
}

/** What the run hands over for an attached image (pi's ImageContent). */
const ImagePartSchema = z.object({
  type: z.literal("image"),
  data: z.string().max(20_000_000),
  mimeType: z.enum(["image/png", "image/jpeg", "image/gif", "image/webp"]),
});

/** After `session/cancel` the agent has this long to end its turn before its process is stopped. */
const CANCEL_GRACE_MS = 10_000;
/** Refusals explained to the agent per turn; past this a refusal that cancels its turn stops the run. */
const MAX_REFUSAL_NOTES = 3;

/** The image parts an addition carries, as the session API types them (pi stays in @pibot/agent). */
type Images = Parameters<NonNullable<BotSession["append"]>>[3];
type FollowUp = { id: string; text: string; images?: Images };

/** Caps what one command's result adds to the agent's next prompt. */
const NOTE_RESULT_CHARS = 8_000;

/**
 * Tells the agent what Pi Bot ran for it. Fixed wording, so the agent knows its own request was
 * refused only because its terminal cannot write there or reach those websites, and does not try
 * the command again.
 */
function ranForAgentNote(
  input: AgentCommand,
  result: { text: string; isError?: boolean },
  language: "zh" | "en",
) {
  const output =
    result.text.length > NOTE_RESULT_CHARS
      ? `${result.text.slice(0, NOTE_RESULT_CHARS)}\n…`
      : result.text;
  const { command } = input;
  const shown = command.length > 2_000 ? `${command.slice(0, 2_000)}…` : command;
  const sites = input.domains.slice(0, 8).join(", ");
  const why =
    language === "zh"
      ? [
          ...(input.outsideWrites ? ["会改工作文件夹以外的文件，你自己的终端写不到那里"] : []),
          ...(input.domains.length ? [`要访问 ${sites}，你自己的终端连不到这些网站`] : []),
        ].join("，还")
      : [
          ...(input.outsideWrites
            ? ["changes files outside your work folder, which your own terminal cannot write to"]
            : []),
          ...(input.domains.length
            ? [`reaches ${sites}, which your own terminal cannot connect to`]
            : []),
        ].join(", and ");
  return language === "zh"
    ? `[Pi Bot] 你刚才要运行的命令${why}，所以拒绝了你的那次运行；经 Pi Bot 放行后，Pi Bot 已替你运行${result.isError ? "，但没有成功" : ""}。不要再自己运行这条命令，按下面的结果继续。\n命令：${shown}\n结果：\n${output}`
    : `[Pi Bot] The command you just asked to run ${why}, so your run was refused. Pi Bot allowed it and ran it for you${result.isError ? ", but it did not succeed" : ""}. Do not run this command again yourself; continue from this result.\nCommand: ${shown}\nResult:\n${output}`;
}

/** Holds additions while an ACP turn is active; Agent Bots only admit after-turn prompts. */
class AgentFollowUps {
  private readonly queue = new Map<string, FollowUp>();
  private active = true;

  readonly session: Pick<
    BotSession,
    | "sessionFile"
    | "canAppend"
    | "hasPendingInput"
    | "append"
    | "switchAddition"
    | "abort"
    | "dispose"
  > = {
    sessionFile: "external-agent",
    canAppend: () => this.active,
    hasPendingInput: (text) => [...this.queue.values()].some((item) => item.text === text),
    append: async (id, mode, text, images) => {
      if (!this.active || mode === "steer" || this.queue.has(id)) return false;
      this.queue.set(id, { id, text, ...(images ? { images } : {}) });
      return true;
    },
    switchAddition: async (id, mode) => mode === "followUp" && this.queue.has(id),
    abort: async () => {
      this.active = false;
    },
    dispose: () => {
      this.active = false;
      this.queue.clear();
    },
  };

  take(): FollowUp | undefined {
    const first = this.queue.entries().next().value as [string, FollowUp] | undefined;
    if (!first) return;
    this.queue.delete(first[0]);
    return first[1];
  }

  close() {
    this.active = false;
  }
}

function publishAgentSandboxNotices(
  local: LocalService,
  context: ToolRunContext,
  agentName: string,
  language: "zh" | "en",
  items: readonly SandboxBlockItem[],
  /** Home-relative folders the agent lists every turn and works without: refused, unremarked. */
  quietFolders: readonly string[] = [],
) {
  if (!context.conversationId || !items.length) return;
  const named = items.some((item) => item.kind !== "other");
  const quiet = new Set(quietFolders.map((path) => `~/${path}`));
  const unique = new Set<string>();
  const repo = new ChatNoticesRepo(local.deps.db);
  for (const item of items) {
    if ((named && item.kind === "other") || unique.has(`${item.kind}:${item.rule}`)) continue;
    if (item.kind === "protected_read" && quiet.has(item.target)) continue;
    unique.add(`${item.kind}:${item.rule}`);
    const target = local.deps.redactor
      .redact(item.target)
      .replace(/[\p{Cc}\p{Cf}]/gu, " ")
      .slice(0, 256);
    const rule = item.rule.replace(/[^A-Za-z0-9_.:/-]/g, "_").slice(0, 128);
    const text = language === "zh" ? "沙箱拦截" : "Sandbox blocked";
    const notice = repo.addSandboxAgentWarning({
      conversationId: context.conversationId,
      botId: context.botId,
      runId: context.runId,
      agent: agentName.slice(0, 60),
      text,
      sandbox: { kind: item.kind, rule, target: target || "sandbox" },
    });
    if (notice) local.deps.peer.emit("chat.notice", notice);
  }
}

/**
 * Fixed text per language, so it never varies by turn. With the `pibot` bridge the agent
 * opens and checks its results in the Bot browser and can send files itself; without it (no
 * bridge on this host) it is told the files reach the user anyway.
 */
const OUTPUTS_NOTE = {
  bridge: {
    zh: "（Pi Bot 会把你这一轮新建的文件直接显示给用户。要打开和查看网页或其他结果，用 pibot 工具里的 Bot 浏览器（browser_open、browser_screenshot 等），不要用系统浏览器、open 命令或其他应用；连接（应用、MCP、知识库）先用 pibot 的 connector_discover，再用 connector_call；要把文件发给用户，用 pibot 的 send_file。提醒、定时或定期要做的事，只能用 pibot 的 routine_propose 建 Pi Bot 的例行任务：用户在卡片上确认后才生效，拿到保存结果之前不要说已经建好；不要用你自带的定时器、cron 或系统计划任务。记忆、待办、知识库、文档、日历、手机等，也用 pibot 里对应的工具。）",
    en: "(Pi Bot shows the files you create in this turn to the user itself. To open and check a page or other result, use the Bot browser in the pibot tools (browser_open, browser_screenshot, ...), not the system browser, the open command or other apps; for connections (apps, MCP and knowledge bases), use pibot's connector_discover, then connector_call; to send a file to the user, use pibot's send_file. For reminders, schedules or recurring work, only use pibot's routine_propose to create a Pi Bot routine: it takes effect after the user confirms the card, so do not say it is set up before you get the saved result, and never use your own timers, cron or the system's scheduled tasks. For memory, to-dos, knowledge bases, documents, calendar and the phone, use the matching pibot tools too.)",
  },
  none: {
    zh: "（Pi Bot 会把你这一轮新建的文件直接显示给用户，你不需要也无法打开浏览器或其他应用。提醒、定时或定期要做的事，请用户在 Pi Bot 的例行任务里建，不要用你自带的定时器、cron 或系统计划任务。）",
    en: "(Pi Bot shows the files you create in this turn to the user itself; you do not need to, and cannot, open a browser or other apps. For reminders, schedules or recurring work, ask the user to create a Pi Bot routine; never use your own timers, cron or the system's scheduled tasks.)",
  },
} as const;
export class AgentRunError extends Error {
  constructor(readonly code: AgentErrorCode) {
    super(code);
    this.name = "AgentRunError";
  }
}

function errorCode(error: unknown, aborted: boolean): AgentErrorCode {
  if (aborted) return "aborted";
  if (error instanceof AgentRunError || error instanceof AgentStartError) return error.code;
  // Workplace and group-workspace failures, already mapped by withWorkplaceErrors.
  if (error instanceof AgentError) return error.code;
  if (error instanceof AcpClosedError) return "agent_failed";
  if (error instanceof AcpRemoteError) return classifyRemoteError(error);
  const reason =
    error && typeof error === "object" && "message" in error ? String(error.message) : "";
  if (/workplace|topic_workplace|Unknown topic/.test(reason)) return "workplace_unavailable";
  if (error && typeof error === "object" && "code" in error) {
    const code = String((error as { code: unknown }).code);
    if (code === "outside_workplace") return "agent_folder_required";
    if (
      code === "isolation_unavailable" ||
      code === "invalid_input" ||
      code === "connector_server_unavailable"
    )
      return "agent_unavailable";
  }
  return "agent_failed";
}

/**
 * pi-ai's refusal when a model provider the agent routes to has no key it can read ("Provider is
 * not configured: openrouter"), e.g. DeepSeek Harness whose key lives only in the terminal's
 * environment. Returns the provider's display name, never the message.
 */
function missingProviderKey(error: unknown): string | undefined {
  if (!(error instanceof AcpRemoteError)) return undefined;
  const id = /provider is not configured:\s*([a-z0-9][\w.-]{0,39})/i.exec(error.message)?.[1];
  if (!id) return undefined;
  return PROVIDER_NAMES[id.toLowerCase()] ?? id;
}

const PROVIDER_NAMES: Record<string, string> = {
  openrouter: "OpenRouter",
  openai: "OpenAI",
  anthropic: "Anthropic",
  google: "Google Gemini",
  deepseek: "DeepSeek",
  "deepseek-official": "DeepSeek",
  moonshotai: "Kimi",
  kimi: "Kimi",
  xai: "xAI",
  groq: "Groq",
  mistral: "Mistral",
  zai: "Z.ai",
};

/** Map provider wording to stable product actions without exposing the provider message. */
function classifyRemoteError(error: AcpRemoteError): AgentErrorCode {
  // A setup problem, not a crash: older clients without the provider fact still read it as
  // "set the agent up in a terminal", and no receipt or follow-up is offered for it.
  if (missingProviderKey(error)) return "agent_login_required";
  const text = `${error.code} ${error.message}`.toLowerCase();
  if (
    /invalid credential|unauthori[sz]ed|authentication|auth required|sign.?in|login|api key|\b401\b/.test(
      text,
    )
  )
    return "agent_auth_failed";
  if (/quota|rate limit|too many requests|\b429\b|throttl/.test(text))
    return /quota|plan|limit reached/.test(text) ? "agent_quota" : "agent_rate_limited";
  if (/model.*(unavailable|not found|unsupported)|no such model|model_not_found|\b404\b/.test(text))
    return "agent_model_unavailable";
  if (/upgrade your plan|plan limit|credit.*(exhausted|不足)|billing/.test(text))
    return "agent_quota";
  return "agent_failed";
}

export async function runExternalAgent(
  service: ExternalAgentsService,
  deps: ExternalAgentRunHost,
  run: ChatRun,
  text: string,
  bot: Bot,
  images: readonly unknown[] = [],
) {
  const local = deps.local;
  const followUps = new AgentFollowUps();
  run.session = followUps.session as BotSession;
  const route = {
    botId: run.botId,
    conversationId: run.conversationId,
    ...(run.groupId ? { groupId: run.groupId } : {}),
    ...(run.threadId ? { threadId: run.threadId } : {}),
  };
  const signal = local ? AbortSignal.any([run.signal, local.shutdown.signal]) : run.signal;
  const context: ToolRunContext = {
    ...route,
    runId: run.runId,
    authorizedPerson: restrictRunMemory(new RunsRepo(deps.db), run.runId),
    messageId: run.messageId,
    cycleId: run.cycleId,
    taskId: run.taskId,
    signal,
    language: deps.language(),
    // The agent runs with the user's real HOME (its login lives there), not the Bot's home.
    ...(local ? { delegatedHome: local.deps.userHome } : {}),
    // A routine's agent turn uses the routine's folders, approval wait and clock, as a
    // Pi Bot run does; the approvals then pause that clock and notify under the routine's name.
    ...(run.routine
      ? {
          routineRunId: run.routine.id,
          routineSource: run.routine.source,
          routineName: run.routine.name,
          routineClock: run.routine.clock,
          routineApprovalWaitMs: run.routine.approvalWaitMs,
          routineWorkplace: run.routine.workplace,
        }
      : {}),
    // The run state a Pi Bot chat turn has (never armed: an agent turn starts no unattended
    // follow-through). Without it the tool gate treats the turn as one that cannot reach the
    // user and drops personal_todo, which the bridge offers as it does to ordinary Bots.
    todoRun: { armed: false, progress: new Set(), codeChanges: 0 },
    // Its audit rows (its own asks and the Pi Bot tools it calls) say an external agent did it.
    auditSource: "external_agent",
  };
  const publishActivity = (
    messageId: string,
    activity:
      | { phase: "waiting_model" }
      | { phase: "preparing_tool"; tool: string; characters: number }
      | { phase: "clear" },
  ) => {
    if (run.executionTaskId) return;
    deps.peer.emit("chat.activity", { ...route, runId: run.runId, messageId, ...activity });
  };
  const replies = new ChatReplies(
    deps.db,
    run,
    deps.peer,
    deps.redactor,
    (id) => {
      context.messageId = id;
    },
    publishActivity,
    !run.executionTaskId,
    run.executionTaskId
      ? undefined
      : (replying) => local?.deps.liveActivityReplying?.(run.runId, replying),
  );
  const files = local ? agentFileChanges(local, context) : undefined;
  const record = service.bots.get(bot.id);
  /** Permission requests of this turn and how Pi Bot answered them (the receipt's approvals). */
  const approvals = { asked: 0, allowed: 0, denied: 0 };
  // The changes pane's review request, and Pi Bot's summary once that review ended, are
  // Pi Bot's own work; neither reaches the agent.
  const reviewRequest = local?.reviews.takeRequest(bot.id);
  if (local && record && (reviewRequest || local.tasks.isContinuation(run.runId)))
    return runAgentReview({
      local,
      deps,
      run,
      bot,
      context,
      replies,
      route,
      ...(reviewRequest ? { review: reviewRequest } : {}),
    });
  const agentName = bot.name;
  const startedAt = Date.now();
  // Where a run's time went (maintainers 2026-11-15: agents felt slow in groups and the log had no
  // timing at all). Durations and a flag only; nothing of the prompt or reply.
  const timing: { prepareMs?: number; openMs?: number; firstOutputMs?: number } = {};
  const logTiming = (status: string) =>
    deps.logger.info(
      JSON.stringify({
        module: "external-agent",
        event: "timing",
        runId: run.runId,
        status,
        group: !!run.groupId,
        ...timing,
        totalMs: Date.now() - startedAt,
      }),
    );
  let translator: TurnTranslator | undefined;
  /** How this turn ended, for a Bot that handed it the work (redacted reply text). */
  let handback: import("../delegation/delegations.ts").DelegationOutcome | undefined;
  let watching = false;
  let budgeted = false;
  let processKey: { botId: string; conversationId: string } | undefined;
  let bridgeTurn: ReturnType<ExternalAgentsService["bridge"]["begin"]> | undefined;
  type AgentAudit = {
    isolation?: "sandbox" | "unisolated";
    actionKind?: string;
    mapped?: boolean;
    steps?: number;
    roots?: number;
    reasonCode?: string;
    decision?: "allow" | "deny";
    durationMs?: number;
    policySteps?: string[];
  };
  const audit = (
    kind:
      | "external_agent.started"
      | "external_agent.permission"
      | "external_agent.finished"
      | "policy.denied",
    summary: string,
    detail: AgentAudit,
  ) => {
    if (!local || !record) return;
    const { reasonCode, decision, durationMs, policySteps, ...facts } = detail;
    try {
      local.approvals.audit.append({
        botId: bot.id,
        runId: run.runId,
        kind,
        summary,
        detail: {
          toolName: "external_agent",
          externalAgent: { agentId: record.agentId, ...facts },
          ...(reasonCode ? { reasonCode: reasonCode.slice(0, 80) } : {}),
          ...(decision ? { decision } : {}),
          ...(durationMs !== undefined ? { durationMs } : {}),
          ...(policySteps?.length ? { policySteps } : {}),
        },
      });
    } catch {
      // The audit row is evidence, not the turn; its failure is logged without content.
      deps.logger.warn(`External agent audit failed run=${run.runId}`);
    }
  };
  try {
    signal.throwIfAborted();
    // An ACP adapter can resume owner memory in its transcript without passing through our tools.
    if (!local || !record || context.authorizedPerson) throw new AgentRunError("agent_unavailable");
    // Entry A (direct chat), maintainers 2026-11-14 a group plan step or assigned task (a run bound to
    // a group task in its thread), and a routine. Not yet: sub-tasks, Pi Bot skill
    // workflows, questions in a group without a task, and resuming a parked routine (an agent
    // turn never parks: its process holds the session, so its approvals simply wait).
    // A direct @mention in a group is a task too (group-send binds a direct task with no thread);
    // requiring a thread refused every one of them before launch (maintainers 2026-11-15).
    const groupStep = !!(run.groupId && run.taskId);
    const planStep = groupStep && !!run.threadId;
    if (run.groupId && !groupStep) throw new AgentRunError("agent_group_task_required");
    if (run.executionTaskId || run.workflow || run.routine?.resumeDecision || run.parking)
      throw new AgentRunError("agent_unavailable");
    // Attached images go to an agent that accepts them (promptCapabilities.image); any other
    // agent refuses the send instead of silently dropping them. Checked below once it started.
    const pictures = images.map((image) => ImagePartSchema.parse(image));
    const limits = local.execution.get({
      botId: bot.id,
      conversationId: run.conversationId,
    }).limits;
    local.budgets.begin(context, limits);
    budgeted = true;
    context.topicWorkplace = topicWorkplaceSnapshot(local, context);
    const place = await withWorkplaceErrors(async () => {
      // Per-step worktrees: as for a Pi Bot member, prepare gives a writing step its own
      // workspace (context.groupMemberWorktreeId), so the folder resolved next is that worktree
      // and it is the agent's cwd and only write root; Pi Bot merges it after the step's checks.
      // The prompt context prepare also builds is Pi Bot's own and is not sent to the agent.
      if (groupStep) {
        if (!local.collaboration) throw new AgentRunError("agent_unavailable");
        await local.collaboration.prepare(context, signal);
      }
      return resolveRunWorkplace(local, context, signal);
    });
    timing.prepareMs = Date.now() - startedAt;
    context.runWorkplace = { cwd: place.cwd, boundary: place.boundary };
    if (place.boundary.location && place.boundary.location.target !== "local")
      throw new AgentRunError("agent_unavailable");
    const writeRoots = place.boundary.writeRoots;
    if (!writeRoots.length) throw new AgentRunError("agent_folder_required");
    const isolation = service.isolation(record);
    if (isolation === "unconfirmed") throw new AgentRunError("agent_unconfirmed");
    if (isolation === "unavailable") throw new AgentRunError("agent_unavailable");
    // S4: the launch itself is a policy decision (Bot levels), audited either way.
    const launch = agentLaunchPolicy(runPermissions(local, context));
    const launchSteps = launch.explanation.map((step) => step.code);
    if (launch.decision === "deny") {
      audit("policy.denied", "External agent launch refused / 外部 Agent 启动被拒绝", {
        isolation: isolation === "unisolated" ? "unisolated" : "sandbox",
        reasonCode: launch.reason,
        decision: "deny",
        policySteps: launchSteps,
      });
      throw new AgentRunError("permission_denied");
    }
    local.retainRunContext(context);
    // The turn's changes are whatever happened in its folders, however the agent changed them.
    local.changes.turn.begin(context);
    watching = true;
    for (const root of writeRoots) await local.changes.turn.watchCommand(context, root, true);
    processKey = { botId: bot.id, conversationId: run.conversationId };
    const toolInputSession = {
      id: JSON.stringify(["external-agent-start", run.runId]),
      model:
        bot.modelProvider && bot.modelId
          ? { provider: bot.modelProvider, id: bot.modelId }
          : (new SettingsRepo(deps.db).get().defaultModel ?? undefined),
    };
    context.toolInputSession = toolInputSession;
    // Before the session opens: the agent may connect its `pibot` server while starting it.
    bridgeTurn = service.bridge.begin(processKey, {
      local,
      context,
      cwd: place.cwd,
      cardContext: service.delegations.from(run.runId),
    });
    audit("external_agent.started", "External agent started / 外部 Agent 开始", {
      isolation,
      roots: writeRoots.length,
      reasonCode: launch.reason,
      decision: "allow",
      policySteps: launchSteps,
    });
    // Starting can take a minute on Windows: say what is happening instead of a silent wait.
    if (!run.executionTaskId)
      deps.peer.emit("chat.activity", {
        ...route,
        runId: run.runId,
        messageId: context.messageId,
        phase: "executing_tool",
        tool: `agent_start:${agentName}`.slice(0, 200),
      });
    const opening = Date.now();
    const process = await service.openProcess(record, bot, {
      conversationId: run.conversationId,
      cwd: place.cwd,
      writeRoots,
      isolation,
      ...(groupStep && run.groupId ? { groupId: run.groupId } : {}),
      signal,
    });
    toolInputSession.id = JSON.stringify([
      "external-agent",
      bot.id,
      run.conversationId,
      process.sessionId,
    ]);
    timing.openMs = Date.now() - opening;
    if (pictures.length && !process.info.agentCapabilities?.promptCapabilities?.image)
      throw new AgentRunError("image_unsupported");
    // The program's own name for its startup warnings ("Codex"), not the Bot's name the user chose.
    const programName =
      record.agentId === "custom" ? record.custom?.name : agentDescriptor(record.agentId).name;
    const turn = new TurnTranslator(local, context, replies, programName, record.agentId);
    translator = turn;
    const permissionCalls = new TurnPermissionCalls(record.agentId);
    /** Results of commands Pi Bot ran for the agent, sent as the next prompts of this turn. */
    const agentNotes: string[] = [];
    /** Steps whose request Pi Bot refused or ran itself: a failure there is not the sandbox's. */
    const refusedSteps = new Set<string>();
    /** Refusals not explained otherwise, told to an agent that ended its turn over one. */
    const refusals: string[] = [];
    let refusalNotes = 0;
    /** A prompt of this turn is running in the agent. */
    let prompting = false;
    /** Pi Bot stopped that prompt itself to hand over a rerun's result: not the person's Stop. */
    let paused = false;
    const pause = () => {
      if (!prompting || signal.aborted) return false;
      if (!paused) {
        paused = true;
        // The same ACP stop as the person's; the rerun's note then goes as the next prompt.
        void process.connection
          .notify("session/cancel", { sessionId: process.sessionId }, AbortSignal.timeout(2_000))
          .catch(() => undefined);
      }
      return true;
    };
    // Windows runs agents unisolated: nothing refuses their commands, so there is nothing to rerun.
    const reruns =
      isolation === "sandbox" &&
      (local.deps.platform === "darwin" || local.deps.platform === "linux")
        ? new SandboxReruns(
            {
              commandBlock: (input) => process.connection.commandBlock(input),
              rerun: async (input, block, offering) =>
                bridgeTurn
                  ? bridgeTurn.runBlockedForAgent(
                      input,
                      block,
                      offering,
                      agentAllowances(
                        { id: record.agentId, custom: record.custom },
                        local.deps.platform,
                      ).network,
                    )
                  : { offered: false, noticed: false },
              pause,
              outcome: (id) => turn.takeOutcome(id),
              note: (text) => agentNotes.push(text),
              audit: (allowed, reasonCode) =>
                audit(
                  "external_agent.permission",
                  "External agent permission / 外部 Agent 请求权限",
                  {
                    actionKind: "execute",
                    mapped: true,
                    decision: allowed ? "allow" : "deny",
                    reasonCode,
                  },
                ),
              warn: (reason) =>
                deps.logger.warn(
                  JSON.stringify({
                    module: "external-agent",
                    event: "sandbox_rerun_failed",
                    runId: run.runId,
                    reason,
                  }),
                ),
              language: () => deps.language(),
            },
            permissionCalls,
            place.cwd,
            refusedSteps,
            record.agentId === "custom" ? [] : (agentDescriptor(record.agentId).quietDenials ?? []),
          )
        : undefined;
    process.turn = {
      update: (update) => {
        timing.firstOutputMs ??= Date.now() - startedAt;
        const call =
          update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update"
            ? update
            : undefined;
        // Its own step record (the browser step with its screenshot, the sent file) comes from
        // Pi Bot's tool gate; the agent's report of the same call would be a second, blank step.
        if (
          call &&
          permissionCalls.record(call) &&
          // Cursor names the tool only in a later update; a step already shown still ends.
          !turn.hasStep(call.toolCallId)
        ) {
          turn.markStep();
          return;
        }
        turn.update(update);
        if (call) reruns?.stepEnded(call);
      },
      malformedPermission: () => {
        approvals.asked++;
        approvals.denied++;
        audit("external_agent.permission", "External agent permission / 外部 Agent 请求权限", {
          actionKind: "other",
          mapped: false,
          decision: "deny",
          reasonCode: "authorization_failed",
        });
      },
      permission: (params, permissionSignal) => {
        /** This request already got its own note (Pi Bot ran or wrote for it, or explained). */
        let noted = false;
        let refusal: string | undefined;
        const tell = (text: string) => {
          noted = true;
          agentNotes.push(text);
        };
        return answerPermission(
          {
            local,
            context,
            agentName,
            cwd: place.cwd,
            unisolated: isolation === "unisolated",
            ...(record.agentId === "codex" ? { confirmReadOnlyCommand: true } : {}),
            // Work handed over by another Bot asks in the topic it came from.
            cardContext: service.delegations.from(run.runId),
            announcedCalls: permissionCalls,
            beforeWrite: files?.before,
            // What the process was launched with (agent-sessions relaunches when it changes).
            agentNetwork: agentAllowances(
              { id: record.agentId, custom: record.custom },
              local.deps.platform,
            ).network,
            runForAgent: async (input) => {
              const current = bridgeTurn;
              if (!current) return false;
              const outcome = await current.runForAgent(
                { command: input.command, cwd: input.cwd },
                input.domains.length > 0,
              );
              if (!outcome.allowed) return false;
              tell(ranForAgentNote(input, outcome.result, deps.language()));
              return true;
            },
            writeForAgent: async (input) => {
              const current = bridgeTurn;
              if (!current) return false;
              if (input.createOnly && (await lstat(input.path).then(Boolean, () => false))) {
                tell(existsForAgentNote(input.path, deps.language()));
                return false;
              }
              const outcome = await current.writeForAgent({
                path: input.path,
                content: input.content,
              });
              if (!outcome.allowed) {
                tell(writeRefusedForAgentNote(input.path, deps.language()));
                return false;
              }
              tell(
                wroteForAgentNote(
                  input.path,
                  Buffer.byteLength(input.content, "utf8"),
                  outcome.result,
                  deps.language(),
                ),
              );
              return !outcome.result.isError;
            },
            cannotChangeForAgent: (paths) => tell(outsideChangeNote(paths, deps.language())),
            audit: (decision, kind, mapped) => {
              // A call of Pi Bot's own tool is decided (and counted) by Pi Bot's gate in the bridge,
              // and so is a command or file Pi Bot ran or wrote for the agent.
              if (
                decision.reason !== PIBOT_BRIDGE_GATED &&
                decision.reason !== PIBOT_RAN_FOR_AGENT &&
                decision.reason !== PIBOT_RUN_REFUSED &&
                decision.reason !== PIBOT_WROTE_FOR_AGENT &&
                decision.reason !== PIBOT_WRITE_REFUSED
              ) {
                approvals.asked++;
                if (decision.allowed) approvals.allowed++;
                else approvals.denied++;
              }
              if (!decision.allowed) refusal = decision.reason;
              audit(
                "external_agent.permission",
                "External agent permission / 外部 Agent 请求权限",
                {
                  actionKind: kind,
                  mapped,
                  decision: decision.allowed ? "allow" : "deny",
                  reasonCode: decision.reason,
                },
              );
              if (decision.reason === EXTERNAL_AGENT_EXPLICIT_ALWAYS_REQUIRED)
                turn.permissionRefused({ ...params.toolCall, kind }, decision.reason);
            },
          },
          params,
          AbortSignal.any([permissionSignal, signal]),
        ).then((answer) => {
          const outcome: { outcome: string; optionId?: string } = answer.outcome;
          const chosen =
            outcome.outcome === "selected"
              ? params.options.find((option) => option.optionId === outcome.optionId)
              : undefined;
          if (!chosen?.kind.startsWith("allow")) {
            refusedSteps.add(params.toolCall.toolCallId);
            if (
              !noted &&
              refusal &&
              refusal !== "stopped" &&
              !signal.aborted &&
              !permissionSignal.aborted
            )
              refusals.push(requestRefusedNote(refusal, deps.language()));
          }
          return answer;
        });
      },
    };
    publishActivity(context.messageId, { phase: "waiting_model" });
    const brief =
      groupStep &&
      local.collaboration?.agentStepBrief &&
      (await local.collaboration.agentStepBrief(context, signal));
    const body = planStep
      ? `${brief ? `${brief}\n\n` : ""}${stepPrompt(text, deps.language())}`
      : brief
        ? `${brief}\n\n${text}`
        : run.routine
          ? routinePrompt(text, run.routine, deps.language())
          : text;
    // Agents spent steps trying to open a browser they could not reach (maintainers 2026-11-15). Fixed
    // texts (with or without the bridge), so the note never varies by turn.
    const note = OUTPUTS_NOTE[process.bridgeToken ? "bridge" : "none"][deps.language()];
    const selectedSkill = selectedSkillName(text);
    if (selectedSkill && !local.skills?.readReference) throw new AgentRunError("agent_unavailable");
    // A skill the message names but this Bot no longer has (renamed, disabled) costs the skill,
    // not the turn: the agent still gets the request, as Pi Bot's own Bots do.
    const skillText =
      selectedSkill && local.skills?.readReference
        ? await local.skills
            .readReference(bot.id, selectedSkill, run.groupId, deps.language(), signal)
            .catch((error: unknown) => {
              signal.throwIfAborted();
              deps.logger.warn(
                JSON.stringify({
                  module: "external-agents",
                  event: "skill_reference_unavailable",
                  botId: bot.id,
                  runId: run.runId,
                  reason: error instanceof Error ? error.message.slice(0, 64) : "unknown",
                }),
              );
              return "";
            })
        : "";
    // Consent is read at dispatch, not from the process's cached session preferences.
    const memoryText =
      service.bots.defaults(bot.id).preferences.shareUserMemory === true
        ? (local.memory.sharedUser?.(bot.id, signal) ?? "")
        : "";
    const connectionText = selectedSkill
      ? ""
      : selectedConnectionText(local, bot.id, run.groupId, text, deps.language(), signal);
    const promptText = [memoryText, skillText, connectionText, body, note]
      .filter(Boolean)
      .join("\n\n");
    const prompt = process.connection.request(
      "session/prompt",
      {
        sessionId: process.sessionId,
        prompt: [
          {
            type: "text",
            text: deps.redactor.redact(promptText),
          },
          ...pictures.map((image) => ({
            type: "image" as const,
            data: image.data,
            mimeType: image.mimeType,
          })),
        ],
      },
      // The prompt's own wait ends only through cancel below or the agent's answer.
      local.shutdown.signal,
    );
    const cancelled = new Promise<"cancelled">((resolve) => {
      if (signal.aborted) resolve("cancelled");
      else signal.addEventListener("abort", () => resolve("cancelled"), { once: true });
    });
    // Project rule: every long operation has a deadline. The turn may run as long as the topic's
    // execution limit; then it is cancelled like a stop and reported as the limit. A routine's
    // limit is its own clock (maximum duration, paused while an approval waits), which stops the
    // run like Stop and is reported by the routine as its time limit.
    const deadline = run.routine
      ? undefined
      : AbortSignal.timeout(Math.max(60, limits.activeSeconds) * 1000);
    const expired = new Promise<"expired">((resolve) =>
      deadline?.addEventListener("abort", () => resolve("expired"), { once: true }),
    );
    // Every prompt of this turn (the message, then each queued follow-up) stops the same way.
    const key = processKey;
    /** Every prompt's answer: tokens and cost add up over the message and its follow-ups. */
    const promptUsages: PromptUsage[] = [];
    const promptCosts: ReturnType<typeof agentCost>[] = [];
    const settle = async (pending: Promise<unknown>) => {
      prompting = true;
      let outcome = await Promise.race([pending, cancelled, expired]).finally(() => {
        prompting = false;
      });
      const pausedHere = paused;
      paused = false;
      if (outcome === "cancelled" || outcome === "expired") {
        const timedOut = outcome === "expired";
        // ACP stop: ask the agent to end the turn, then give it a bounded moment to answer.
        await process.connection
          .notify("session/cancel", { sessionId: process.sessionId }, AbortSignal.timeout(2_000))
          .catch(() => undefined);
        outcome = await Promise.race([
          pending.catch(() => "cancelled" as const),
          new Promise<"cancelled">((resolve) =>
            setTimeout(() => resolve("cancelled"), CANCEL_GRACE_MS),
          ),
        ]);
        if (outcome === "cancelled") await service.stopProcess(key);
        if (timedOut) {
          run.stopCause ??= { code: "timeout" };
          throw new AgentRunError("budget_exhausted");
        }
        throw signal.reason ?? new AgentRunError("aborted");
      }
      const result = promptResult.safeParse(outcome).data;
      // Codex ends its whole turn as cancelled when a request is refused; with no reason to
      // carry on, the run stopped as if the person had pressed Stop (2026-12-06: a protected-
      // location refusal ended the turn "stopped"). Agents that carry on by themselves already
      // saw the refusal, so nothing more is sent to them. Bounded so a refusal loop still ends.
      const refused = refusals.at(-1);
      refusals.length = 0;
      if (
        result?.stopReason === "cancelled" &&
        refused &&
        !agentNotes.length &&
        !signal.aborted &&
        refusalNotes < MAX_REFUSAL_NOTES
      ) {
        refusalNotes++;
        agentNotes.push(refused);
      }
      // Codex ends its turn as cancelled when its own request is refused. When Pi Bot refused it
      // because it ran the command itself, the result note goes next (loop below); only a
      // cancel nobody explained that way stops the run. A person's Stop is handled above.
      // Pi Bot's own pause for a rerun waits for that rerun's note (loop below), which always comes.
      if (
        result?.stopReason === "cancelled" &&
        (signal.aborted || (!agentNotes.length && !pausedHere))
      )
        throw new AgentRunError("aborted");
      promptUsages.push(result?.usage);
      promptCosts.push(agentCost(outcome));
      return result ?? { stopReason: "end_turn" as const };
    };
    let result = await settle(prompt);
    // ACP has no "add to the running turn": additions wait and go as the next prompts, in order.
    // What Pi Bot ran for the agent goes first: the agent saw only its own request refused and
    // needs the result to carry on.
    for (;;) {
      // A blocked command's card may still be open: its result is the agent's next prompt.
      await reruns?.settle();
      if (signal.aborted) throw signal.reason ?? new AgentRunError("aborted");
      const note = agentNotes.shift();
      const next = note === undefined ? followUps.take() : undefined;
      if (note === undefined && !next) break;
      if (next) replies.event({ type: "addition", id: next.id });
      replies.event({ type: "replyStart" });
      result = await settle(
        process.connection.request(
          "session/prompt",
          {
            sessionId: process.sessionId,
            prompt: next
              ? [
                  { type: "text" as const, text: deps.redactor.redact(next.text) },
                  ...(next.images ?? []),
                ]
              : [{ type: "text" as const, text: deps.redactor.redact(note ?? "") }],
          },
          local.shutdown.signal,
        ),
      );
    }
    // Later additions are refused (the user sends them as a new message) instead of waiting here.
    followUps.close();
    // The external process may stay alive for another topic turn. Snapshot the kernel/SRT
    // denials before translating the reply, then re-arm the monitor for that next turn.
    await process.connection
      .sandboxDenials()
      .then((items) =>
        publishAgentSandboxNotices(
          local,
          context,
          agentName,
          deps.language(),
          // A blocked command's own notice already shows these on its step.
          items.filter((item) => !reruns?.shownInChat(item)),
          record.agentId === "custom" ? [] : (agentDescriptor(record.agentId).quietDenials ?? []),
        ),
      )
      .catch(() => undefined);
    turn.finishOpen("done");
    replies.flush();
    // While the turn is still watched: its new deliverables become file cards on the reply.
    await attachCreatedFiles({
      local,
      context,
      roots: writeRoots,
      cwd: place.cwd,
      startedAt,
      signal,
      ...(bridgeTurn?.sent.size ? { skip: bridgeTurn.sent } : {}),
      // What it sent with send_file counts as reported too (and is not repeated as a card).
      reported: [...permissionCalls.written(place.cwd, refusedSteps), ...(bridgeTurn?.sent ?? [])],
    }).catch((error: unknown) =>
      deps.logger.warn(
        JSON.stringify({
          module: "external-agent",
          event: "outputs_not_attached",
          runId: run.runId,
          reason: error instanceof Error ? error.message.slice(0, 80) : "unknown",
        }),
      ),
    );
    await files?.finish();
    await local.changes.turn.finish(context);
    watching = false;
    local.changes.notify({
      conversationKey: context.groupId ? `group:${context.groupId}` : `dm:${context.botId}`,
      topicId: context.groupId ? context.threadId : context.conversationId,
    });
    const tokens = sumTokens(promptUsages);
    const cost = sumCost(promptCosts);
    const thoughts = turn.thoughtText();
    const usage = MessageSchema.shape.usage.parse({
      stopReason: result.stopReason === "end_turn" ? "stop" : result.stopReason,
      // The routine records this as the run's result and delivers it like a Pi Bot run's reply.
      ...(run.routine ? { finalReply: deps.redactor.redact(replies.content) } : {}),
      externalAgent: {
        agentId: record.agentId,
        name: agentName,
        steps: turn.counts.steps,
        commands: turn.counts.commands,
        edits: turn.counts.edits,
        durationMs: Date.now() - startedAt,
        approvals,
        ...(turn.plan.length ? { plan: turn.plan } : {}),
        ...(tokens ? { tokens } : {}),
        ...(cost ? { cost } : {}),
        // usage_update: the session's cost so far and the context window, exactly as reported.
        ...(turn.sessionCost ? { sessionCost: turn.sessionCost } : {}),
        ...(turn.contextUse ? { context: turn.contextUse } : {}),
        ...(thoughts ? { thoughts } : {}),
        ...(turn.details.length ? { stepDetails: turn.details } : {}),
        // What this agent did not report in this turn: the receipt says "not reported by <agent>"
        // instead of showing zero or nothing.
        notReported: [
          ...(tokens ? [] : ["tokens"]),
          ...(cost || turn.sessionCost ? [] : ["cost"]),
          ...(turn.reported.plan ? [] : ["plan"]),
          ...(turn.reported.thoughts ? [] : ["thoughts"]),
          ...(turn.reported.toolOutput || !turn.counts.steps ? [] : ["toolOutput"]),
          ...(turn.reported.locations || !turn.counts.steps ? [] : ["locations"]),
        ],
      },
    });
    let completed: (() => void) | undefined;
    const updates = transaction(deps.db, () => {
      const updates = replies.finish("done", usage);
      new RunsRepo(deps.db).finish(run.runId, "done", "stop");
      // A group step's result goes back to the coordinator like any member's: the same
      // completion (task state, delivery, the step's program checks, the coordinator's wake).
      if (groupStep)
        completed =
          local.collaboration?.completeRun?.(
            context,
            deps.redactor.redact(replies.content),
            "stop",
            turn.toolNames(),
          ) ?? undefined;
      return updates;
    });
    logTiming("done");
    audit("external_agent.finished", "External agent finished / 外部 Agent 完成", {
      reasonCode: result.stopReason,
      durationMs: Date.now() - startedAt,
      steps: turn.counts.steps,
    });
    replies.publishUpdates(updates);
    service.rememberAccountStatus(run.botId, "unknown");
    handback = { status: "done", reply: deps.redactor.redact(replies.runContent) };
    completed?.();
    deps.peer.emit("chat.done", {
      ...route,
      runId: run.runId,
      messageId: run.messageId,
      usage,
      stopReason: "stop",
    });
  } catch (error) {
    const aborted = run.aborted || signal.aborted;
    const code = errorCode(error, aborted);
    const providerKeyMissing = aborted ? undefined : missingProviderKey(error);
    // A provider key missing in the agent says nothing about its own sign-in.
    if (!providerKeyMissing && (code === "agent_auth_failed" || code === "agent_login_required"))
      service.rememberAccountStatus(run.botId, "login_required");
    else if (code === "agent_quota") service.rememberAccountStatus(run.botId, "quota");
    translator?.finishOpen(code === "aborted" ? "aborted" : "error");
    if (watching && local)
      await (async () => {
        await files?.finish();
        await local.changes.turn.finish(context);
        local.changes.notify({
          conversationKey: context.groupId ? `group:${context.groupId}` : `dm:${context.botId}`,
          topicId: context.groupId ? context.threadId : context.conversationId,
        });
      })().catch(() => {
        deps.logger.warn(`External agent changes not recorded run=${run.runId}`);
      });
    run.stopCause ??= { code: code === "aborted" ? "aborted" : "error" };
    run.controller.abort(run.stopCause);
    const updates = transaction(deps.db, () => {
      // The agent's (or its model provider's) own refusal, e.g. "this model is unavailable under
      // its terms": shown under the failure, redacted, account-masked and capped.
      // A missing provider key is explained in full by the provider's name alone.
      const detail =
        !providerKeyMissing && error instanceof AcpRemoteError && error.message
          ? auditText(maskAccount(error.message), deps.redactor, 300)
          : undefined;
      const updates = replies.finish(
        code === "aborted" ? "aborted" : "error",
        MessageSchema.shape.usage.parse({
          stopReason: code,
          ...(record
            ? {
                externalAgent: {
                  agentId: record.agentId,
                  name: agentName,
                  ...(detail ? { errorDetail: detail } : {}),
                  ...(providerKeyMissing ? { providerKeyMissing } : {}),
                  ...(translator?.details.length ? { stepDetails: translator.details } : {}),
                },
              }
            : {}),
        }),
        code,
      );
      new RunsRepo(deps.db).finish(
        run.runId,
        code === "aborted" ? "aborted" : "error",
        code === "aborted" ? "aborted" : "error",
        code,
      );
      return updates;
    });
    logTiming(code);
    handback = {
      status: code === "aborted" ? "aborted" : "error",
      reply: deps.redactor.redact(replies.runContent),
      code,
    };
    audit("external_agent.finished", "External agent stopped / 外部 Agent 停止", {
      reasonCode: code,
      durationMs: Date.now() - startedAt,
    });
    replies.publishUpdates(updates);
    deps.peer.emit("chat.error", {
      ...route,
      runId: run.runId,
      messageId: run.messageId,
      code,
      message: code,
    });
    if (code === "agent_failed" && processKey) {
      const tail = service.stderrTail(processKey);
      deps.logger.warn(
        JSON.stringify({
          module: "external-agents",
          event: "turn_failed",
          botId: bot.id,
          runId: run.runId,
          agentId: record?.agentId,
          errorName: error instanceof Error ? error.name : typeof error,
          // Agent stderr can name the account; masked and capped, never prompt text.
          stderr: tail ? maskAccount(deps.redactor.redact(tail)).slice(-600) : undefined,
        }),
      );
    }
  } finally {
    followUps.close();
    try {
      service.delegations.finish(run.runId, handback ?? { status: "error", reply: "" });
      // After the turn's changes were recorded; later calls with its token are refused.
      if (processKey && bridgeTurn) service.bridge.end(processKey, bridgeTurn);
      if (processKey) service.releaseProcess(processKey);
      if (budgeted) local?.budgets.end(context);
      replies.interruptAdditions();
    } finally {
      run.stopCause ??= { code: "completed" };
      run.controller.abort(run.stopCause);
      deps.finished(run);
    }
  }
}

/**
 * A Pi Bot app picked from the agent Bot's `/` menu means "use this connection", as it does for
 * Pi Bot's own Bots; the agent reaches it through the bridged connector tools. Only connections
 * this Bot may use are listed, and every call is still checked at dispatch.
 */
function selectedConnectionText(
  local: LocalService,
  botId: string,
  groupId: string | undefined,
  text: string,
  language: "zh" | "en",
  signal: AbortSignal,
): string {
  if (!text.startsWith("/")) return "";
  const typed = text.slice(1).toLowerCase();
  const command = local
    .connectionCommands(botId, groupId, false, signal)
    .filter(({ token }) => {
      const lower = token.toLowerCase();
      return (
        typed.startsWith(lower) &&
        (typed.length === lower.length || /^\s/u.test(typed.slice(lower.length)))
      );
    })
    .toSorted((a, b) => b.token.length - a.token.length)[0];
  if (!command) return "";
  const name = JSON.stringify(command.name);
  const id = JSON.stringify(command.id);
  return language === "zh"
    ? `用户指定使用 Pi Bot 的应用 ${name}。用 connector_discover（connectorId: ${id}）查看它的工具，再用 connector_call 调用。`
    : `The user selected the Pi Bot app ${name}. Use connector_discover (connectorId: ${id}) to see its tools, then connector_call.`;
}
