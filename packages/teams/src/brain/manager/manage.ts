// The default Pi lists, creates, edits, archives and restores Bots and groups through the same
// services the person's own buttons use. Policy already decided the call (and showed the card);
// here every request is checked again against what Pi may never do.
import type { LocalToolResult } from "@pibot/agent";
import {
  type CapabilityContext,
  fallbackPersona,
  mainAcpCreationRun,
  type ToolRunContext,
} from "@pibot/brain/kit";
import type { Bot } from "@pibot/protocol";
import { RunsRepo, SettingsRepo } from "@pibot/storage";
import { piManagerTools } from "@pibot/teams-contract";
import { PiDispatchesRepo } from "../../store/pi-dispatches.ts";
import { managerFailure } from "./errors.ts";
import {
  allBots,
  allGroups,
  botName,
  findBot,
  findGroup,
  groupCoordinatorRequired,
  groupCreation,
  oneLine,
  parseModel,
  personaFollowsRole,
  say,
} from "./lookup.ts";

/** The active Bot with exactly this name (names are unique among active Bots). */
function activeBotNamed(ctx: CapabilityContext, name: string): Bot | undefined {
  const wanted = name.trim().toLowerCase();
  return allBots(ctx.db, false).find((bot) => bot.name.trim().toLowerCase() === wanted);
}

const refusal = (text: string): LocalToolResult => ({ text, isError: true });
const done = (text: string, summary: string): LocalToolResult => ({
  text,
  summary: summary.slice(0, 200),
});

type ModelRef = { provider: string; id: string };

/**
 * Which kind of model Pi named. bot_manage takes one `model` field; an image model makes an image
 * Bot and a video model becomes the video model of a chat Bot, so a model from settings_read's
 * image or video list never fails as an unknown chat model.
 */
async function modelKind(
  ctx: CapabilityContext,
  model: ModelRef,
  signal: AbortSignal | undefined,
): Promise<"chat" | "image" | "video" | undefined> {
  const same = (m: ModelRef) => m.provider === model.provider && m.id === model.id;
  const chat = await ctx.agent.listModels({ availableOnly: true });
  if (chat.some(same)) return "chat";
  const images =
    (await ctx.agent.listImageModels?.({
      availableOnly: true,
      signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(10_000)]),
    })) ?? [];
  if (images.some((m) => m.configured && m.modes.length > 0 && same(m))) return "image";
  const videos = ctx.local.models?.videoProviders() ?? [];
  if (videos.some((p) => p.id === model.provider && p.videoModels.some((v) => v.id === model.id)))
    return "video";
  return undefined;
}

const unknownModel = (language: ToolRunContext["language"]) =>
  refusal(
    say(
      language,
      "这个模型不在可用的对话、图片或视频模型里；先用 settings_read 查看可用模型",
      "That model is not among the available chat, image or video models; check settings_read first",
    ),
  );

type ManagedCode =
  | "bot_created"
  | "bot_updated"
  | "bot_archived"
  | "bot_restored"
  | "group_created"
  | "group_members_added"
  | "group_members_removed"
  | "group_archived"
  | "group_restored";

export function auditManaged(
  ctx: CapabilityContext,
  context: ToolRunContext,
  code: ManagedCode,
  target: string,
  extra: { fields?: string[]; groupId?: string; targetBotName?: string } = {},
) {
  // The change is already committed: a failed audit write is logged, never reported as a failed
  // change (owner report 2026-11-25: a created Bot was announced as "not created").
  try {
    appendManaged(ctx, context, code, target, extra);
  } catch (error) {
    ctx.logger.warn(
      JSON.stringify({
        module: "pi_manager",
        event: "audit_failed",
        code,
        reason: error instanceof Error ? error.name : typeof error,
      }),
    );
  }
}

function appendManaged(
  ctx: CapabilityContext,
  context: ToolRunContext,
  code: ManagedCode,
  target: string,
  extra: { fields?: string[]; groupId?: string; targetBotName?: string },
) {
  ctx.local.approvals.audit.append({
    botId: context.botId,
    runId: context.runId,
    kind: "pi.managed",
    summary: `Pi ${code.replace("_", " ")} / Pi 管理 Bot 和群组`,
    detail: {
      // The person approved it (card or Pi's own "always"); Pi carried it out.
      actor: "automatic",
      reasonCode: code,
      ...(mainAcpCreationRun(
        ctx.local,
        context,
        code === "bot_created" ? "bot_manage" : code === "group_created" ? "group_manage" : "",
        { action: "create" },
      )
        ? { source: "acp" }
        : {}),
      target: ctx.redactor.redact(target).slice(0, 200),
      ...(extra.fields?.length ? { fields: extra.fields } : {}),
      ...(extra.groupId ? { groupId: extra.groupId } : {}),
      ...(extra.targetBotName
        ? { targetBotName: ctx.redactor.redact(extra.targetBotName).slice(0, 200) }
        : {}),
      ...(context.conversationId ? { conversationId: context.conversationId } : {}),
    },
  });
}

