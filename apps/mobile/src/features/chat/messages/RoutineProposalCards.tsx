import type { Message } from "@pibot/protocol";
import { Text } from "react-native";
import { useLinkState, useRuntime, useText } from "../../../runtime/context.tsx";
import { type } from "../../../theme/scale.ts";
import { useColors } from "../../../theme/use-theme.ts";
import { Button, ListCard } from "../../../ui/controls.tsx";
import { RoutineProposalCard } from "../../approvals/RoutineProposalCard.tsx";
import { useRemoteValue } from "../controls/use-remote-value.ts";

/** Whether this reply proposed a routine (only then is there a card to read), as on the desktop. */
export function proposedRoutine(message: Message) {
  return (
    message.role === "assistant" && !!message.tools?.some((tool) => tool.tool === "routine_propose")
  );
}

/**
 * The routine proposal cards under the reply that made them. The Bot's text asks to confirm on
 * the card; before this the phone showed no card at all, so the request was a dead end there.
 */
export function RoutineProposalCards({ message }: { message: Message }) {
  const runtime = useRuntime(),
    t = useText(),
    colors = useColors(),
    online = useLinkState().status === "online";
  const supported = runtime.supportsRoutineProposals();
  const list = useRemoteValue(
    supported ? `routineproposals:${message.id}` : undefined,
    async (signal) => {
      const items = await runtime.call(
        "routines.proposals",
        { messageId: message.id, ...(message.botId ? { botId: message.botId } : {}), limit: 20 },
        signal,
      );
      return items.filter((item) => item.messageId === message.id);
    },
    ["routines.changed", "inbox.changed"],
  );
  // Offline says nothing new: the chat already marks the link, and support is unknown then.
  if (!online) return null;
  if (!supported)
    return (
      <ListCard flush style={{ padding: 14 }}>
        <Text style={[type.preview, { color: colors.text2 }]}>{t("rpOlderComputer")}</Text>
      </ListCard>
    );
  if (list.action.error && !list.value)
    return (
      <ListCard flush style={{ padding: 14, gap: 8 }}>
        <Text style={[type.preview, { color: colors.text2 }]}>{t("rpLoadFailed")}</Text>
        <Button title={t("rpRetry")} onPress={() => void list.load()} />
      </ListCard>
    );
  return (
    <>
      {list.value?.map((proposal) => (
        <RoutineProposalCard key={proposal.id} proposal={proposal} flush />
      ))}
    </>
  );
}
