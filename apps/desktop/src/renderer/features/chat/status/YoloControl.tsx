// Show the conversation's YOLO switch and its confirmation.
import { type ChatPeer, isolationReasonText } from "@pibot/client-core";
import type { ConversationYolo, FolderSelection } from "@pibot/protocol";
import { useAction, useSettings, useT } from "@pibot/renderer-kit";
import { Button, Icon, IconButton, IconTile } from "@pibot/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { menuKeys, useMenuPopover } from "../../workspace/profile/use-menu-popover.ts";
import { useGroupTopicArchive, useTopicArchive } from "../topics/use-topic-archive.ts";
import { useConversationYolo } from "./use-conversation-yolo.ts";
import { YoloConfirmation } from "./YoloConfirmation.tsx";
import styles from "./yolo.module.css";

export interface DraftYoloProps {
  draftId: string;
  botId?: string;
  groupId?: string;
  workplace?: FolderSelection;
  /** Execution runner ID when a group draft selects a remote folder. */
  location?: string;
  enabled: boolean;
  disabled?: boolean;
  onChange(next: { enabled: boolean; windowsAcknowledged?: true }): void;
}

/**
 * The conversation header's "more" menu with the YOLO switch, and while it is on a
 * persistent badge with one-click off. Turning it on always goes through the confirm dialog.
 */
