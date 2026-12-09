import type { Bot, Group } from "@pibot/plugins-contract/full";
import { type Peer, useRpcEvent, useSettings, useWorkspace } from "@pibot/renderer-kit";
import { type SkillCatalogItem, skillLabels } from "@pibot/skills-contract/full";
import { Button, Icon } from "@pibot/ui";
import { type ReactNode, useCallback, useMemo, useRef, useState } from "react";
import { useConnectorsPorts } from "../../shell/ports.tsx";
import { useConnectorAction, useConnectorPage } from "../../shell/remote.ts";
import { ConnectorFeedback, ConnectorPagination } from "../ConnectorFeedback.tsx";
import { ConnectorPanel } from "../ConnectorPanel.tsx";
import styles from "./connections.module.css";
import { Faces, GroupFace, letterTone, monogram } from "./Faces.tsx";
import { PackagedSkillPanel } from "./PackagedSkillPanel.tsx";
import {
  catalogSortKey,
  matchesSkillQuery,
  mergeSkillPage,
  type PackagedSkillRow,
  sortPackagedRows,
} from "./packaged-skills.ts";
import { WhoCanUse } from "./WhoCanUse.tsx";
import type { SkillEditorSlot, SkillExtrasSlot } from "./WriteSkillPanel.tsx";

const SEARCH_AFTER = 8;
const toolNames: Record<string, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  cursor: "Cursor",
  pi: "pi",
  opencode: "OpenCode",
};

function useOrigin() {
  const { t } = useSettings();
  const { bots } = useWorkspace();
  return (item: SkillCatalogItem) => {
    if (item.originTool)
      return t("connections.skill.from", { tool: toolNames[item.originTool] ?? item.originTool });
    if (item.origin === "builtin") return t("connections.skill.builtin");
    if (item.origin === "team") return t("connections.skill.team");
    if (item.origin === "imported") return t("connections.skill.imported");
    // Same words as the Bot's own skill list, which says who made it rather than who stored it.
    if (item.origin === "taught") return t("connections.skill.taught");
    const bot = bots.find((entry) => entry.id === item.botId);
    return t("connections.skill.own", { bot: bot?.name ?? "Pi" });
  };
}

/**
 * Every skill the Bots and groups have plus the brought-over ones, one row each; the
 * right side is who uses it, or 「给 Bot 用」 when nobody does. Search appears once the list is long.
 * Skills a plugin package brought that nobody has yet are rows of the same list (owner 2026-12-06:
 * a second list under the pager read as two lists), tagged 插件包 and assigned per package.
 */