export async function teamList(ctx: CapabilityContext, context: ToolRunContext, input: unknown) {
  const args = piManagerTools.team_list.schema.parse(input);
  const busy = new PiDispatchesRepo(ctx.db).busy();
  // Owner 2026-12-03: "archive the Bots unused for 3 days" needs when each Bot last worked.
  const runs = new RunsRepo(ctx.db);
  const lastRun = runs.lastRunByBot();
  const lastGroupRun = runs.lastRunByGroup();
  const language = context.language;
  const bots = allBots(ctx.db, args.includeArchived === true).map((bot) => ({
    id: bot.id,
    name: bot.name,
    ...(bot.isMain ? { you: true } : {}),
    kind: bot.kind === "agent" ? "external_agent" : bot.category,
    role: oneLine(bot.description ?? "", 160),
    model: bot.modelProvider && bot.modelId ? `${bot.modelProvider}/${bot.modelId}` : "default",
    state: bot.archivedAt ? "archived" : busy.bots.has(bot.id) ? "busy" : "idle",
    lastUsedAt: lastRun.get(bot.id) ?? null,
  }));
  const groups = allGroups(ctx.db, args.includeArchived === true).map((group) => ({
    id: group.id,
    name: group.name,
    coordinator: botName(ctx.db, group.coordinatorBotId),
    members: group.members.map((member) => botName(ctx.db, member.botId)),
    state: group.archivedAt
      ? "archived"
      : group.paused
        ? "paused"
        : busy.groups.has(group.id)
          ? "busy"
          : "idle",
    lastUsedAt: lastGroupRun.get(group.id) ?? null,
  }));
  const imageModels = args.includeImageModels
    ? ((await ctx.agent.listImageModels?.({ availableOnly: true, signal: context.signal })) ?? [])
        .filter((model) => model.configured)
        .slice(0, 200)
        .map(({ provider, id, name, modes }) => ({ provider, id, name, modes }))
    : undefined;
  return {
    text: JSON.stringify({ bots, groups, imageModels }),
    summary: say(
      language,
      `${bots.length} 个 Bot、${groups.length} 个群组`,
      `${bots.length} Bots, ${groups.length} groups`,
    ),
  };
}

/**
 * Acceptance 2026-11-25: Pi's card changed a Bot's role, but its persona (what it actually follows)
 * kept the old duties. A new role now rewrites the persona the way creating the Bot does: the Bot's
 * model drafts it, and the fixed template stands in when that model cannot.
 */
async function personaForRole(
  ctx: CapabilityContext,
  bot: Bot,
  role: string,
  language: "zh" | "en",
  parent?: AbortSignal,
) {
  const description = ctx.redactor.redact(role);
  const defaults = new SettingsRepo(ctx.db).get().defaultModel;
  const model =
    bot.modelProvider && bot.modelId
      ? { provider: bot.modelProvider, id: bot.modelId }
      : defaults
        ? { provider: defaults.provider, id: defaults.id }
        : undefined;
  if (model) {
    const signal = AbortSignal.any([
      ctx.local.shutdown.signal,
      AbortSignal.timeout(25_000),
      ...(parent ? [parent] : []),
    ]);
    try {
      await ctx.local.models?.credentials(model.provider);
      const persona = await ctx.agent.generatePersona({ description, language, model, signal });
      return ctx.redactor.redact(persona.systemPrompt);
    } catch (error) {
      // Same fallback as creating a Bot: a missing key or a failed draft still gets a persona.
      if (parent?.aborted || ctx.local.shutdown.signal.aborted) throw error;
      ctx.logger.warn(
        JSON.stringify({ module: "teams", reasonCode: "pi_persona_generation_failed" }),
      );
    }
  }
  return fallbackPersona(description, language).systemPrompt;
}