export function YoloControl({
  peer,
  conversationId,
  group = false,
  topicBotId,
  topicGroupId,
  draft,
}: {
  peer: ChatPeer | null | undefined;
  /** The DM topic or group conversation; a new-topic draft uses `draft` until first send. */
  conversationId?: string;
  group?: boolean;
  /** Topic archival preserves the Bot or group itself and enters a fresh draft. */
  topicBotId?: string;
  topicGroupId?: string;
  draft?: DraftYoloProps;
}) {
  const { t, settings } = useSettings();
  const { state, set } = useConversationYolo(peer, conversationId);
  const activeDraft = !conversationId && peer ? draft : undefined;
  const draftId = activeDraft?.draftId;
  const draftBotId = activeDraft?.botId;
  const draftGroupId = activeDraft?.groupId;
  const draftLocation = activeDraft?.location;
  const draftEnabled = activeDraft?.enabled === true;
  const draftWorkplaceKey = activeDraft?.workplace
    ? JSON.stringify(activeDraft.workplace)
    : undefined;
  const [draftScope, setDraftScope] = useState<ConversationYolo | null>(null);
  const latestDraftScope = useRef<ConversationYolo | null>(null);
  useEffect(() => {
    setDraftScope(null);
    latestDraftScope.current = null;
    if (!peer || !draftId || !draftEnabled) return;
    const workplace = draftWorkplaceKey
      ? (JSON.parse(draftWorkplaceKey) as FolderSelection)
      : undefined;
    let request: AbortController | undefined;
    const load = () => {
      request?.abort();
      request = new AbortController();
      const { signal } = request;
      return peer
        .call(
          "conversations.yolo.draftScope",
          {
            draftId,
            ...(draftBotId ? { botId: draftBotId } : {}),
            ...(draftGroupId ? { groupId: draftGroupId } : {}),
            ...(workplace ? { workplace } : {}),
            ...(draftLocation ? { location: draftLocation } : {}),
          },
          { signal },
        )
        .then(
          (value) => {
            if (!signal.aborted) {
              latestDraftScope.current = value;
              setDraftScope(value);
            }
          },
          () => {
            // Badge still stays visible while offline or reloading; tooltip falls back to generic hint.
          },
        );
    };
    const offs = [
      peer.on("brain.status", (event) => {
        if (event.state === "ready") void load();
      }),
      peer.on("devices.changed", () => void load()),
    ];
    void load();
    return () => {
      request?.abort();
      for (const off of offs) off();
    };
  }, [peer, draftEnabled, draftId, draftBotId, draftGroupId, draftLocation, draftWorkplaceKey]);
  // Translate YoloConfirmation's `conversations.yolo.get` probe to the brain's draft scope check
  // so draft topics share the exact same confirmation dialog and Windows consent flow unmodified.
  const confirmationPeer = useMemo<ChatPeer | null | undefined>(() => {
    if (!peer || !draftId) return peer;
    const workplace = draftWorkplaceKey
      ? (JSON.parse(draftWorkplaceKey) as FolderSelection)
      : undefined;
    return {
      on: peer.on.bind(peer),
      call: ((method: string, params: unknown, options?: unknown) => {
        if (method === "conversations.yolo.get") {
          return peer
            .call(
              "conversations.yolo.draftScope",
              {
                draftId,
                ...(draftBotId ? { botId: draftBotId } : {}),
                ...(draftGroupId ? { groupId: draftGroupId } : {}),
                ...(workplace ? { workplace } : {}),
                ...(draftLocation ? { location: draftLocation } : {}),
              },
              options as Parameters<ChatPeer["call"]>[2],
            )
            .then((value) => {
              latestDraftScope.current = value;
              return value;
            });
        }
        return (peer.call as (...args: unknown[]) => Promise<unknown>)(method, params, options);
      }) as ChatPeer["call"],
    };
  }, [peer, draftId, draftBotId, draftGroupId, draftLocation, draftWorkplaceKey]);

  const effectiveIsolation = state?.isolation ?? draftScope?.isolation;
  const notice =
    effectiveIsolation?.reason === "windows_unisolated"
      ? isolationReasonText(
          effectiveIsolation.reason,
          t,
          settings?.yoloUnisolatedCommands ?? effectiveIsolation.windowsYoloConsent,
        )
      : t("yolo.badgeHint");
  const dmArchive = useTopicArchive(peer, topicBotId, conversationId);
  const groupArchive = useGroupTopicArchive(peer, topicGroupId, conversationId);
  const archive = topicGroupId ? groupArchive : dmArchive;
  const action = useAction();
  const [menu, setMenu] = useState<{ opener: HTMLElement; x: number; y: number }>();
  const [confirmingId, setConfirmingId] = useState<string>();
  const activeTargetId = conversationId ?? activeDraft?.draftId;
  const confirming = confirmingId !== undefined && confirmingId === activeTargetId;
  if (!state && !activeDraft && !archive.available && !confirming) return null;
  const enabled = state ? state.enabled : activeDraft ? activeDraft.enabled : undefined;
  const busy = action.busy || archive.busy || !!activeDraft?.disabled;
  const change = (next: boolean) => {
    if (activeDraft) {
      if (!next) activeDraft.onChange({ enabled: false });
      return Promise.resolve();
    }
    return action.run(
      (signal) => set(next, signal),
      () => "yolo.failed",
    );
  };
  return (
    <span className={styles.control}>
      {enabled && (
        <span className={styles.badge} role="status" title={notice} data-yolo-badge>
          <span className={styles.badgeLabel}>{t("yolo.badge")}</span>
          <button
            type="button"
            className={styles.badgeOff}
            aria-label={t("yolo.turnOff")}
            title={`${t("yolo.badgeHint")} · ${t("yolo.turnOff")}`}
            disabled={busy}
            onClick={() => void change(false)}
          >
            <Icon name="close" size={12} className={styles.badgeClose} />
            <Icon name="warning" size={15} className={styles.badgeCompactIcon} />
          </button>
        </span>
      )}
      <IconButton
        variant="circle"
        label={t("yolo.menu")}
        title={t("yolo.menu")}
        className={styles.more}
        aria-haspopup="menu"
        aria-expanded={!!menu}
        onClick={(event) => {
          if (menu) return setMenu(undefined);
          const rect = event.currentTarget.getBoundingClientRect();
          setMenu({ opener: event.currentTarget, x: rect.right - 260, y: rect.bottom + 6 });
        }}
      >
        <Icon name="more" size={17} />
      </IconButton>
      {menu && (
        <YoloMenu
          {...menu}
          enabled={enabled}
          close={() => setMenu(undefined)}
          toggle={() => {
            setMenu(undefined);
            if (enabled) void change(false);
            else setConfirmingId(state?.conversationId ?? activeDraft?.draftId);
          }}
          archive={
            archive.available
              ? () => {
                  setMenu(undefined);
                  void archive.run();
                }
              : undefined
          }
          busy={busy}
        />
      )}
      {(action.error || archive.error) && !confirming && (
        <span role="alert" className={styles.error}>
          {t(action.error ?? archive.error ?? "yolo.failed")}
        </span>
      )}
      {confirming && confirmationPeer && (
        <YoloConfirmation
          key={confirmingId}
          peer={confirmationPeer}
          conversationId={confirmingId}
          group={group}
          close={() => setConfirmingId(undefined)}
          enable={
            activeDraft
              ? async (_signal, acknowledged) => {
                  activeDraft.onChange({
                    enabled: true,
                    ...(acknowledged ? { windowsAcknowledged: true as const } : {}),
                  });
                  const scope = latestDraftScope.current;
                  if (scope) setDraftScope(scope);
                  return {
                    conversationId: activeDraft.draftId,
                    enabled: true,
                    enabledAt: new Date().toISOString(),
                    isolation: scope?.isolation ?? { available: true },
                    ...(scope?.windowsDirectRun
                      ? { windowsDirectRun: scope.windowsDirectRun }
                      : {}),
                  };
                }
              : (signal, acknowledged) => set(true, signal, acknowledged)
          }
        />
      )}
    </span>
  );
}

