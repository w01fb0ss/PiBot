import type { ChatPeer } from "@pibot/client-core";
import type { EventPayloads, Message } from "@pibot/protocol";
import { useT } from "@pibot/renderer-kit";
import { useEffect, useState } from "react";
import styles from "../chat.module.css";

type Status = EventPayloads["chat.status"];
interface Notice extends Pick<Status, "botId" | "conversationId" | "messageId" | "reconnecting"> {
  runId: string;
  part?: { current: number; total: number };
}

// Capture before send returns IDs; display only after matching an actual visible message/run.
// Group/thread views can reuse this component with their own authoritative message window.
export function RunStatusNotice({ peer, messages }: { peer: ChatPeer; messages: Message[] }) {
  const t = useT();
  const [snapshot, setSnapshot] = useState<{
    peer: ChatPeer;
    entries: Map<string, Notice>;
  }>(() => ({ peer, entries: new Map() }));
  useEffect(() => {
    const entries = new Map<string, Notice>();
    setSnapshot({ peer, entries: new Map() });
    const update = (runId: string, notice?: Notice) => {
      if (notice) entries.set(runId, notice);
      else entries.delete(runId);
      while (entries.size > 128) entries.delete(entries.keys().next().value as string);
      setSnapshot({ peer, entries: new Map(entries) });
    };
    const offs = [
      peer.on("chat.status", (event) => {
        const { runId } = event;
        if (!runId || !event.messageId) return;
        const shown = event.state === "running" && (event.compacting || event.reconnecting);
        update(runId, shown ? { ...event, runId } : undefined);
      }),
      // Also starts the notice in a chat opened after the work began.
      peer.on("chat.compaction", ({ runId, current, total, ...route }) => {
        if (runId) update(runId, { ...route, runId, part: { current, total } });
      }),
    ];
    return () => {
      for (const off of offs) off();
    };
  }, [peer]);
  const visible =
    snapshot.peer === peer
      ? messages.flatMap((message) => {
          const event = message.runId ? snapshot.entries.get(message.runId) : undefined;
          return message.status === "streaming" &&
            event &&
            (!event.messageId || event.messageId === message.id) &&
            event.conversationId === message.conversationId &&
            event.botId === message.botId
            ? [event]
            : [];
        })
      : [];
  return visible.map((event) => (
    <p
      key={event.runId}
      className={`${styles.notice} ${styles.band}`}
      data-tone="info"
      role="status"
    >
      {event.reconnecting
        ? t("chat.reconnecting", {
            attempt: event.reconnecting.attempt,
            maxAttempts: event.reconnecting.maxAttempts,
          })
        : event.part
          ? t("chat.compactingPart", event.part)
          : t("chat.compacting")}
    </p>
  ));
}
