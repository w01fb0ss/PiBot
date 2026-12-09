import { abortable } from "@pibot/brain/orchestration-kit";
import { type Bot, type Group, GroupQuickStartsSchema, RpcError } from "@pibot/protocol-base";
import { BotsRepo, SettingsRepo } from "@pibot/storage";
import type { GroupService } from "./group-service.ts";

const MAX_ANNOUNCEMENT_CHARS = 1200;
const MAX_DESCRIPTION_CHARS = 200;
const MAX_PROMPT_CHARS = 120;
const MAX_CONTEXT_CHARS = 4000;

function memberKey(group: Pick<Group, "coordinatorBotId" | "members">): string {
  const ids = group.members
    .map((member) => member.botId)
    .slice()
    .sort();
  return `${group.coordinatorBotId}:${ids.join(",")}`;
}

function buildStarterContext(group: Group, bots: readonly Bot[], language: "zh" | "en"): string {
  const zh = language === "zh";
  const lines: string[] = [
    zh ? `群名称：${group.name.trim()}` : `Group name: ${group.name.trim()}`,
  ];
  const announcement = group.announcement.trim().slice(0, MAX_ANNOUNCEMENT_CHARS);
  if (announcement)
    lines.push(zh ? `群公告：${announcement}` : `Group announcement: ${announcement}`);
  lines.push(zh ? "成员列表：" : "Members:");
  for (const bot of bots) {
    const roleTag = bot.id === group.coordinatorBotId ? (zh ? "（统筹）" : " (coordinator)") : "";
    const description = (bot.description ?? "").trim().slice(0, MAX_DESCRIPTION_CHARS);
    const header = description
      ? `- ${bot.name.trim()}${roleTag}: ${description}`
      : `- ${bot.name.trim()}${roleTag}`;
    lines.push(header);
    const prompts = (bot.quickPrompts ?? [])
      .map((entry) => entry.trim().slice(0, MAX_PROMPT_CHARS))
      .filter(Boolean)
      .slice(0, 3);
    if (prompts.length) {
      lines.push(
        zh ? `  常用提示：${prompts.join("；")}` : `  Quick prompts: ${prompts.join("; ")}`,
      );
    }
  }
  return lines.join("\n").slice(0, MAX_CONTEXT_CHARS);
}

/**
 * Generates and stores three starter suggestions for user-built groups via a single bounded
 * auxiliary model call outside any chat session. Built-in template groups keep their template
 * quickStarts and never trigger model generation here.
 */
export class GroupStartersService {
  private readonly active = new Map<
    string,
    { controller: AbortController; revision: number; promise: Promise<void> }
  >();
  private readonly revisions = new Map<string, number>();
  /** Tracks lazy open-time attempts per (group, members, language, model) so failures do not loop. */
  private readonly lazyAttempted = new Map<string, string>();

  constructor(private readonly service: GroupService) {}

  schedule(groupId: string, reason: "created" | "members"): void {
    if (this.service.signal.aborted || !this.service.deps.agent.generateGroupStarters) return;
    if (this.service.groups.quickStartsSource(groupId) === "template") return;
    const group = this.service.groups.get(groupId);
    if (!group || group.archivedAt) return;
    const candidate = this.resolveCandidateModel(group);
    if (!candidate) return;
    this.lazyAttempted.delete(groupId);
    this.start(group, candidate, reason);
  }

  ensure(groupId: string): { status: "ready" | "generating" | "skipped" } {
    const group = this.service.groups.get(groupId);
    if (!group) throw new RpcError(-32602, "Unknown group");
    if (group.quickStarts?.length) return { status: "ready" };
    if (
      group.archivedAt ||
      this.service.signal.aborted ||
      !this.service.deps.agent.generateGroupStarters ||
      this.service.groups.quickStartsSource(groupId) === "template"
    )
      return { status: "skipped" };
    if (this.active.has(groupId)) return { status: "generating" };
    const candidate = this.resolveCandidateModel(group);
    if (!candidate) return { status: "skipped" };
    const language = this.service.deps.chat.currentLanguage();
    const attemptKey = `${memberKey(group)}|${language}|${candidate.provider}:${candidate.id}`;
    if (this.lazyAttempted.get(groupId) === attemptKey) return { status: "skipped" };
    this.lazyAttempted.set(groupId, attemptKey);
    this.start(group, candidate, "lazy");
    return { status: "generating" };
  }

