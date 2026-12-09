import type { Bot } from "@pibot/plugins-contract/full";
import { useRpc, useSettings } from "@pibot/renderer-kit";
import { Button } from "@pibot/ui";
import { useState } from "react";
import styles from "./connections.module.css";
import { FacePicker } from "./Faces.tsx";
import type { ImportedRuntimeSkill } from "./SkillImport.tsx";

/**
 * After a bring-over, skills land turned off and given to nobody, which nothing said before.
 * This line says so and offers the same pick-then-confirm step the connections get, with the main
 * Bot chosen; giving goes through `skills.catalogAssign` like the Skills tab's 「给 Bot 用」.
 */
export function BroughtSkills({ skills, bots }: { skills: ImportedRuntimeSkill[]; bots: Bot[] }) {
  const { t, language } = useSettings();
  const { peer } = useRpc();
  const [picking, setPicking] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [given, setGiven] = useState<{ names: string; count: number; failed: number }>();
  const [alsoOn, setAlsoOn] = useState<string[]>([]);
  if (!skills.length) return null;
  const live = bots.filter((bot) => !bot.archivedAt);
  const start = () => {
    const main = live.find((bot) => bot.isMain) ?? live[0];
    setChosen(main ? [main.id] : []);
    setPicking(true);
  };
  const give = async () => {
    if (!peer || busy || !chosen.length) return;
    setBusy(true);
    let failed = 0;
    const also = new Set<string>();
    for (const skill of skills)
      for (const botId of chosen) {
        try {
          const result = await peer.call(
            "skills.catalogAssign",
            { skillId: skill.skillId, botId, enabled: true },
            // A large skill package is copied file by file for a Bot that has no copy yet.
            { timeoutMs: 30 * 60_000 },
          );
          for (const name of result.alsoEnabled ?? []) also.add(name);
        } catch {
          // Counted and reported below; each skill can still be given from the Skills tab.
          failed += 1;
        }
      }
    const names = new Intl.ListFormat(language).format(
      live.filter((bot) => chosen.includes(bot.id)).map((bot) => bot.name),
    );
    const own = new Set(skills.map((skill) => skill.name.toLowerCase()));
    setAlsoOn([...also].filter((name) => !own.has(name.toLowerCase())));
    setGiven({ names, count: skills.length, failed });
    setPicking(false);
    setBusy(false);
  };
  return (
    <div role="status" className={styles.summaryCard}>
      {given ? (
        <>
          {given.failed < given.count * chosen.length && (
            <span>
              {t("connections.result.skillsGiven", { count: given.count, names: given.names })}
            </span>
          )}
          {alsoOn.length > 0 && (
            <span className={styles.note}>
              {t("skills.alsoEnabled", { names: alsoOn.join(", ") })}
            </span>
          )}
          {given.failed > 0 && (
            <span role="alert" className={styles.error}>
              {t("connections.result.skillsGiveFailed", { count: given.failed })}
            </span>
          )}
        </>
      ) : (
        <>
          <div className={styles.summaryRow}>
            <span>{t("connections.result.skillsOff", { count: skills.length })}</span>
            {!picking && (
              <Button variant="secondary" disabled={!peer || !live.length} onClick={start}>
                {t("connections.result.giveSkills")}
              </Button>
            )}
          </div>
          {picking && (
            <>
              <FacePicker
                bots={live}
                groups={[]}
                disabled={busy}
                isOn={(_kind, id) => chosen.includes(id)}
                toggle={(_kind, id) =>
                  setChosen((current) =>
                    current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
                  )
                }
              />
              <div className={styles.actions}>
                <Button
                  loading={busy}
                  disabled={busy || !chosen.length || !peer}
                  onClick={() => void give()}
                >
                  {t("connections.result.confirmGive")}
                </Button>
                <Button variant="secondary" disabled={busy} onClick={() => setPicking(false)}>
                  {t("common.cancel")}
                </Button>
                {!chosen.length && (
                  <span className={styles.note}>{t("connections.result.pickBotFirst")}</span>
                )}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
