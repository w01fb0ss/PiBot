import { createHash } from "node:crypto";
import { join } from "node:path";
import {
  type BuiltinMethodsPort,
  type CapabilityContext,
  requireGroupMember,
} from "@pibot/brain/kit";
import { RpcError, RpcErrorCodes } from "@pibot/skills-contract/full";
import { AuditRepo, BackgroundTaskHealthRepo } from "@pibot/storage";
import { SkillCatalogRepo, type SkillRecord } from "../../store/index.ts";
import { SharedSkillPackages } from "./shared-packages.ts";
import { declaredSkillBins, skillProgramNames } from "./skill-cli.ts";
import { SkillRuntimeService } from "./skill-runtime.ts";
import { SkillService } from "./skill-service.ts";
import { type SkillToolAudit, SkillToolService } from "./skill-tools.ts";

const MAX_PROGRAM_CACHE = 1000;
const MAX_USAGE_SCAN = 2000;

/**
 * One private store and an LRU of group stores. Group writes never reach the private store; for
 * reading in a run see `effectiveFor`.
 */
export class SkillServices {
  readonly skills: SkillService;
  readonly packages: SharedSkillPackages;
  /** One store of prepared runtimes for every skill of this Bot, groups included. */
  readonly runtime: SkillRuntimeService;
  /** Command-line programs Pi Bot installed for skills, shared by every Bot and group. */
  readonly tools: SkillToolService;
  private readonly groups = new Map<string, SkillService>();
  /** Program names per skill row version, so a command does not reread unchanged SKILL.md files. */
  private readonly programCache = new Map<string, readonly string[]>();
  private readonly writes = new Map<
    string,
    { identity: string; promise: Promise<unknown>; settled: boolean }
  >();
  constructor(private readonly ctx: CapabilityContext) {
    this.packages = new SharedSkillPackages(ctx.dataDir, ctx.db, ctx.logger);
    this.runtime = new SkillRuntimeService({
      dataDir: ctx.dataDir,
      platform: process.platform,
      arch: process.arch,
      proxy: ctx.local.deps.proxy,
      redact: (text) => ctx.redactor.redact(text),
      emit: (target, status, progress) =>
        ctx.peer.emit("skills.runtimeProgress", {
          ...(target.groupId ? { groupId: target.groupId } : {}),
          skillId: target.skillId,
          state: status.state,
          runtime: status.runtime,
          ...progress,
        }),
      local: ctx.local,
      logger: ctx.logger,
      // Audited through the same repository as every other skill change: preparing a runtime runs
      // third-party code, so it has to be explainable after the fact.
      audit: (input): void => {
        new AuditRepo(ctx.db, ctx.redactor).append({
          botId: input.botId,
          kind: "skill.runtime.prepared",
          summary:
            input.result === "approved"
              ? "Approved skill runtime installation without isolation / 已确认在无隔离的情况下安装技能运行环境"
              : "Skill runtime prepared / 技能运行环境",
          detail: {
            target: input.skillName.slice(0, 200),
            ...(input.groupId ? { groupId: input.groupId } : {}),
            skillRuntime: {
              skillId: input.skillId,
              runtime: input.runtime,
              packages: input.packages,
              result: input.result,
              ...(input.planHash ? { planHash: input.planHash } : {}),
              ...(input.mirror ? { mirror: true } : {}),
              ...(input.reasonCode ? { reasonCode: input.reasonCode } : {}),
            },
          },
        });
        // Repeated failed preparations (no uv, an install error) were only in the log;
        // a streak lets the inbox say it once instead of nobody noticing it for days.
        const health = new BackgroundTaskHealthRepo(ctx.db, () =>
          ctx.peer.emit("inbox.changed", {}),
        );
        if (input.result === "failed")
          health.fail("skill_runtime", input.skillId, input.reasonCode ?? "install_failed");
        else if (input.result === "ready") health.recover("skill_runtime", input.skillId);
      },
    });
    this.tools = new SkillToolService({
      dataDir: ctx.dataDir,
      platform: process.platform,
      uv: this.runtime.uv,
      proxy: ctx.local.deps.proxy,
      local: ctx.local,
      logger: ctx.logger,
      audit: (input) => SkillServices.auditTool(ctx, input),
    });
    this.skills = new SkillService({
      packages: this.packages,
      ...ctx,
      tools: this.tools,
      roleSkillLabels: (botId, name, description) =>
        ctx.ports
          ?.get<BuiltinMethodsPort>("builtin-methods")
          ?.skillLabels?.(botId, undefined, name, description),
      builtinMethods: (botId, language) =>
        ctx.ports
          ?.get<BuiltinMethodsPort>("builtin-methods")
          ?.methods(botId, undefined, language) ?? [],
    });
  }
  /**
   * The skills a member actually uses in a group. Groups made from templates
   * copied every member's skills into the member's own store only, so members ran with none.
   * A member now uses the skills this group set for it and, until the group sets any (even a
   * disabled one, or an edited, disabled or deleted built-in method), its own Bot
   * skills — read-only from here; group imports and edits still go to the group store. One
   * indexed single-row lookup per call, no model turn and no file read.
   */
  effectiveFor(botId: string, groupId?: string): SkillService {
    if (!groupId) return this.skills;
    const group = this.skillsFor(groupId);
    group.activeBot(botId);
    return group.builtins.repo.hasOwn(botId) ? group : this.skills;
  }
  skillsFor(groupId?: string): SkillService {
    if (!groupId) return this.skills;
    requireGroupMember(this.ctx, groupId);
    let skills = this.groups.get(groupId);
    if (!skills) {
      if (this.groups.size >= 32) {
        for (const [id, entry] of this.groups) {
          if (!entry.canRelease) continue;
          entry.imports.dispose();
          entry.uploads.dispose();
          this.groups.delete(id);
          break;
        }
        if (this.groups.size >= 32) throw new RpcError(RpcErrorCodes.busy, "group_skills_busy");
      }
      skills = new SkillService(
        {
          ...this.ctx,
          dataDir: join(this.ctx.dataDir, "groups", groupId),
          packages: this.packages,
          tools: this.tools,
          roleSkillLabels: (botId, name, description) =>
            this.ctx.ports
              ?.get<BuiltinMethodsPort>("builtin-methods")
              ?.skillLabels?.(botId, groupId, name, description),
          builtinMethods: (botId, language) =>
            this.ctx.ports
              ?.get<BuiltinMethodsPort>("builtin-methods")
              ?.methods(botId, groupId, language) ?? [],
        },
        groupId,
        // The background sync normally installed them already; a group created since has not.
        (botId) =>
          (skills as SkillService).builtins.installAll(
            botId,
            AbortSignal.any([this.ctx.local.shutdown.signal, AbortSignal.timeout(25_000)]),
          ),
      );
    }
    this.groups.delete(groupId);
    this.groups.set(groupId, skills);
    return skills;
  }
  private static auditTool(ctx: CapabilityContext, input: SkillToolAudit) {
    const summary = {
      requested: "Offered to install a program a skill needs / 提议安装技能需要的程序",
      approved: "Approved installing a program for a skill / 已确认为技能安装程序",
      declined: "Declined installing a program for a skill / 未安装技能需要的程序",
      installed: "Installed a program for a skill / 已为技能安装程序",
      failed: "Program installation failed / 程序安装失败",
      removed: "Removed a program Pi Bot installed / 已移除 Pi Bot 安装的程序",
    }[input.result];
    new AuditRepo(ctx.db, ctx.redactor).append({
      botId: input.botId,
      kind: "skill.tool.installed",
      summary,
      detail: {
        target: input.skillName.slice(0, 200),
        // Only a click on this computer's card plans, confirms or removes a program (ACP is
        // refused); the offer and the install itself are Pi Bot's own work.
        actor: ["approved", "declined", "removed"].includes(input.result) ? "user" : "system",
        skillTool: {
          program: input.program,
          manager: input.manager,
          package: input.package,
          ...(input.version ? { version: input.version } : {}),
          source: input.source,
          result: input.result,
          ...(input.reasonCode ? { reasonCode: input.reasonCode.slice(0, 64) } : {}),
        },
      },
    });
  }
  /** Program names a skill uses: its declared list, else the commands its text shows running. */
  async skillPrograms(
    service: SkillService,
    record: SkillRecord,
    signal: AbortSignal,
  ): Promise<readonly string[]> {
    const key = `${service.groupId ?? ""}:${record.id}:${record.updatedAt}`;
    const cached = this.programCache.get(key);
    if (cached) return cached;
    const { document, text } = await service.documentWithText(record, signal);
    const declared = declaredSkillBins(text);
    const names = declared.length ? declared : skillProgramNames(document.body);
    this.programCache.set(key, names);
    while (this.programCache.size > MAX_PROGRAM_CACHE) {
      const oldest = this.programCache.keys().next().value;
      if (oldest === undefined) break;
      this.programCache.delete(oldest);
    }
    return names;
  }
  /**
   * Programs Pi Bot installed that this Bot's enabled skills use, for its command PATH. With no
   * installed program (the usual case) no skill file is read at all.
   */
  async commandToolIds(
    botId: string,
    groupId: string | undefined,
    signal: AbortSignal,
  ): Promise<string[]> {
    if (!(await this.tools.list()).length) return [];
    const service = this.effectiveFor(botId, groupId);
    const programs = new Set<string>();
    for (const record of service.repo.enabledForPrompt(botId).slice(0, 100)) {
      signal.throwIfAborted();
      try {
        for (const name of await this.skillPrograms(service, record, signal)) programs.add(name);
      } catch {
        signal.throwIfAborted();
        // An unreadable or concurrently removed skill names no program for this command.
      }
    }
    return this.tools.toolIds(programs);
  }
  /**
   * Every program any saved skill (any Bot, any group, on or off) uses. Undefined when a skill
   * could not be read: a program is only offered for removal when nothing could still need it.
   */
  async usedPrograms(signal: AbortSignal): Promise<Set<string> | undefined> {
    const used = new Set<string>();
    const copies = new SkillCatalogRepo(this.ctx.db).liveCopies(MAX_USAGE_SCAN + 1);
    if (copies.length > MAX_USAGE_SCAN) return undefined;
    for (const copy of copies) {
      signal.throwIfAborted();
      try {
        const service = this.skillsFor(copy.groupId ?? undefined);
        const record = service.repo.get(copy.id);
        if (!record) continue;
        for (const name of await this.skillPrograms(service, record, signal)) used.add(name);
      } catch {
        signal.throwIfAborted();
        return undefined;
      }
    }
    return used;
  }
  /**
   * Keeps an interactive write's result for safe timeout reconciliation. The digest binds a
   * request id to one exact method/scope/payload without retaining skill text or contract data.
   */
  idempotentWrite<T>(
    requestId: string,
    input: unknown,
    signal: AbortSignal,
    action: (queueSignal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const identity = createHash("sha256").update(JSON.stringify(input)).digest("hex");
    const existing = this.writes.get(requestId);
    if (existing) {
      if (existing.identity !== identity)
        throw new RpcError(RpcErrorCodes.invalidParams, "skill_request_mismatch");
      return existing.promise.catch((error) => {
        // A retry that arrived after the first caller timed out may replace only a write that was
        // cancelled before entering SkillService's serialized section.
        if (error instanceof DOMException && error.name === "AbortError" && !signal.aborted)
          return this.idempotentWrite(requestId, input, signal, action);
        throw error;
      }) as Promise<T>;
    }
    if (this.writes.size >= 256) {
      for (const [id, receipt] of this.writes) {
        if (!receipt.settled) continue;
        this.writes.delete(id);
        if (this.writes.size < 256) break;
      }
      if (this.writes.size >= 256) throw new RpcError(RpcErrorCodes.busy, "skill_requests_busy");
    }
    const receipt = { identity, promise: Promise.resolve() as Promise<unknown>, settled: false };
    const promise = action(signal).then(
      (result) => {
        receipt.settled = true;
        return result;
      },
      (error) => {
        if (this.writes.get(requestId) === receipt) this.writes.delete(requestId);
        throw error;
      },
    );
    receipt.promise = promise;
    this.writes.set(requestId, receipt);
    return promise;
  }
  async stop() {
    const services = [this.skills, ...this.groups.values()];
    for (const service of services) {
      service.imports.dispose();
      service.uploads.dispose();
    }
    await Promise.all(services.map((service) => service.settled()));
    this.writes.clear();
    this.groups.clear();
  }
}