export function SkillsTab({
  snapshot,
  empty,
  bar,
  editor,
  extras,
  packaged,
  openPackage,
  packageActions,
  packageOf,
}: {
  snapshot: number;
  empty: ReactNode;
  bar: ReactNode;
  editor: SkillEditorSlot;
  extras: SkillExtrasSlot;
  packaged: readonly PackagedSkillRow[];
  /** The package's own panel, for a package whose skill list could not be read. */
  openPackage(installationId: string): void;
  /** Which package a packaged skill is in, with the package's own actions. */
  packageActions(installationId: string): ReactNode;
  /** Where a given skill came from when that was a plugin package, with the package's actions. */
  packageOf(skillId: string): ReactNode;
}) {
  const { t, language } = useSettings();
  const { UnusedProgramsNotice } = useConnectorsPorts();
  const workspace = useWorkspace();
  const origin = useOrigin();
  const [query, setQuery] = useState("");
  const [version, setVersion] = useState(0);
  const [open, setOpen] = useState<SkillCatalogItem>();
  // Kept while its panel is open: the row leaves the list as soon as one Bot has the skill.
  const [openPackaged, setOpenPackaged] = useState<PackagedSkillRow & { path: string }>();
  useRpcEvent("skills.changed", () => setVersion((value) => value + 1));
  // The unfiltered total decides whether the search box is worth showing.
  const [total, setTotal] = useState(0);
  // The sort key of the last row of the page each cursor follows: packaged rows that sort between
  // two pages belong to the later one.
  const pageEnds = useRef(new Map<string, string>());
  const load = useCallback(
    async (peer: Peer, signal: AbortSignal, cursor?: string) => {
      const trimmed = query.trim();
      const page = await peer.call(
        "skills.catalog",
        { cursor, limit: 50, ...(trimmed ? { query: trimmed } : {}) },
        { signal },
      );
      if (!trimmed) setTotal(page.total);
      const last = page.items.at(-1);
      if (page.nextCursor && last)
        pageEnds.current.set(`${trimmed}\0${page.nextCursor}`, catalogSortKey(last.name));
      return page;
    },
    [query],
  );
  const page = useConnectorPage(load, snapshot + version);
  const items = page.value?.items ?? [];
  const sortedPackaged = useMemo(
    () => sortPackagedRows(packaged.filter((row) => matchesSkillQuery(row, query))),
    [packaged, query],
  );
  const rows = page.value
    ? mergeSkillPage(items, sortedPackaged, {
        after:
          page.cursor === undefined
            ? null
            : pageEnds.current.get(`${query.trim()}\0${page.cursor}`),
        last: !page.value.nextCursor,
      })
    : [];
  const bots = workspace.bots.filter((bot) => !bot.archivedAt);
  const groups = workspace.groups.filter((group) => !group.archivedAt);
  const searchable = total + packaged.length > SEARCH_AFTER || !!query;
  // A renamed or redescribed skill moves to another row key; the copy it opened stays the same.
  const current =
    open &&
    (items.find((item) => item.key === open.key) ??
      items.find((item) => item.skillId === open.skillId));
  // Same tree position in both branches, so removing the last skill keeps the removal offer.
  const notice = UnusedProgramsNotice ? <UnusedProgramsNotice /> : null;
  if (!page.loading && !page.error && !rows.length && !query)
    return (
      <>
        {notice}
        {empty}
      </>
    );
  return (
    <>
      {notice}
      {bar}
      {/* Maintainers 2026-11-13: writing a skill starts from the page's ＋ 添加 menu only; a second
          「写技能」 button here duplicated it. */}
      {searchable && (
        <div className={styles.toolbar}>
          <label className={styles.search}>
            <Icon name="search" size={14} />
            <input
              type="search"
              aria-label={t("connections.searchSkills")}
              placeholder={t("connections.searchSkills")}
              value={query}
              maxLength={200}
              onChange={(event) => setQuery(event.currentTarget.value)}
            />
          </label>
        </div>
      )}
      <ConnectorFeedback loading={page.loading} error={page.error} retry={page.refresh} />
      <div className={styles.rows}>
        {rows.map((entry) => {
          if (entry.kind === "package") {
            const row = entry.row;
            const path = row.path;
            const give = () =>
              path === undefined
                ? openPackage(row.installationId)
                : setOpenPackaged({ ...row, path });
            return (
              <div key={`package:${row.key}`} className={styles.row}>
                <button type="button" className={styles.rowOpen} onClick={give}>
                  <span className={styles.icon} data-tone={letterTone(row.name)} aria-hidden="true">
                    {monogram(row.name)}
                  </span>
                  <span className={styles.rowText}>
                    <span className={styles.rowTitle}>
                      <b>{row.name}</b>
                      <span className={styles.tag}>{t("connections.fromPackage")}</span>
                    </span>
                    {row.description && <div>{row.description}</div>}
                  </span>
                </button>
                <Button variant="secondary" onClick={give}>
                  {t("connections.action.give")}
                </Button>
              </div>
            );
          }
          const item = entry.item;
          // A built-in skill reads in the interface language; other skills keep their one name.
          const label = skillLabels(item, language);
          const users = bots.filter((bot) => item.bots.includes(bot.id));
          const usedBy = groups.filter((group) => item.groups.includes(group.id));
          return (
            <div key={item.key} className={styles.row}>
              <button type="button" className={styles.rowOpen} onClick={() => setOpen(item)}>
                <span className={styles.icon} data-tone={letterTone(label.name)} aria-hidden="true">
                  {monogram(label.name)}
                </span>
                <span className={styles.rowText}>
                  <b>{label.name}</b>
                  <div>
                    {label.description} <span className={styles.origin}>· {origin(item)}</span>
                  </div>
                </span>
              </button>
              {users.length || usedBy.length ? (
                <Faces bots={users} groups={usedBy.map((group) => ({ group, members: bots }))} />
              ) : (
                <Button variant="secondary" onClick={() => setOpen(item)}>
                  {t("connections.action.give")}
                </Button>
              )}
            </div>
          );
        })}
      </div>
      {!page.loading && !page.error && !rows.length && (
        <p className={styles.note}>{t("connections.skill.noMatch")}</p>
      )}
      <ConnectorPagination previous={page.previous} next={page.next} disabled={page.loading} />
      {openPackaged && (
        <PackagedSkillPanel
          key={openPackaged.key}
          row={openPackaged}
          packageName={openPackaged.packageName}
          bots={bots}
          packageActions={packageActions(openPackaged.installationId)}
          changed={page.refresh}
          close={() => setOpenPackaged(undefined)}
        />
      )}
      {current && (
        <SkillPanel
          item={current}
          origin={origin(current)}
          bots={bots}
          groups={groups}
          editor={editor}
          extras={extras}
          packageOf={packageOf}
          changed={page.refresh}
          close={() => setOpen(undefined)}
        />
      )}
    </>
  );
}

