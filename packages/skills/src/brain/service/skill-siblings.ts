import type { SkillCatalogRepo, SkillRecord } from "../../store/index.ts";
import { siblingSkillNames } from "./skill-read-note.ts";
import type { SkillService } from "./skill-service.ts";

/** Upper bounds: a family of skills (25 lark-* skills) fits; a reference loop or a huge web cannot. */
const MAX_ENABLED = 30;
const MAX_VISITED = 60;

/**
 * Skills often come as a family that points at each other with `../<name>/` ("first read
 * ../lark-shared/SKILL.md"). Giving one to a Bot also gives it the imported siblings it names,
 * transitively and bounded, so the method does not break on a sibling the Bot cannot read. Only
 * imported skills are turned on; a Bot's own or built-in skill of that name is left as it is.
 * `give` copies a catalog skill into the target store (the catalog assign path). Best effort: a
 * sibling that cannot be given is logged and skipped, never failing the skill the person chose.
 */
export async function enableSiblingSkills(
  target: SkillService,
  catalog: SkillCatalogRepo,
  start: SkillRecord,
  give: (skillId: string, signal: AbortSignal) => Promise<unknown>,
  parent: AbortSignal,
  /** Time for the whole walk; a copy already started still finishes in its own write queue. */
  budgetMs: number,
): Promise<string[]> {
  const signal = AbortSignal.any([parent, AbortSignal.timeout(budgetMs)]);
  const botId = start.botId;
  const seen = new Set([start.name.toLowerCase()]);
  const queue: SkillRecord[] = [start];
  const enabled: string[] = [];
  let visited = 0;
  // A stop or the time limit ends the walk with what is already on; the chosen skill stays given.
  while (queue.length && enabled.length < MAX_ENABLED && visited++ < MAX_VISITED) {
    if (signal.aborted) break;
    const record = queue.shift() as SkillRecord;
    let body: string;
    try {
      body = (await target.document(record, signal)).body;
    } catch {
      // An unreadable sibling has no references to follow; the chosen skill is already on.
      continue;
    }
    for (const name of siblingSkillNames(body, record.name)) {
      if (enabled.length >= MAX_ENABLED) break;
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const own = ownByName(target, botId, name);
      if (own) {
        if (own.enabled || own.source !== "imported" || own.builtinKey) continue;
        target.setEnabled(own.id, true);
        enabled.push(own.name);
        queue.push(own);
        continue;
      }
      const sourceId = catalog.importedByName(name, botId);
      if (!sourceId) continue;
      try {
        await give(sourceId, signal);
      } catch (error) {
        if (signal.aborted) break;
        target.deps.logger.warn(
          JSON.stringify({
            module: "skills",
            event: "sibling_skill_skipped",
            botId,
            reason: error instanceof Error ? error.message.slice(0, 80) : "unknown",
          }),
        );
        continue;
      }
      const copied = ownByName(target, botId, name);
      if (!copied?.enabled) continue;
      enabled.push(copied.name);
      queue.push(copied);
    }
  }
  return enabled;
}

function ownByName(target: SkillService, botId: string, name: string) {
  try {
    return target.repo.findByName(botId, name);
  } catch {
    // A folder name outside the skill-name rules cannot name one of this Bot's skills.
    return undefined;
  }
}
