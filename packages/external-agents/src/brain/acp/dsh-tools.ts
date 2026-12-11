// DeepSeek Harness's ACP bridge reports every tool call as kind "other", titled with the tool's
// own name. Pi Bot judges permission requests, shows steps and lists changed files by kind, so
// its built-in tools get the kind they are, and their bare name ("bash", "read") gives way to the
// command or path in rawInput, as with OpenCode's empty titles. Any other name (MCP tools such as
// `mcp__pibot__…`, subagents) stays "other" with its title. `str_replace_editor` is left
// out: its `command` argument ("view", "create") is not a shell command and is judged as one.
import type { SessionUpdate, ToolKind } from "@pibot/acp-schemas";

const DSH_TOOL_KINDS: Readonly<Record<string, ToolKind>> = {
  bash: "execute",
  pwsh: "execute",
  write: "edit",
  edit: "edit",
  apply_patch: "edit",
  read: "read",
  read_image: "read",
  glob: "search",
  grep: "search",
  web_fetch: "fetch",
  web_search: "fetch",
};

/**
 * One DeepSeek Harness session's updates as Pi Bot reads them. Its shell tool reports a failed
 * command as `completed`, with the exit code only as the last line of its text (`[exit code: N]`,
 * dsh-tool-bash render.ts); Pi Bot reads a step's exit code from rawOutput, so a command the
 * sandbox refused would otherwise look like a success and never get its rerun card. Only the
 * session's own shell calls are read that way, so a file that happens to end in such a line is
 * not.
 */
export function dshUpdates() {
  const commands = new Set<string>();
  return (update: SessionUpdate): SessionUpdate => {
    if (update.sessionUpdate !== "tool_call" && update.sessionUpdate !== "tool_call_update")
      return update;
    const title = update.title ?? "";
    let mapped: SessionUpdate = update;
    if (Object.hasOwn(DSH_TOOL_KINDS, title)) {
      const kind = update.kind && update.kind !== "other" ? update.kind : DSH_TOOL_KINDS[title];
      if (kind === "execute") commands.add(update.toolCallId);
      mapped = { ...update, kind, title: "" };
    }
    if (mapped.sessionUpdate !== "tool_call_update" || !commands.has(mapped.toolCallId))
      return mapped;
    if (mapped.status === "completed" || mapped.status === "failed")
      commands.delete(mapped.toolCallId);
    const exitCode = mapped.rawOutput === undefined ? shellExitCode(mapped.content) : undefined;
    return exitCode === undefined ? mapped : { ...mapped, rawOutput: { exit_code: exitCode } };
  };
}

function shellExitCode(content: unknown): number | undefined {
  if (!Array.isArray(content)) return undefined;
  const last = content.at(-1) as { type?: unknown; content?: { type?: unknown; text?: unknown } };
  const text = last?.type === "content" && last.content?.type === "text" ? last.content.text : "";
  const match = typeof text === "string" ? /(?:^|\n)\[exit code: (-?\d+)\]\s*$/.exec(text) : null;
  return match ? Number(match[1]) : undefined;
}