function YoloMenu({
  opener,
  x,
  y,
  enabled,
  close,
  toggle,
  archive,
  busy,
}: {
  opener: HTMLElement;
  x: number;
  y: number;
  /** Undefined when this conversation cannot have YOLO (a draft, a routine's topic). */
  enabled: boolean | undefined;
  close(): void;
  toggle(): void;
  archive?: () => void;
  busy: boolean;
}) {
  const t = useT();
  const menu = useRef<HTMLDivElement>(null);
  useMenuPopover(menu, opener, x, y, close);
  return (
    <div
      ref={menu}
      popover="manual"
      role="menu"
      aria-label={t("yolo.menu")}
      className={styles.menu}
      // The menu combines a checkbox switch with the archive action.
      onKeyDown={(event) => {
        if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
          const items = [
            ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
              '[role="menuitemcheckbox"]:not(:disabled), [role="menuitem"]:not(:disabled)',
            ),
          ];
          const index = items.indexOf(document.activeElement as HTMLButtonElement);
          const next =
            event.key === "Home"
              ? 0
              : event.key === "End"
                ? items.length - 1
                : event.key === "ArrowDown"
                  ? index + 1
                  : index - 1;
          items[(next + items.length) % items.length]?.focus();
          event.preventDefault();
          return;
        }
        menuKeys(event, close);
      }}
    >
      {enabled !== undefined && (
        <Button
          variant="ghost"
          role="menuitemcheckbox"
          aria-checked={enabled}
          disabled={busy}
          onClick={toggle}
        >
          <IconTile icon="bolt" tone="orange" size="sm" />
          <span className={styles.menuText}>
            <strong>{t("yolo.menuItem")}</strong>
            <span>{t(enabled ? "yolo.menuOn" : "yolo.menuOff")}</span>
          </span>
          <span className={enabled ? styles.switchOn : styles.switchOff} aria-hidden="true" />
        </Button>
      )}
      {archive && (
        <Button variant="ghost" role="menuitem" disabled={busy} onClick={archive}>
          <IconTile icon="box" tone="amber" size="sm" />
          <span className={styles.menuText}>
            <strong>{t("topic.archive")}</strong>
            <span>{t("topic.archiveHint")}</span>
          </span>
        </Button>
      )}
    </div>
  );
}
