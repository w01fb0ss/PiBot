// An external agent's own command that its sandbox refused while it ran. The sandbox is fixed at
// launch, so nothing the person allows can let the agent's terminal past it; Pi Bot can tell only
// afterwards, from the sandbox's own reports and the command's output, that this is why it failed
// (a command whose reach Pi Bot sees before it runs goes through `runForAgent` instead). As for
// its own Bots (owner 2026-12-05), Pi Bot then shows the block and offers to run that exact command
// once outside the sandbox itself, after the person's card, and hands the result to the agent.
import { resolve } from "node:path";
import type { SessionUpdate } from "@pibot/acp-schemas";
import {
  type AgentCommandOutcome,
  isSharedTempItem,
  type SandboxBlock,
  type SandboxBlockItem,
} from "@pibot/execution";
import type { TurnPermissionCalls } from "./permission-bridge.ts";

type CallUpdate = Extract<SessionUpdate, { sessionUpdate: "tool_call" | "tool_call_update" }>;

/** Some agents report neither a failed status nor an exit code; their output still says so. */
const REFUSED_OUTPUT =
  /operation not permitted|permission denied|read-only file system|\bEPERM\b|\bEACCES\b|MachPortRendezvousServer|mach_port_rendezvous\.cc|Failed to create [^\n]{0,300}Singleton(?:Socket|Lock)|Trace\/BPT trap|(?:exited with|killed by|terminated with|received|signal[:\s]+['"]?)\s*SIGTRAP\b/i;
/** A turn that keeps failing new commands must not keep starting checks. */
const MAX_CHECKS = 32;
const NOTE_RESULT_CHARS = 8_000;

export interface RerunOutcome {
  /** A card could be offered (policy, platform, strict sandbox and protected locations allow). */
  offered: boolean;
  /** The chat already shows the block on the agent's step. */
  noticed: boolean;
  /** The rerun left the sandbox; otherwise it only had the refused writes opened. */
  outside?: boolean;
  /** The rerun stayed in Pi Bot's sandbox, reaching only the websites the command names. */
  network?: boolean;
  outcome?:
    | { allowed: true; result: { text: string; isError?: boolean } }
    | { allowed: false; reason: string };
}

export interface SandboxRerunPorts {
  /** The agent session's sandbox: what it refused that this command needed. */
  commandBlock(input: AgentCommandOutcome): Promise<SandboxBlock | undefined>;
  /**
   * Pi Bot's own rerun of the command, card first (the bridge turn's queue). `offering` runs once
   * Pi Bot will run it, before the card is answered.
   */
  rerun(
    input: { command: string; cwd: string; stepId: string },
    block: SandboxBlock,
    offering: () => void,
  ): Promise<RerunOutcome>;
  /**
   * Stops the agent's running turn so it waits for Pi Bot's result instead of working on from
   * the failure; false when no turn of the agent is running.
   */
  pause(): boolean;
  /** What the ended step printed and its exit code, as the agent reported them. */
  outcome(toolCallId: string): { output: string; exitCode?: number };
  /** The result goes to the agent as the next prompt of this turn. */
  note(text: string): void;
  audit(allowed: boolean, reasonCode: string): void;
  warn(reason: string): void;
  language(): "zh" | "en";
}

const itemKey = (item: SandboxBlockItem) => `${item.kind}\0${item.rule}`;

export class SandboxReruns {
  private readonly pending = new Set<Promise<void>>();
  /** Commands already offered this turn: the agent retrying one does not stack cards. */
  private readonly offered = new Set<string>();
  /** Blocks the chat already shows, so the turn's closing notices do not repeat them. */
  private readonly shown = new Set<string>();
  private checks = 0;

  constructor(
    private readonly ports: SandboxRerunPorts,
    private readonly calls: TurnPermissionCalls,
    /** The session folder: a command's relative folder is resolved against it. */
    private readonly cwd: string,
    /** Steps whose request Pi Bot refused (or ran itself): their failure is not the sandbox's. */
    private readonly refused: ReadonlySet<string>,
    /**
     * Home-relative folders the agent itself reads at every prompt and works without (Antigravity
     * lists ~/.gemini). Their refusal says nothing about the command, and as a protected read it
     * would keep every block from being offered a rerun.
     */
    quietFolders: readonly string[],
  ) {
    this.quiet = new Set(quietFolders.map((path) => `~/${path}`));
  }
  private readonly quiet: ReadonlySet<string>;

  stepEnded(update: CallUpdate) {
    if (update.status !== "completed" && update.status !== "failed") return;
    const id = update.toolCallId;
    const { output, exitCode } = this.ports.outcome(id);
    const call = this.calls.get(id);
    const command = call?.facts.command;
    if (!call?.executes || !command || this.refused.has(id)) return;
    const failed =
      update.status === "failed" ||
      (exitCode !== undefined && exitCode !== 0) ||
      REFUSED_OUTPUT.test(output);
    if (!failed || this.checks >= MAX_CHECKS) return;
    const cwd = resolve(this.cwd, call.facts.cwd ?? ".");
    const key = `${cwd}\0${command}`;
    if (this.offered.has(key)) return;
    // Taken while it is checked, so the agent retrying the same command does not stack a card.
    this.offered.add(key);
    this.checks++;
    const work: Promise<void> = this.check(id, command, cwd, output, exitCode, key)
      .catch((error: unknown) =>
        this.ports.warn(error instanceof Error ? error.name.slice(0, 64) : "unknown"),
      )
      .finally(() => this.pending.delete(work));
    this.pending.add(work);
  }

  /** Every check of this turn has finished (its card answered), so its result can go out. */
  async settle() {
    while (this.pending.size) await Promise.allSettled([...this.pending]);
  }

  shownInChat(item: SandboxBlockItem) {
    return this.shown.has(itemKey(item));
  }

  private async check(
    id: string,
    command: string,
    cwd: string,
    output: string,
    exitCode: number | undefined,
    key: string,
  ) {
    // The agent only saw its command fail and would work on from that (Mac retest 2026-12-06:
    // Codex redid an edit Pi Bot's run had already made, and the second run's failure arrived
    // after its final answer). So its turn is stopped while Pi Bot runs the command, and the
    // result is its next prompt; a paused agent must always hear how that ended.
    let paused = false;
    let told = false;
    const tell = (text: string) => {
      told = true;
      this.ports.note(text);
    };
    try {
      const found = await this.ports.commandBlock({
        command,
        cwd,
        output,
        failed: true,
        ...(exitCode !== undefined ? { exitCode } : {}),
      });
      const items = (found?.items ?? []).filter(
        (item) => !(item.kind === "protected_read" && this.quiet.has(item.target)),
      );
      const block: SandboxBlock = { kinds: [...new Set(items.map((item) => item.kind))], items };
      const result = items.length
        ? await this.ports.rerun({ command, cwd, stepId: `acp-${id}`.slice(0, 200) }, block, () => {
            paused = this.ports.pause() || paused;
          })
        : undefined;
      if (result?.noticed) for (const item of items) this.shown.add(itemKey(item));
      // Nothing was offered: a later failure of the same command is checked again.
      if (!result?.offered || !result.outcome) {
        this.offered.delete(key);
        return;
      }
      const allowed = result.outcome.allowed;
      // The reason codes stay visible on the records page (audit-quiet.ts excludes them by name).
      this.ports.audit(allowed, allowed ? "pibot_reran_blocked_command" : "pibot_rerun_refused");
      if (result.outcome.allowed)
        tell(
          rerunNote(
            command,
            block,
            result.network === true ? "network" : result.outside === true ? "outside" : "writes",
            result.outcome.result,
            paused,
            this.ports.language(),
          ),
        );
    } finally {
      if (paused && !told) tell(notRerunNote(command, this.ports.language()));
    }
  }
}

/** The blocked things as the agent should read them: fixed words, the target as recorded. */
function blockedText(block: SandboxBlock, language: "zh" | "en") {
  const words: Record<string, readonly [string, string]> = {
    outside_workplace_write: ["写入", "writing"],
    network: ["联网", "network access to"],
    local_service: ["连接本机服务", "connecting to the local service"],
    system_service: ["使用系统服务", "using the system service"],
    credential_read: ["读取登录信息", "reading the login in"],
  };
  const named = block.items.filter((item) => item.kind !== "other").slice(0, 4);
  if (!named.length)
    return block.items.some(isSharedTempItem)
      ? language === "zh"
        ? "访问 $TMPDIR 以外的系统临时文件夹"
        : "accessing a system temp folder outside $TMPDIR"
      : language === "zh"
        ? "一项沙箱规则"
        : "a sandbox rule";
  return named
    .map((item) => {
      if (item.rule === "mach_register")
        return language === "zh"
          ? "注册系统进程间通信端口（Electron / Chromium 等需要）"
          : "registering a Mach IPC port (required by Electron / Chromium)";
      const [zh, en] = words[item.kind] ?? ["访问", "access to"];
      return `${language === "zh" ? zh : en} ${item.target}`.slice(0, 300);
    })
    .join(language === "zh" ? "、" : ", ");
}

const shownCommand = (command: string) =>
  command.length > 2_000 ? `${command.slice(0, 2_000)}…` : command;

/** The agent's turn was stopped for Pi Bot's run, which then did not happen. */
function notRerunNote(command: string, language: "zh" | "en") {
  return language === "zh"
    ? `[Pi Bot] 你刚才运行的命令被沙箱拦下了，你自己的终端放不开这个限制。Pi Bot 为此暂停了你上一轮，准备替你运行它，但没有获准（或没能运行），所以这条命令没有执行。不要再自己运行它；换一种不需要它的做法接着做，做不到就告诉用户需要什么、为什么。\n命令：${shownCommand(command)}`
    : `[Pi Bot] The command you just ran was blocked by the sandbox, which your own terminal cannot get past. Pi Bot paused your last turn to run it for you, but that was not allowed (or could not run), so the command was not carried out. Do not run it again yourself; carry on another way that does not need it, or tell the user what you need and why.\nCommand: ${shownCommand(command)}`;
}

function rerunNote(
  command: string,
  block: SandboxBlock,
  route: "outside" | "writes" | "network",
  result: { text: string; isError?: boolean },
  paused: boolean,
  language: "zh" | "en",
) {
  const output =
    result.text.length > NOTE_RESULT_CHARS
      ? `${result.text.slice(0, NOTE_RESULT_CHARS)}\n…`
      : result.text;
  const shown = shownCommand(command);
  const why = paused
    ? language === "zh"
      ? "Pi Bot 为此暂停了你上一轮，免得你在结果出来前接着做。"
      : "Pi Bot paused your last turn for this, so you would not carry on before the result."
    : "";
  const blocked = blockedText(block, language);
  // Only the person's writes were opened, never the system temp folder: a tool that puts its temp
  // file there (macOS diff on a pipe) fails again, and the agent can avoid it.
  const temp =
    route === "writes" && block.items.some(isSharedTempItem)
      ? language === "zh"
        ? "\n$TMPDIR 以外的临时文件夹（/tmp 等）不会放开：临时文件写在 $TMPDIR 里面；要比较内容时，先把它写到 $TMPDIR 下的文件，再比较两个普通文件（不要用 diff - 或 diff <(…)）。"
        : "\nTemp folders outside $TMPDIR (/tmp and the like) are not opened: keep temp files inside $TMPDIR; to compare content, write it to a file under $TMPDIR first and compare two plain files (not diff - or diff <(…))."
      : "";
  return language === "zh"
    ? `[Pi Bot] 你刚才运行的命令被沙箱拦下了（${blocked}），你自己的终端放不开这个限制。经 Pi Bot 放行后，Pi Bot 已${route === "outside" ? "在沙箱外" : route === "network" ? "在它自己的沙箱里只放开命令里的网站" : "放开被拦的写入位置"}替你运行了一次${result.isError ? "，但没有成功" : ""}。${why}不要再自己运行这条命令，按下面的结果继续。${temp}\n命令：${shown}\n结果：\n${output}`
    : `[Pi Bot] The command you just ran was blocked by the sandbox (${blocked}), which your own terminal cannot get past. Pi Bot allowed it and ran it once for you ${route === "outside" ? "outside the sandbox" : route === "network" ? "in its own sandbox, reaching only the websites the command names" : "with the blocked write locations opened"}${result.isError ? ", but it did not succeed" : ""}.${why ? ` ${why}` : ""} Do not run this command again yourself; continue from this result.${temp}\nCommand: ${shown}\nResult:\n${output}`;
}
