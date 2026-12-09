import type { ChatPeer } from "@pibot/client-core";
import type { Bot } from "@pibot/protocol";
import { useEffect, useState } from "react";

/** Group attachment entry must not start or prewarm any of its members. */
export function useAgentImageCapabilities(peer: ChatPeer, members: Bot[], conversationId: string) {
  const ids = JSON.stringify(members.filter((bot) => bot.kind === "agent").map((bot) => bot.id));
  const [capabilities, setCapabilities] = useState<Partial<Record<string, boolean | null>>>({});
  useEffect(() => {
    const botIds: string[] = JSON.parse(ids);
    const controller = new AbortController();
    const requests = new Map<string, number>();
    const read = (botId: string) => {
      const revision = (requests.get(botId) ?? 0) + 1;
      requests.set(botId, revision);
      const currentRequest = () => !controller.signal.aborted && requests.get(botId) === revision;
      void peer
        .call(
          "externalAgents.sessionOptions",
          { botId, conversationId },
          { signal: controller.signal },
        )
        .then(({ acceptsImages }) => {
          if (currentRequest())
            setCapabilities((current) => ({ ...current, [botId]: acceptsImages ?? null }));
        })
        .catch(() => {
          // An unreachable or older brain leaves the run to decide.
          if (currentRequest()) setCapabilities((current) => ({ ...current, [botId]: null }));
        });
    };
    const unsubscribe = peer.on("externalAgents.optionsChanged", (event) => {
      if (!event.conversationId && botIds.includes(event.botId)) read(event.botId);
    });
    setCapabilities({});
    for (const botId of botIds) read(botId);
    return () => {
      controller.abort();
      unsubscribe();
    };
  }, [peer, ids, conversationId]);
  return capabilities;
}
