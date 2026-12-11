import { pickLocalized } from "@pibot/i18n";
import type { PluginSummary } from "@pibot/plugins-contract/full";
import { type Peer, useSettings } from "@pibot/renderer-kit";
import { Icon, IconTile } from "@pibot/ui";
import { useCallback } from "react";
import { useConnectorRead } from "../../shell/remote.ts";
import { ConnectorFeedback } from "../ConnectorFeedback.tsx";
import styles from "./connections.module.css";
import { localText } from "./local-text.ts";

/**
 * In a skill's details: the plugin package the skill was copied from, with the package's own
 * actions. The skills list has no package rows of its own, so this is where a package whose skills
 * were all given out is still managed or removed.
 */
export function SkillPackage({
  skillId,
  summaryOf,
  manage,
  remove,
}: {
  skillId: string;
  summaryOf(installationId: string): PluginSummary | undefined;
  manage(installationId: string): void;
  remove(summary: PluginSummary): void;
}) {
  const read = useConnectorRead(
    useCallback(
      (peer: Peer, signal: AbortSignal) =>
        peer.call("plugins.skillPackage", { skillId }, { signal }),
      [skillId],
    ),
  );
  if (read.error)
    return <ConnectorFeedback loading={false} error={read.error} retry={read.refresh} />;
  const installationId = read.value?.installationId;
  const summary = installationId ? summaryOf(installationId) : undefined;
  if (!summary) return null;
  return <PackageActions summary={summary} manage={manage} remove={remove} />;
}

/** Which package a skill belongs to, with 管理插件包 and 删除插件包. */
export function PackageActions({
  summary,
  manage,
  remove,
}: {
  summary: PluginSummary;
  manage(installationId: string): void;
  remove(summary: PluginSummary): void;
}) {
  const { t, language } = useSettings();
  const name = localText(pickLocalized(summary.name, language), language);
  return (
    <section className={styles.block}>
      <h3 className={styles.blockTitle} data-mark="violet">
        <span>{t("connections.skill.fromPackage", { name })}</span>
      </h3>
      <div className={styles.softCard}>
        <button
          type="button"
          className={`${styles.tileRow} ${styles.tileAction}`}
          onClick={() => manage(summary.installationId)}
        >
          <IconTile icon="puzzle" tone="violet" size="lg" />
          <span className={styles.tileText}>
            <b>{t("connections.skill.managePackage")}</b>
            <small>{name}</small>
          </span>
          <Icon name="chevronRight" size={16} className={styles.tileChevron} />
        </button>
        <button
          type="button"
          className={`${styles.tileRow} ${styles.tileAction}`}
          data-danger=""
          onClick={() => remove(summary)}
        >
          <IconTile icon="trash" tone="red" size="lg" />
          <span className={styles.tileText}>
            <b>{t("connections.skill.removePackage")}</b>
          </span>
        </button>
      </div>
    </section>
  );
}