export async function botManage(
  ctx: CapabilityContext,
  context: ToolRunContext,
  input: unknown,
  signal?: AbortSignal,
): Promise<LocalToolResult> {
  const language = context.language;
  try {
    const a = piManagerTools.bot_manage.schema.parse(input);
    if (a.action === "create") {
      if (!a.name || !a.role)
        return refusal(say(language, "新建 Bot 需要 name 和 role", "create needs name and role"));
      const model = parseModel(a.model);
      if (a.model !== undefined && model === undefined)
        return refusal(
          say(
            language,
            "model 要写成「服务商/模型」或 default",
            'model must be "provider/model-id" or "default"',
          ),
        );
      // Idempotent: a retried or repeated request finds the Bot it already made, never a twin.
      const existing = activeBotNamed(ctx, a.name);
      if (existing?.isMain)
        return refusal(
          say(language, "这个名字和你自己重了，换一个名字", "That is your own name; pick another"),
        );
      if (existing)
        return done(
          say(
            language,
            `已经有一个叫「${existing.name}」的 Bot（id ${existing.id}），没有重复新建；要改它就用 update`,
            `A Bot named "${existing.name}" already exists (id ${existing.id}); nothing new was created. Use update to change it`,
          ),
          say(language, `${existing.name} 已存在`, `${existing.name} already exists`),
        );
      const kind = model ? await modelKind(ctx, model, signal) : "chat";
      if (!kind) return unknownModel(language);
      let bot: Bot;
      signal?.throwIfAborted();
      try {
        bot = await ctx.bots.create(
          kind === "image" && model
            ? // An image Bot draws with its image model and has no text persona.
              {
                name: a.name,
                description: a.role,
                category: "image",
                model,
                ...(a.color ? { avatarColor: a.color } : {}),
              }
            : {
                name: a.name,
                description: a.role,
                category: "chat",
                ...(a.persona ? { systemPrompt: a.persona } : {}),
                // A video model is the chat Bot's video model; it chats with the default model.
                ...(model && kind === "chat" ? { model } : {}),
                ...(model && kind === "video" ? { defaultVideoModel: model } : {}),
                ...(a.color ? { avatarColor: a.color } : {}),
              },
          signal,
        );
      } catch (error) {
        // Honest outcome: a failure after the Bot was committed (a notice, a follow-up write)
        // still means the Bot exists, and Pi must say so.
        const created = activeBotNamed(ctx, a.name);
        if (!created || created.isMain) throw error;
        bot = created;
      }
      auditManaged(ctx, context, "bot_created", bot.name);
      const note =
        kind === "image"
          ? say(
              language,
              `；这是图片 Bot，用 ${a.model} 生图${a.persona ? "，图片 Bot 不用人设，没有保存 persona" : ""}`,
              `; it is an image Bot drawing with ${a.model}${a.persona ? "; image Bots have no persona, so the persona was not saved" : ""}`,
            )
          : kind === "video"
            ? say(
                language,
                `；它用默认对话模型聊天，生成视频用 ${a.model}`,
                `; it chats with the default model and makes videos with ${a.model}`,
              )
            : "";
      return done(
        say(
          language,
          `已新建 Bot「${bot.name}」（id ${bot.id}）${note}`,
          `Created the Bot "${bot.name}" (id ${bot.id})${note}`,
        ),
        say(language, `新建了 ${bot.name}`, `Created ${bot.name}`),
      );
    }
    const bot = findBot(ctx.db, a.bot);
    if (!bot)
      return refusal(
        say(
          language,
          `找不到 Bot「${a.bot ?? ""}」；先用 team_list 看名字`,
          `No Bot "${a.bot ?? ""}"; use team_list for names`,
        ),
      );
    // Pi never changes itself: its permissions and persona are the person's own.
    if (bot.isMain)
      return refusal(
        say(language, "不能修改你自己（默认 Pi）", "You cannot change yourself (the default Pi)"),
      );
    if (a.action === "archive") {
      if (bot.archivedAt) return done(say(language, "它已经归档了", "Already archived"), bot.name);
      await ctx.bots.archive(bot.id);
      auditManaged(ctx, context, "bot_archived", bot.name);
      return done(
        say(
          language,
          `已归档「${bot.name}」：聊天和附件保留，30 天内可以在侧栏「已归档」里恢复，超过 30 天会自动清理`,
          `Archived "${bot.name}": its chats and attachments are kept; it can be restored from Archived in the sidebar within 30 days, after which it is cleaned up automatically`,
        ),
        say(language, `归档了 ${bot.name}`, `Archived ${bot.name}`),
      );
    }
    if (a.action === "restore") {
      if (!bot.archivedAt) return done(say(language, "它没有归档", "It is not archived"), bot.name);
      await ctx.bots.restore(bot.id);
      auditManaged(ctx, context, "bot_restored", bot.name);
      return done(
        say(language, `已恢复「${bot.name}」`, `Restored "${bot.name}"`),
        say(language, `恢复了 ${bot.name}`, `Restored ${bot.name}`),
      );
    }
    if (bot.archivedAt)
      return refusal(say(language, "它已归档；先恢复再改", "It is archived; restore it first"));
    const model = parseModel(a.model);
    if (a.model !== undefined && model === undefined)
      return refusal(
        say(
          language,
          "model 要写成「服务商/模型」或 default",
          'model must be "provider/model-id" or "default"',
        ),
      );
    if (bot.kind === "agent" && (a.persona !== undefined || a.model !== undefined))
      return refusal(
        say(
          language,
          "外部 Agent 用自己的程序和模型，只能改名字和角色",
          "External agents use their own program and model; only name and role can change",
        ),
      );
    let videoModel: ModelRef | undefined;
    if (model) {
      const kind = await modelKind(ctx, model, signal);
      if (!kind) return unknownModel(language);
      const image = bot.category === "image";
      if (kind === "video") {
        if (image)
          return refusal(
            say(
              language,
              "图片 Bot 不能生成视频；视频模型要设在对话 Bot 上",
              "Image Bots cannot make videos; set a video model on a chat Bot",
            ),
          );
        videoModel = model;
      } else if (image !== (kind === "image"))
        return refusal(
          image
            ? say(
                language,
                "这是图片 Bot，模型只能换成图片模型",
                "This is an image Bot; its model can only be another image model",
              )
            : say(
                language,
                "对话 Bot 不能换成图片模型；要生图就新建一个 Bot，model 填图片模型（同名的先归档）",
                "A chat Bot cannot switch to an image model; create a new Bot with the image model as model (archive the one with the same name first)",
              ),
        );
    } else if (model === null && bot.category === "image")
      return refusal(say(language, "图片 Bot 必须有图片模型", "An image Bot needs an image model"));
    const rolePersona =
      a.role !== undefined && personaFollowsRole(bot, a.role, a.persona)
        ? await personaForRole(ctx, bot, a.role, language, signal)
        : undefined;
    // Only these fields: permissions, policy levels and every other setting are not Pi's to change.
    const patch = {
      ...(a.name !== undefined ? { name: a.name } : {}),
      ...(a.role !== undefined ? { description: a.role } : {}),
      ...(a.persona !== undefined ? { systemPrompt: a.persona } : {}),
      ...(rolePersona !== undefined ? { systemPrompt: rolePersona } : {}),
      ...(videoModel
        ? { defaultVideoModel: videoModel }
        : model !== undefined
          ? { modelProvider: model?.provider ?? null, modelId: model?.id ?? null }
          : {}),
      ...(a.color !== undefined ? { avatarColor: a.color } : {}),
    };
    const fields = Object.keys(patch);
    if (!fields.length) return refusal(say(language, "没有要改的内容", "Nothing to change"));
    const updated = await ctx.bots.update({ botId: bot.id, ...patch });
    auditManaged(ctx, context, "bot_updated", updated.name, { fields });
    return done(
      say(
        language,
        `已修改「${updated.name}」：${fields.join("、")}`,
        `Updated "${updated.name}": ${fields.join(", ")}`,
      ),
      say(language, `修改了 ${updated.name}`, `Edited ${updated.name}`),
    );
  } catch (error) {
    return managerFailure(ctx, language, error, "bot_manage");
  }
}

