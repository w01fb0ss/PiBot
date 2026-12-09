import type {
  ChannelAccount,
  ChannelConversation,
  ChannelNotifyEvent,
  ChannelNotifySettings,
  ChannelPerson,
} from "@pibot/channels-contract";
import { DEFAULT_NOTIFY_EVENTS } from "@pibot/channels-contract";
import {
  Overlay,
  SettingsLinkRow,
  SettingsRow,
  SettingsSection,
  useSettings,
} from "@pibot/renderer-kit";
import { Button, Switch } from "@pibot/ui";
import { useState } from "react";
import styles from "./channels.module.css";
import { channelPersonName, channelPlatformApp } from "./names.ts";

const NOTIFY_EVENTS: readonly ChannelNotifyEvent[] = [
  "approval",
  "question",
  "reply_done",
  "run_failed",
  "routine_done",
  "group_plan",
  "background_done",
];

function formatMinute(min: number) {
  const h = String(Math.floor(min / 60) % 24).padStart(2, "0");
  const m = String(min % 60).padStart(2, "0");
  return `${h}:${m}`;
}

function parseMinute(value: string, fallback: number) {
  const [hStr, mStr] = value.split(":");
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isInteger(h) && Number.isInteger(m) && h >= 0 && h < 24 && m >= 0 && m < 60)
    return h * 60 + m;
  return fallback;
}

