import type { SkillToolOffer } from "@pibot/skills-contract/full";
import { type SkillCliProgram, SkillProgramSetup } from "./SkillProgramSetup.tsx";
import { useSkillDetailRead } from "./use-skill-detail-read.ts";

/**
 * The program card under a failed chat step. npm / PyPI programs carry their install offer in the
 * step itself. A system program's copy-able commands are read from the skill details instead of
 * the step record, so older phones that validate step records strictly never see a new field.
 */
export function SkillProgramForStep({
  botId,
  skillId,
  groupId,
  skillName,
  program,
  offer,
}: {
  botId: string;
  skillId: string;
  groupId?: string;
  skillName: string;
  program: string;
  offer?: SkillToolOffer;
}) {
  const details = useSkillDetailRead(skillId, groupId, botId, 0, "resources", !offer);
  if (offer)
    return (
      <SkillProgramSetup
        compact
        botId={botId}
        skillName={skillName}
        program={{ name: program, status: "missing", offer }}
      />
    );
  // Showing "follow its official instructions" first and swapping in a command a moment later
  // reads as a change of advice; wait for the short lookup instead.
  if (details.loading) return null;
  // A failed lookup still leaves the re-check, so the card never ends in a dead end.
  const shown: SkillCliProgram = details.data?.cliPrograms?.find(
    (item) => item.name === program,
  ) ?? { name: program, status: "missing" };
  return <SkillProgramSetup compact botId={botId} skillName={skillName} program={shown} />;
}