export async function groupManage(
  ctx: CapabilityContext,
  context: ToolRunContext,
  input: unknown,
): Promise<LocalToolResult> {
  const language = context.language;
  const parsed = piManagerTools.group_manage.schema.safeParse(input);
  if (!parsed.success) return managerFailure(ctx, language, parsed.error, "group_manage");
  const a = parsed.data;
  const members = (refs: readonly string[] | undefined) => {
    const found = (refs ?? []).map((ref) => ({ ref, bot: findBot(ctx.db, ref) }));
    const unknown = found.filter((entry) => !entry.bot || entry.bot.archivedAt);
    return { bots: found.flatMap((entry) => (entry.bot ? [entry.bot] : [])), unknown };
  };
  try {
    if (a.action === "create") {
      const { members, unknown, coordinator, coordinatorNotMember } = groupCreation(
        ctx.db,
        a.members,
        a.coordinator,
      );
      if (unknown.length)
        return refusal(
          say(
            language,
            `找不到或已归档：${unknown.join("、")}`,
            `Not found or archived: ${unknown.join(", ")}`,
          ),
        );
      if (!a.name || members.length < 2)
        return refusal(
          say(
            language,
            "建群需要群名和至少两个成员",
            "Create needs a name and at least two members",
          ),
        );
      if (coordinatorNotMember)
        return refusal(
          say(language, "协调者必须是成员之一", "The coordinator must be one of the members"),
        );
      if (!coordinator) return refusal(groupCoordinatorRequired(language));
      const botIds = members.map((bot) => bot.id);
      const sameGroup = (group: { name: string; members: { botId: string }[] }) =>
        group.name.trim().toLowerCase() === a.name?.trim().toLowerCase() &&
        group.members.length === botIds.length &&
        group.members.every((member) => botIds.includes(member.botId));
      // Idempotent: the same group (name and members) asked for again is the one already made.
      const existing = allGroups(ctx.db, false).find(sameGroup);
      if (existing)
        return done(
          say(
            language,
            `已经有这个群「${existing.name}」（id ${existing.id}），成员相同，没有重复新建`,
            `The group "${existing.name}" (id ${existing.id}) already exists with these members; nothing new was created`,
          ),
          say(language, `${existing.name} 已存在`, `${existing.name} already exists`),
        );
      let group: { id: string; name: string };
      context.signal.throwIfAborted();
      try {
        group = ctx.groups.create({
          name: a.name,
          botIds,
          coordinatorBotId: coordinator.id,
          ...(a.rules ? { announcement: a.rules } : {}),
        });
      } catch (error) {
        // A failure after the group was committed still means it exists; say so honestly.
        const created = allGroups(ctx.db, false).find(sameGroup);
        if (!created) throw error;
        group = created;
      }
      auditManaged(ctx, context, "group_created", group.name, { groupId: group.id });
      return done(
        say(
          language,
          `已建群「${group.name}」（id ${group.id}），由 ${coordinator.name} 统筹`,
          `Created the group "${group.name}" (id ${group.id}), coordinated by ${coordinator.name}`,
        ),
        say(language, `建了群 ${group.name}`, `Created ${group.name}`),
      );
    }
    const group = findGroup(ctx.db, a.group);
    if (!group)
      return refusal(
        say(
          language,
          `找不到群组「${a.group ?? ""}」；先用 team_list 看名字`,
          `No group "${a.group ?? ""}"; use team_list for names`,
        ),
      );
    if (a.action === "archive" || a.action === "restore") {
      const archive = a.action === "archive";
      if (!!group.archivedAt === archive)
        return done(say(language, "不需要改", "Nothing to change"), group.name);
      if (archive) await ctx.groups.archive(group.id);
      else await ctx.groups.restore(group.id);
      auditManaged(ctx, context, archive ? "group_archived" : "group_restored", group.name, {
        groupId: group.id,
      });
      return done(
        archive
          ? say(language, `已归档群组「${group.name}」`, `Archived the group "${group.name}"`)
          : say(language, `已恢复群组「${group.name}」`, `Restored the group "${group.name}"`),
        archive
          ? say(language, `归档了 ${group.name}`, `Archived ${group.name}`)
          : say(language, `恢复了 ${group.name}`, `Restored ${group.name}`),
      );
    }
    if (group.archivedAt)
      return refusal(
        say(language, "群组已归档；先恢复再改", "The group is archived; restore it first"),
      );
    const { bots, unknown } = members(a.members);
    if (!bots.length || unknown.length)
      return refusal(
        say(
          language,
          `找不到或已归档：${unknown.map((entry) => entry.ref).join("、") || "—"}`,
          `Not found or archived: ${unknown.map((entry) => entry.ref).join(", ") || "—"}`,
        ),
      );
    if (bots.some((bot) => bot.isMain))
      return refusal(
        say(
          language,
          "你自己的群成员身份由用户来改",
          "Only the person changes your own group membership",
        ),
      );
    const add = a.action === "add_members";
    const changed: string[] = [];
    for (const bot of bots) {
      const member = group.members.some((entry) => entry.botId === bot.id);
      if (add === member) continue;
      if (add) await ctx.groups.addMember(group.id, bot.id);
      else await ctx.groups.removeMember(group.id, bot.id);
      changed.push(bot.name);
    }
    if (changed.length)
      auditManaged(
        ctx,
        context,
        add ? "group_members_added" : "group_members_removed",
        group.name,
        {
          groupId: group.id,
          targetBotName: changed.join(", "),
        },
      );
    return done(
      changed.length
        ? say(
            language,
            `${add ? "已加入" : "已移出"}：${changed.join("、")}`,
            `${add ? "Added" : "Removed"}: ${changed.join(", ")}`,
          )
        : say(language, "成员没有变化", "Members unchanged"),
      say(language, `调整了 ${group.name} 的成员`, `Changed ${group.name}'s members`),
    );
  } catch (error) {
    return managerFailure(ctx, language, error, "group_manage");
  }
}