export function NotifySettings({
  notify,
  accounts,
  people,
  conversations,
  busy,
  onSave,
}: {
  notify: ChannelNotifySettings;
  accounts: ChannelAccount[];
  people: ChannelPerson[];
  conversations: ChannelConversation[];
  busy: boolean;
  onSave(next: ChannelNotifySettings): Promise<void>;
}) {
  const { t } = useSettings();
  const [targetModal, setTargetModal] = useState(false);
  const [selectedTargets, setSelectedTargets] = useState<Set<string>>(new Set());
  const [quietModal, setQuietModal] = useState(false);
  const [quietEnabled, setQuietEnabled] = useState(false);
  const [quietFrom, setQuietFrom] = useState("22:00");
  const [quietTo, setQuietTo] = useState("07:00");

  const accountMap = new Map(accounts.map((a) => [a.id, a]));
  const ownerMap = new Map(people.filter((p) => p.role === "owner").map((p) => [p.id, p]));
  const ownerDms = conversations.filter(
    (c) => c.kind === "dm" && c.status === "active" && c.personId && ownerMap.has(c.personId),
  );

  const dmLabel = (dm: ChannelConversation) => {
    const account = accountMap.get(dm.accountId);
    const pName = channelPlatformApp(t, account);
    const owner = dm.personId ? ownerMap.get(dm.personId) : undefined;
    const name = owner ? channelPersonName(t, owner, account) : dm.title;
    return pName ? `${pName} · ${name}` : name;
  };

  const activeTargets = notify.targets.length
    ? ownerDms.filter((d) => notify.targets.includes(d.id))
    : ownerDms.slice(0, 1);

  const sendToSummary = !ownerDms.length
    ? t("channels.notify.sendToNone")
    : notify.targets.length === 0
      ? activeTargets[0]
        ? dmLabel(activeTargets[0])
        : t("channels.notify.sendToAuto")
      : activeTargets.map(dmLabel).join(", ") || t("channels.notify.sendToAuto");

  const quietSummary = notify.quiet
    ? `${formatMinute(notify.quiet.from)} – ${formatMinute(notify.quiet.to)}`
    : t("channels.notify.quietOff");

  const update = (patch: Partial<ChannelNotifySettings>) => {
    void onSave({ ...notify, ...patch });
  };

  const toggleEvent = (event: ChannelNotifyEvent, checked: boolean) => {
    void onSave({
      ...notify,
      events: { ...DEFAULT_NOTIFY_EVENTS, ...notify.events, [event]: checked },
    });
  };

  const openTargetModal = () => {
    setSelectedTargets(new Set(notify.targets));
    setTargetModal(true);
  };

  const saveTargets = async () => {
    await onSave({ ...notify, targets: [...selectedTargets] });
    setTargetModal(false);
  };

  const openQuietModal = () => {
    setQuietEnabled(!!notify.quiet);
    setQuietFrom(notify.quiet ? formatMinute(notify.quiet.from) : "22:00");
    setQuietTo(notify.quiet ? formatMinute(notify.quiet.to) : "07:00");
    setQuietModal(true);
  };

  const saveQuiet = async () => {
    await onSave({
      ...notify,
      quiet: quietEnabled
        ? { from: parseMinute(quietFrom, 1320), to: parseMinute(quietTo, 420) }
        : null,
    });
    setQuietModal(false);
  };

  return (
    <>
      <SettingsSection title={t("channels.notify.title")}>
        <SettingsRow
          icon="shield"
          tone="violet"
          label={t("channels.notify.approvals")}
          note={t("channels.notify.approvalsNote")}
        >
          <Switch
            label={t("channels.notify.approvals")}
            checked={notify.approvals}
            disabled={busy}
            onCheckedChange={(approvals) => update({ approvals })}
          />
        </SettingsRow>
        <SettingsLinkRow
          icon="message"
          tone="blue"
          label={t("channels.notify.sendTo")}
          note={t("channels.notify.sendToNote")}
          trailing={<span className={styles.linkValue}>{sendToSummary}</span>}
          disabled={busy || ownerDms.length === 0}
          onClick={openTargetModal}
        />
        {NOTIFY_EVENTS.map((event) => {
          const checked = notify.events[event] ?? DEFAULT_NOTIFY_EVENTS[event];
          return (
            <SettingsRow
              key={event}
              icon="bell"
              tone="teal"
              label={t(`channels.notify.event.${event}`)}
            >
              <Switch
                label={t(`channels.notify.event.${event}`)}
                checked={checked}
                disabled={busy}
                onCheckedChange={(next) => toggleEvent(event, next)}
              />
            </SettingsRow>
          );
        })}
        <SettingsRow
          icon="plan"
          tone="neutral"
          label={t("channels.notify.summaries")}
          note={t("channels.notify.summariesHint")}
        >
          <Switch
            label={t("channels.notify.summaries")}
            checked={notify.summaries}
            disabled={busy}
            onCheckedChange={(summaries) => update({ summaries })}
          />
        </SettingsRow>
        <SettingsLinkRow
          icon="moon"
          tone="neutral"
          label={t("channels.notify.quiet")}
          note={t("channels.notify.quietNote")}
          trailing={<span className={styles.linkValue}>{quietSummary}</span>}
          disabled={busy}
          onClick={openQuietModal}
        />
      </SettingsSection>

      {targetModal && (
        <Overlay
          title={t("channels.notify.sendToTitle")}
          icon="message"
          tone="blue"
          busy={busy}
          close={() => setTargetModal(false)}
          footer={
            <div className={styles.footerRow}>
              <div className={styles.footerActions}>
                <Button variant="secondary" disabled={busy} onClick={() => setTargetModal(false)}>
                  {t("channels.cancel")}
                </Button>
                <Button variant="primary" disabled={busy} onClick={() => void saveTargets()}>
                  {t("channels.save")}
                </Button>
              </div>
            </div>
          }
        >
          <div className={styles.wizardBody}>
            <p className={styles.stepText}>{t("channels.notify.sendToHint")}</p>
            <div className={styles.checkList}>
              {ownerDms.map((dm) => (
                <label key={dm.id} className={styles.checkItem}>
                  <input
                    type="checkbox"
                    checked={selectedTargets.has(dm.id)}
                    onChange={() =>
                      setSelectedTargets((prev) => {
                        const next = new Set(prev);
                        if (next.has(dm.id)) next.delete(dm.id);
                        else next.add(dm.id);
                        return next;
                      })
                    }
                  />
                  <span>{dmLabel(dm)}</span>
                </label>
              ))}
            </div>
          </div>
        </Overlay>
      )}

      {quietModal && (
        <Overlay
          title={t("channels.notify.quietTitle")}
          icon="moon"
          tone="neutral"
          busy={busy}
          close={() => setQuietModal(false)}
          footer={
            <div className={styles.footerRow}>
              <div className={styles.footerActions}>
                <Button variant="secondary" disabled={busy} onClick={() => setQuietModal(false)}>
                  {t("channels.cancel")}
                </Button>
                <Button variant="primary" disabled={busy} onClick={() => void saveQuiet()}>
                  {t("channels.save")}
                </Button>
              </div>
            </div>
          }
        >
          <div className={styles.wizardBody}>
            <div className={styles.switchLine}>
              <span>{t("channels.notify.quietEnable")}</span>
              <Switch
                label={t("channels.notify.quietEnable")}
                checked={quietEnabled}
                onCheckedChange={setQuietEnabled}
              />
            </div>
            {quietEnabled && (
              <div className={styles.timeGrid}>
                <label className={styles.timeField}>
                  <span>{t("channels.notify.quietFrom")}</span>
                  <input
                    type="time"
                    className={styles.timeInput}
                    value={quietFrom}
                    onChange={(e) => setQuietFrom(e.target.value)}
                  />
                </label>
                <label className={styles.timeField}>
                  <span>{t("channels.notify.quietTo")}</span>
                  <input
                    type="time"
                    className={styles.timeInput}
                    value={quietTo}
                    onChange={(e) => setQuietTo(e.target.value)}
                  />
                </label>
              </div>
            )}
          </div>
        </Overlay>
      )}
    </>
  );
}
