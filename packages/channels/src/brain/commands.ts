import type { ChannelTarget } from "@pibot/channels-contract";
import { z } from "zod";
import type { ChannelKernelPort } from "./context.ts";

const BotRow = z.object({
  id: z.string(),
  kind: z.string().optional(),
  category: z.string().optional(),
  archivedAt: z.string().nullish(),
});
const GroupRow = z.object({
  coordinatorBotId: z.string(),
  members: z.array(z.object({ botId: z.string() })),
});
const SkillRow = z.object({
  id: z.string(),
  botId: z.string(),
  name: z.string(),
  description: z.string(),
  enabled: z.boolean(),
});
const ConnectorPage = z.object({
  items: z.array(z.object({ id: z.string(), token: z.string(), name: z.string() })),
  nextCursor: z.string().nullable(),
});
const Command = z.object({ name: z.string(), description: z.string() });
const AgentOptions = z.object({ commands: z.array(Command).default([]) });
const PAGE = 50;

/**
 * Resolve the same sources as the desktop composer, never model-generated suggestions.
 * The caller has already checked the sender's access to the target. ACP options without
 * a topic are the Bot's last observed commands; with a topic they are session-specific.
 */
export async function listBotCommands(
  kernel: ChannelKernelPort,
  target: ChannelTarget,
  signal: AbortSignal,
  conversationId?: string,
): Promise<z.infer<typeof Command>[]> {
  const context = { deviceId: "channels", signal };
  const call = (method: string, params: unknown) => kernel.dispatch(method, params, context);
  const groupId = target.kind === "group" ? target.groupId : undefined;
  const group = groupId ? GroupRow.parse(await call("groups.get", { groupId })) : undefined;
  const ids = group
    ? [...new Set([group.coordinatorBotId, ...group.members.map((m) => m.botId)])]
    : target.kind === "bot"
      ? [target.botId]
      : [];
  const bots = new Map<string, z.infer<typeof BotRow>>();
  let before: string | undefined;
  while (bots.size < ids.length) {
    const rows = z.array(BotRow).parse(await call("bots.list", { limit: 200, before }));
    for (const bot of rows) if (ids.includes(bot.id)) bots.set(bot.id, bot);
    const next = rows.at(-1)?.id;
    if (!next || next === before || rows.length < 200) break;
    before = next;
  }
  const commands: z.infer<typeof Command>[] = [];
  const connectorIds = new Set<string>();
  for (const id of ids) {
    const bot = bots.get(id);
    if (!bot || bot.archivedAt || bot.category === "image") continue;
    // The group composer excludes external agents from its skills/connection menu. In a direct
    // chat the agent's own commands come first, so a same-name Pi Bot entry yields to them.
    if (bot.kind === "agent") {
      if (groupId) continue;
      const options = AgentOptions.parse(
        await call("externalAgents.sessionOptions", {
          botId: id,
          ...(conversationId ? { conversationId } : {}),
        }),
      );
      commands.push(...options.commands);
    }
    let before: string | undefined;
    for (;;) {
      const skills = z.array(SkillRow).parse(
        await call("skills.list", {
          botId: id,
          groupId,
          effective: true,
          enabled: true,
          builtin: false,
          limit: PAGE,
          before,
        }),
      );
      commands.push(
        ...skills
          .filter((s) => s.botId === id && s.enabled)
          .map((s) => ({ name: s.name, description: s.description })),
      );
      const next = skills.at(-1)?.id;
      if (!next || next === before || skills.length < PAGE) break;
      before = next;
    }
    let cursor: string | undefined;
    for (;;) {
      const result = ConnectorPage.parse(
        await call("connections.commands", { botId: id, groupId, limit: PAGE, cursor }),
      );
      for (const item of result.items) {
        if (connectorIds.has(item.id)) continue;
        connectorIds.add(item.id);
        commands.push({ name: item.token, description: item.name });
      }
      if (!result.nextCursor || result.nextCursor === cursor) break;
      cursor = result.nextCursor;
    }
  }
  const seen = new Set<string>(["switch", "pi", "help", "start", "帮助"]);
  return commands.filter(({ name }) => {
    const key = name.toLowerCase();
    if (!name || /[\s/\p{Cc}\p{Cf}]/u.test(name) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
