import type { CapabilityContext, SkillsPort } from "@pibot/brain/kit";
import { ImportedSkillCopiesRepo } from "../store/imported-skill-copies.ts";
import type { PluginsRepo } from "../store/index.ts";
import { importedPluginSkillList } from "./imported-plugin-skills.ts";

const MAX_ROWS = 2000;

/**
 * The 技能 tab lists a plugin package's skills beside the ones Bots already have. Only skills no Bot
 * or group holds a copy of are returned: a given skill is already a row of the skills catalog. A
 * copy the person deleted keeps its record (re-imports must not bring it back) but is in nobody's
 * list, so its skill is offered again; counting the record hid it from the tab for good.
 */
export function packageSkillReader(ctx: CapabilityContext, plugins: PluginsRepo) {
  const copies = new ImportedSkillCopiesRepo(ctx.db);
  return {
    async unassigned(installationIds: string[], signal: AbortSignal) {
      const items: {
        installationId: string;
        skill: { path: string; name: string; description: string } | null;
      }[] = [];
      for (const id of new Set(installationIds)) {
        if (items.length >= MAX_ROWS) break;
        const row = plugins.get(id);
        // The page asks with the list it last read; a package removed or replaced since then has
        // nothing to offer, which is not an error for the caller.
        if (row?.status !== "installed" || row.sourceKind !== "directory") continue;
        if (plugins.isApplication(id)) continue;
        let skills: Awaited<ReturnType<typeof importedPluginSkillList>>;
        try {
          skills = await importedPluginSkillList(ctx.dataDir, id, signal);
        } catch {
          signal.throwIfAborted();
          ctx.logger.warn(
            JSON.stringify({
              module: "plugins",
              event: "plugin_skill_list_unreadable",
              installationId: id,
            }),
          );
          // Still listed, so the person can open the package and remove it.
          items.push({ installationId: id, skill: null });
          continue;
        }
        const port = ctx.ports.get<SkillsPort>("imported-skills");
        const given = new Set(
          copies
            .copies(id)
            // Without the check (an older skills capability) a recorded copy is trusted, as before.
            .filter((copy) => port?.hasSkill?.(copy.skillId, copy.botId, copy.groupId) ?? true)
            .map((copy) => copy.path),
        );
        for (const skill of skills) {
          if (given.has(skill.path)) continue;
          items.push({ installationId: id, skill });
          if (items.length >= MAX_ROWS) break;
        }
      }
      return { items };
    },
    packageOf(skillId: string) {
      return { installationId: copies.installationOfSkill(skillId) ?? null };
    },
  };
}
