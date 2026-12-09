import type {
  ChannelAccount,
  ChannelConversation,
  ChannelPairing,
  ChannelPerson,
  ChannelTarget,
} from "@pibot/channels-contract";
import type { Bot, Group } from "@pibot/protocol";
import {
  Overlay,
  SettingsEmpty,
  SettingsRow,
  SettingsSection,
  useSettings,
} from "@pibot/renderer-kit";
import { Button } from "@pibot/ui";
import { useState } from "react";
import styles from "./channels.module.css";
import { channelPersonName, channelPersonNameHint, channelPlatformApp } from "./names.ts";

function formatCode(code: string) {
  return code.length === 8 ? `${code.slice(0, 4)} ${code.slice(4)}` : code;
}

function minutesLeft(expiresAt: string) {
  return Math.max(1, Math.ceil((Date.parse(expiresAt) - Date.now()) / 60_000));
}

function targetKey(target: ChannelTarget) {
  return target.kind === "bot" ? `bot:${target.botId}` : `group:${target.groupId}`;
}

export function PeopleAndGroups({
  accounts,
  pairings,
  people,
  conversations,
  bots,
  groups,
  busy,
  onResolvePairing,
  onUpdatePerson,
  onRemovePerson,
  onUpdateConversation,
}: {
  accounts: ChannelAccount[];
  pairings: ChannelPairing[];
  people: ChannelPerson[];
  conversations: ChannelConversation[];
  bots: Bot[];
  groups: Group[];
  busy: boolean;
  onResolvePairing(id: string, approve: boolean): Promise<void>;
  onUpdatePerson(id: string, allowed: ChannelTarget[] | null): Promise<void>;
  onRemovePerson(id: string): Promise<void>;
  onUpdateConversation(
    id: string,
    patch: { target?: ChannelTarget | null; status?: "active" | "blocked"; directors?: string[] },
  ): Promise<void>;
}) {
  const { t, language } = useSettings();
  const [editingPerson, setEditingPerson] = useState<ChannelPerson>();
  const [selectedTargets, setSelectedTargets] = useState<Set<string>>(new Set());
  const [editingGroup, setEditingGroup] = useState<ChannelConversation>();
  const [groupTargetKey, setGroupTargetKey] = useState("");
  const [groupStatus, setGroupStatus] = useState<"active" | "blocked">("active");

  const accountMap = new Map(accounts.map((a) => [a.id, a]));
  const botMap = new Map(bots.map((b) => [b.id, b]));
  const groupMap = new Map(groups.map((g) => [g.id, g]));
  const piBot = bots.find((b) => b.isMain);
  const nonPiBots = bots.filter((b) => !b.isMain);
  const platformName = (accountId: string) => {
    const account = accountMap.get(accountId);
    return account ? t(`channels.platform.${account.platform}`) : "";
  };

  const personName = (person: ChannelPerson | ChannelPairing) =>
    channelPersonName(t, person, accountMap.get(person.accountId));

  const targetName = (target: ChannelTarget) =>
    target.kind === "bot"
      ? (botMap.get(target.botId)?.name ?? "Bot")
      : (groupMap.get(target.groupId)?.name ?? "Group");

  const scopeLabel = (person: ChannelPerson) => {
    if (person.allowed === null) return t("channels.people.allowedAll");
    if (!person.allowed.length) return t("channels.people.allowedPi");
    const names = [piBot?.name ?? "Pi", ...person.allowed.map(targetName)];
    const sep = language === "zh" ? "、" : ", ";
    return t("channels.people.allowed", { list: names.join(sep) });
  };

  const openPersonEditor = (person: ChannelPerson) => {
    setEditingPerson(person);
    setSelectedTargets(new Set((person.allowed ?? []).map(targetKey)));
  };

  const toggleTarget = (key: string) => {
    setSelectedTargets((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const savePerson = async () => {
    if (!editingPerson) return;
    const allowed: ChannelTarget[] = [];
    for (const key of selectedTargets) {
      if (key.startsWith("bot:")) allowed.push({ kind: "bot", botId: key.slice(4) });
      else if (key.startsWith("group:")) allowed.push({ kind: "group", groupId: key.slice(6) });
    }
    await onUpdatePerson(editingPerson.id, allowed);
    setEditingPerson(undefined);
  };

  const openGroupEditor = (conv: ChannelConversation) => {
    setEditingGroup(conv);
    setGroupTargetKey(conv.target ? targetKey(conv.target) : "");
    setGroupStatus(conv.status === "blocked" ? "blocked" : "active");
  };

  const saveGroup = async () => {
    if (!editingGroup) return;
    const target: ChannelTarget | null = groupTargetKey.startsWith("group:")
      ? { kind: "group", groupId: groupTargetKey.slice(6) }
      : groupTargetKey.startsWith("bot:")
        ? { kind: "bot", botId: groupTargetKey.slice(4) }
        : null;
    await onUpdateConversation(editingGroup.id, { target, status: groupStatus });
    setEditingGroup(undefined);
  };

  const imGroups = conversations.filter((c) => c.kind === "group");
  const sortedPeople = [...people].sort((a, b) =>
    a.role === b.role ? personName(a).localeCompare(personName(b)) : a.role === "owner" ? -1 : 1,
  );

  return (
    <>
      {pairings.length > 0 && (
        <SettingsSection title={t("channels.pairing.section", { count: pairings.length })}>
          {pairings.map((req) => {
            const account = accountMap.get(req.accountId);
            const pName = channelPlatformApp(t, account);
            const hint = channelPersonNameHint(t, req, account);
            const mins = minutesLeft(req.expiresAt);
            const code = formatCode(req.code);
            const detail = t("channels.pairing.detail", {
              code: "{code}",
              minutes: mins,
            });
            const [beforeCode, afterCode = ""] = detail.split("{code}");
            return (
              <SettingsRow
                key={req.id}
                icon="key"
                tone="amber"
                label={personName(req)}
                note={
                  <span>
                    {t(
                      req.role === "owner"
                        ? "channels.pairing.ownerNote"
                        : "channels.pairing.authorizedNote",
                      { platform: pName },
                    )}
                    <br />
                    {beforeCode}
                    <span className={styles.codeInline}>{code}</span>
                    {afterCode}
                    {hint && (
                      <>
                        <br />
                        {hint}
                      </>
                    )}
                  </span>
                }
              >
                <div className={styles.rowControl}>
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void onResolvePairing(req.id, false)}
                  >
                    {t("channels.pairing.reject")}
                  </Button>
                  <Button
                    variant="primary"
                    disabled={busy}
                    onClick={() => void onResolvePairing(req.id, true)}
                  >
                    {t("channels.pairing.approve")}
                  </Button>
                </div>
              </SettingsRow>
            );
          })}
        </SettingsSection>
      )}

      <SettingsSection title={t("channels.people.section", { count: sortedPeople.length })}>
        {sortedPeople.length === 0 ? (
          <SettingsEmpty icon="user" title={t("channels.people.empty")} />
        ) : (
          sortedPeople.map((person) => {
            const account = accountMap.get(person.accountId);
            const pName = channelPlatformApp(t, account);
            const hint = channelPersonNameHint(t, person, account);
            const detail =
              person.role === "owner"
                ? t("channels.people.ownerNote", { platform: pName })
                : t("channels.people.authorizedNote", {
                    platform: pName,
                    scope: scopeLabel(person),
                  });
            return (
              <SettingsRow
                key={person.id}
                icon="user"
                tone={person.role === "owner" ? "violet" : "neutral"}
                label={personName(person)}
                note={
                  hint ? (
                    <span>
                      {detail}
                      <br />
                      {hint}
                    </span>
                  ) : (
                    detail
                  )
                }
              >
                {person.role === "authorized" && (
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() => openPersonEditor(person)}
                  >
                    {t("channels.edit")}
                  </Button>
                )}
              </SettingsRow>
            );
          })
        )}
      </SettingsSection>

      {imGroups.length > 0 && (
        <SettingsSection title={t("channels.groups.section", { count: imGroups.length })}>
          {imGroups.map((conv) => {
            const pName = platformName(conv.accountId);
            const statusText = t(`channels.groups.${conv.status}`);
            const mapped = conv.target
              ? t("channels.groups.mappedTo", { name: targetName(conv.target) })
              : t("channels.groups.unmapped");
            return (
              <SettingsRow
                key={conv.id}
                icon="users"
                tone="blue"
                label={conv.title}
                note={`${pName} · ${statusText} · ${mapped}`}
              >
                <Button variant="secondary" disabled={busy} onClick={() => openGroupEditor(conv)}>
                  {t("channels.groups.configure")}
                </Button>
              </SettingsRow>
            );
          })}
        </SettingsSection>
      )}

      {editingPerson && (
        <Overlay
          title={t("channels.people.editTitle", { name: personName(editingPerson) })}
          icon="user"
          tone="violet"
          busy={busy}
          close={() => setEditingPerson(undefined)}
          footer={
            <div className={styles.footerRow}>
              <Button
                variant="secondary"
                className={styles.dangerButton}
                disabled={busy}
                onClick={() => {
                  const id = editingPerson.id;
                  setEditingPerson(undefined);
                  void onRemovePerson(id);
                }}
              >
                {t("channels.people.remove")}
              </Button>
              <div className={styles.footerActions}>
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => setEditingPerson(undefined)}
                >
                  {t("channels.cancel")}
                </Button>
                <Button variant="primary" disabled={busy} onClick={() => void savePerson()}>
                  {t("channels.save")}
                </Button>
              </div>
            </div>
          }
        >
          <div className={styles.wizardBody}>
            <p className={styles.stepText}>{t("channels.people.editHint")}</p>
            <div className={styles.checkList}>
              {nonPiBots.map((bot) => {
                const key = `bot:${bot.id}`;
                return (
                  <label key={key} className={styles.checkItem}>
                    <input
                      type="checkbox"
                      checked={selectedTargets.has(key)}
                      onChange={() => toggleTarget(key)}
                    />
                    <span>{bot.name}</span>
                  </label>
                );
              })}
              {groups.map((group) => {
                const key = `group:${group.id}`;
                return (
                  <label key={key} className={styles.checkItem}>
                    <input
                      type="checkbox"
                      checked={selectedTargets.has(key)}
                      onChange={() => toggleTarget(key)}
                    />
                    <span>{group.name}</span>
                  </label>
                );
              })}
            </div>
          </div>
        </Overlay>
      )}

      {editingGroup && (
        <Overlay
          title={t("channels.groups.editTitle", { title: editingGroup.title })}
          icon="users"
          tone="blue"
          busy={busy}
          close={() => setEditingGroup(undefined)}
          footer={
            <div className={styles.footerRow}>
              <div className={styles.footerActions}>
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => setEditingGroup(undefined)}
                >
                  {t("channels.cancel")}
                </Button>
                <Button variant="primary" disabled={busy} onClick={() => void saveGroup()}>
                  {t("channels.save")}
                </Button>
              </div>
            </div>
          }
        >
          <div className={styles.wizardBody}>
            <label className={styles.timeField}>
              <span>{t("channels.groups.targetLabel")}</span>
              <select
                className={styles.selectInput}
                value={groupTargetKey}
                onChange={(e) => setGroupTargetKey(e.target.value)}
              >
                <option value="">{t("channels.groups.unmapped")}</option>
                {groups.map((group) => (
                  <option key={`group:${group.id}`} value={`group:${group.id}`}>
                    {group.name}
                  </option>
                ))}
                {bots.map((bot) => (
                  <option key={`bot:${bot.id}`} value={`bot:${bot.id}`}>
                    {bot.name}
                  </option>
                ))}
              </select>
            </label>
            <label className={styles.timeField}>
              <span>{t("channels.groups.statusLabel")}</span>
              <select
                className={styles.selectInput}
                value={groupStatus}
                onChange={(e) => setGroupStatus(e.target.value as "active" | "blocked")}
              >
                <option value="active">{t("channels.groups.active")}</option>
                <option value="blocked">{t("channels.groups.blocked")}</option>
              </select>
            </label>
          </div>
        </Overlay>
      )}
    </>
  );
}