  cancel(groupId: string): void {
    const running = this.active.get(groupId);
    if (running) {
      running.controller.abort();
      this.active.delete(groupId);
    }
    this.revisions.delete(groupId);
    this.lazyAttempted.delete(groupId);
  }

  async stop(): Promise<void> {
    const pending: Promise<void>[] = [];
    for (const { controller, promise } of this.active.values()) {
      controller.abort();
      pending.push(promise);
    }
    this.active.clear();
    this.revisions.clear();
    this.lazyAttempted.clear();
    await Promise.allSettled(pending);
  }

  private resolveCandidateModel(group: Group): { provider: string; id: string } | undefined {
    const coordinator = new BotsRepo(this.service.deps.db).get(group.coordinatorBotId);
    if (
      coordinator &&
      !coordinator.archivedAt &&
      coordinator.category !== "image" &&
      coordinator.kind !== "agent" &&
      coordinator.modelProvider &&
      coordinator.modelId
    )
      return { provider: coordinator.modelProvider, id: coordinator.modelId };
    const settings = new SettingsRepo(this.service.deps.db).get();
    const fallback = settings.defaultModel ?? settings.auxiliaryModel;
    return fallback ? { provider: fallback.provider, id: fallback.id } : undefined;
  }

  private start(
    group: Group,
    candidate: { provider: string; id: string },
    reason: "created" | "members" | "lazy",
  ): void {
    const previous = this.active.get(group.id);
    if (previous) previous.controller.abort();
    const revision = (this.revisions.get(group.id) ?? 0) + 1;
    this.revisions.set(group.id, revision);
    const controller = new AbortController();
    const signal = AbortSignal.any([this.service.signal, controller.signal]);
    const language = this.service.deps.chat.currentLanguage();
    const expectedMembers = memberKey(group);
    const promise = this.run(group, candidate, language, expectedMembers, revision, reason, signal)
      .catch(() => {
        // Errors are already logged inside run(); keep any previously saved starters intact.
      })
      .finally(() => {
        if (this.active.get(group.id)?.revision === revision) this.active.delete(group.id);
      });
    this.active.set(group.id, { controller, revision, promise });
  }

  private async run(
    group: Group,
    candidate: { provider: string; id: string },
    language: "zh" | "en",
    expectedMembers: string,
    revision: number,
    reason: "created" | "members" | "lazy",
    signal: AbortSignal,
  ): Promise<void> {
    const generate = this.service.deps.agent.generateGroupStarters;
    if (!generate) return;
    try {
      const available = await abortable(
        this.service.deps.agent.listModels({ availableOnly: true }),
        signal,
      );
      const model = available.find(
        (entry) => entry.provider === candidate.provider && entry.id === candidate.id,
      );
      if (!model) return;
      await abortable(this.service.deps.requireCredentials(model.provider), signal);
      signal.throwIfAborted();
      const botsRepo = new BotsRepo(this.service.deps.db);
      const bots = group.members.flatMap(({ botId }) => {
        const bot = botsRepo.get(botId);
        return bot && !bot.archivedAt ? [bot] : [];
      });
      const context = this.service.deps.redactor.redact(buildStarterContext(group, bots, language));
      const generated = await abortable(generate({ context, language, model, signal }), signal);
      signal.throwIfAborted();
      if (this.revisions.get(group.id) !== revision) return;
      const latest = this.service.groups.get(group.id);
      if (
        !latest ||
        latest.archivedAt ||
        memberKey(latest) !== expectedMembers ||
        this.service.groups.quickStartsSource(group.id) === "template"
      )
        return;
      const cleaned = GroupQuickStartsSchema.parse(
        generated.map((item) => this.service.deps.redactor.redact(item).trim()),
      );
      if (cleaned.length !== 3 || new Set(cleaned).size !== 3) return;
      this.service.groups.setQuickStarts(group.id, cleaned, "generated");
      this.service.changed(group.id, "updated");
    } catch {
      if (signal.aborted || this.service.signal.aborted) return;
      this.service.deps.logger.warn(
        JSON.stringify({
          module: "groups",
          event: "starters_generation_failed",
          groupId: group.id,
          reason,
        }),
      );
    }
  }
}
