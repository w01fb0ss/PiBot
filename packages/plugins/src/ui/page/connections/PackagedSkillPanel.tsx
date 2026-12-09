import type { Bot } from "@pibot/plugins-contract/full";
import { useSettings } from "@pibot/renderer-kit";
import { type ReactNode, useState } from "react";
import { useConnectorAction } from "../../shell/remote.ts";
import { ConnectorFeedback } from "../ConnectorFeedback.tsx";
import { ConnectorPanel } from "../ConnectorPanel.tsx";
import styles from "./connections.module.css";
import { letterTone, monogram } from "./Faces.tsx";
import type { PackagedSkillRow } from "./packaged-skills.ts";
import { WhoCanUse } from "./WhoCanUse.tsx";

// Copying a large skill moves thousands of files; the catalog's own assign waits as long.
const COPY_TIMEOUT_MS = 30 * 60_000;

/**
 * The details of a skill a plugin package brought that nobody has yet: the same 谁能用 faces as
 * any skill, and each face gives that Bot this one skill only (owner 2026-12-06: one 「给 Bot 用」
 * gave all 20 skills of a package). Once a Bot has its copy it is an ordinary skill: switching
 * the face off turns that copy off, as the catalog does.
 */
export function PackagedSkillPanel({
  row,
  packageName,
  bots,
  packageActions,
  changed,
  close,
}: {
  row: PackagedSkillRow & { path: string };
  packageName: string;
  bots: Bot[];
  packageActions: ReactNode;
  changed(): void;
  close(): void;
}) {
  const { t } = useSettings();
  const action = useConnectorAction(changed);
  // The copy each Bot got here and whether it is on; the list row is gone once the first lands.
  const [copies, setCopies] = useState<ReadonlyMap<string, { skillId: string; on: boolean }>>(
    new Map(),
  );
  const isOn = (botId: string) => copies.get(botId)?.on === true;
  const setOne = async (
    peer: Parameters<Parameters<typeof action.run>[0]>[0],
    signal: AbortSignal,
    botId: string,
    on: boolean,
  ) => {
    const copy = copies.get(botId);
    if (copy) {
      await peer.call(
        "skills.catalogAssign",
        { skillId: copy.skillId, botId, enabled: on },
        { signal, timeoutMs: COPY_TIMEOUT_MS },
      );
      setCopies((current) => new Map(current).set(botId, { ...copy, on }));
      return;
    }
    if (!on) return;
    const { skillId } = await peer.call(
      "plugins.assignSkill",
      { installationId: row.installationId, path: row.path, botId },
      { signal, timeoutMs: COPY_TIMEOUT_MS },
    );
    setCopies((current) => new Map(current).set(botId, { skillId, on: true }));
  };
  const allOn = bots.length > 0 && bots.every((bot) => isOn(bot.id));
  return (
    <ConnectorPanel title={row.name} close={close} busy={action.busy}>
      <div className={styles.panelHead}>
        <span className={styles.icon} data-tone={letterTone(row.name)} aria-hidden="true">
          {monogram(row.name)}
        </span>
        <div>
          <small>
            {t("connections.tab.skills")} ·{" "}
            {t("connections.skill.fromPackage", { name: packageName })}
          </small>
        </div>
      </div>
      {row.description && <p className={styles.note}>{row.description}</p>}
      <WhoCanUse
        bots={bots}
        groups={[]}
        all={{
          on: allOn,
          disabled: action.disabled || bots.length === 0,
          toggle: (on) =>
            void action.run(async (peer, signal) => {
              for (const bot of bots)
                if (isOn(bot.id) !== on) await setOne(peer, signal, bot.id, on);
              return { ok: true as const };
            }, COPY_TIMEOUT_MS),
          note: t("connections.skill.allBotsNote"),
        }}
        isOn={(_kind, id) => isOn(id)}
        toggle={(_kind, botId) =>
          void action.run(async (peer, signal) => {
            await setOne(peer, signal, botId, !isOn(botId));
            return { ok: true as const };
          }, COPY_TIMEOUT_MS)
        }
        disabled={action.disabled}
      >
        <ConnectorFeedback loading={false} error={action.error} retry={changed} />
      </WhoCanUse>
      <p className={styles.note}>{t("connections.skill.note")}</p>
      {packageActions}
    </ConnectorPanel>
  );
}