function SkillPanel({
  item,
  origin,
  bots,
  groups,
  editor,
  extras,
  packageOf,
  changed,
  close,
}: {
  item: SkillCatalogItem;
  origin: string;
  bots: Bot[];
  groups: Group[];
  editor: SkillEditorSlot;
  extras: SkillExtrasSlot;
  packageOf(skillId: string): ReactNode;
  changed(): void;
  close(): void;
}) {
  const { t, language } = useSettings();
  const action = useConnectorAction(changed);
  const label = skillLabels(item, language);
  const usedBy = groups.filter((group) => item.groups.includes(group.id));
  const [confirming, setConfirming] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  // Imported sibling skills the last 「给 Bot 用」 also turned on (`../<name>/` references).
  const [alsoOn, setAlsoOn] = useState<string[]>([]);
  // Built-in methods stay read-only; user-created, imported, brought-over and team skills can be edited.
  const editable = item.origin !== "builtin";
  const allBotsOn = bots.length > 0 && bots.every((bot) => item.bots.includes(bot.id));
  const toggleAllBots = (on: boolean) => {
    const targets = bots.filter((bot) => item.bots.includes(bot.id) !== on);
    if (!targets.length) return;
    setAlsoOn([]);
    void action.run(async (peer, signal) => {
      const also = new Set<string>();
      for (const bot of targets) {
        const result = await peer.call(
          "skills.catalogAssign",
          {
            skillId: item.skillId,
            ...(item.groupId ? { groupId: item.groupId } : {}),
            botId: bot.id,
            enabled: on,
          },
          // Assigning a large skill copies thousands of files (minutes);
          // the default 30 s aborted it and left the toggle half-applied.
          { signal, timeoutMs: 30 * 60_000 },
        );
        for (const name of result.alsoEnabled ?? []) also.add(name);
        setAlsoOn([...also]);
      }
      return { ok: true as const };
    });
  };
  if (editing)
    return (
      <ConnectorPanel
        title={t("connections.skill.editTitle", { name: label.name })}
        close={() => setEditing(false)}
        busy={saving}
      >
        {item.copies > 1 && (
          <p className={styles.note}>
            {t("connections.skill.editOne", {
              owner: copyOwner(t, item, bots, groups),
              count: item.copies - 1,
            })}
          </p>
        )}
        {editor({
          skillId: item.skillId,
          ...(item.groupId ? { groupId: item.groupId } : {}),
          botId: item.botId,
          busy: setSaving,
          close: () => setEditing(false),
          saved: () => {
            setEditing(false);
            changed();
          },
        })}
      </ConnectorPanel>
    );
  return (
    <ConnectorPanel title={label.name} close={close} busy={action.busy}>
      <div className={styles.panelHead}>
        <span className={styles.icon} data-tone={letterTone(label.name)} aria-hidden="true">
          {monogram(label.name)}
        </span>
        <div>
          <small>
            {t("connections.tab.skills")} · {origin}
          </small>
        </div>
      </div>
      <p className={styles.note}>{label.description}</p>
      {editable && (
        <div className={styles.actions}>
          <Button variant="secondary" onClick={() => setEditing(true)}>
            {t("connections.skill.edit")}
          </Button>
        </div>
      )}
      {/* Source/version, runtime and update blocks; the detail page owns the actions. */}
      {extras({
        skillId: item.skillId,
        ...(item.groupId ? { groupId: item.groupId } : {}),
        botId: item.botId,
        name: label.name,
      })}
      {item.origin === "imported" && packageOf(item.skillId)}
      <WhoCanUse
        bots={bots}
        groups={[]}
        all={{
          on: allBotsOn,
          disabled: action.disabled || bots.length === 0,
          toggle: toggleAllBots,
          note: t("connections.skill.allBotsNote"),
        }}
        isOn={(_kind, id) => item.bots.includes(id)}
        toggle={(_kind, botId) => {
          setAlsoOn([]);
          void action
            .run((peer, signal) =>
              peer.call(
                "skills.catalogAssign",
                {
                  skillId: item.skillId,
                  ...(item.groupId ? { groupId: item.groupId } : {}),
                  botId,
                  enabled: !item.bots.includes(botId),
                },
                // Assigning a large skill copies thousands of files (minutes);
                // the default 30 s aborted it and left the toggle half-applied.
                { signal, timeoutMs: 30 * 60_000 },
              ),
            )
            .then((result) => setAlsoOn(result?.alsoEnabled ?? []));
        }}
        disabled={action.disabled}
      >
        <ConnectorFeedback loading={false} error={action.error} retry={changed} />
        {alsoOn.length > 0 && (
          <p role="status" className={styles.note}>
            {t("skills.alsoEnabled", { names: alsoOn.join(", ") })}
          </p>
        )}
      </WhoCanUse>
      <p className={styles.note}>{t("connections.skill.note")}</p>
      {usedBy.length > 0 && (
        <section className={styles.section}>
          <p className={styles.note}>{t("connections.skill.groups")}</p>
          <div className={styles.faces}>
            {usedBy.map((group) => (
              <span key={group.id} className={styles.faces} title={group.name}>
                <GroupFace group={group} bots={bots} size={22} />
                <small>{group.name}</small>
              </span>
            ))}
          </div>
        </section>
      )}
      {/* Built-in methods are only viewed and assigned. */}
      {item.origin !== "builtin" &&
        (confirming ? (
          <section className={styles.section}>
            <p>{t("connections.skill.deleteConfirm", { name: label.name })}</p>
            <div className={styles.actions}>
              <Button
                variant="secondary"
                disabled={action.busy}
                onClick={() => setConfirming(false)}
              >
                {t("common.cancel")}
              </Button>
              <Button
                className={styles.dangerButton}
                loading={action.busy}
                disabled={action.disabled}
                onClick={() =>
                  void action
                    .run((peer, signal) =>
                      peer.call(
                        "skills.catalogDelete",
                        {
                          skillId: item.skillId,
                          ...(item.groupId ? { groupId: item.groupId } : {}),
                          confirmed: true,
                        },
                        { signal },
                      ),
                    )
                    .then((result) => {
                      if (result) close();
                    })
                }
              >
                {t("connections.skill.delete")}
              </Button>
            </div>
          </section>
        ) : (
          <button type="button" className={styles.danger} onClick={() => setConfirming(true)}>
            {t("connections.skill.deleteMenu")}
          </button>
        ))}
    </ConnectorPanel>
  );
}

/** Whose copy the editor changes: the representative's Bot, and its group for a group copy. */
function copyOwner(
  t: ReturnType<typeof useSettings>["t"],
  item: SkillCatalogItem,
  bots: Bot[],
  groups: Group[],
) {
  const bot = bots.find((entry) => entry.id === item.botId)?.name ?? "Pi";
  const group = item.groupId && groups.find((entry) => entry.id === item.groupId);
  return group ? t("connections.skill.inGroup", { bot, group: group.name }) : bot;
}
