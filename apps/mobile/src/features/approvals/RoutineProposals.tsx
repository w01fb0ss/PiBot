import { useRouter } from "expo-router";
import { useConversations } from "../conversations/conversations-context.tsx";
import { useApprovals } from "./approvals-context.tsx";
import { RoutineProposalCard } from "./RoutineProposalCard.tsx";
import type { OpenProposal } from "./routine-proposals.ts";

/** The approvals tab's part for routine proposals: the chat's card, plus a way to that chat. */
export function RoutineProposals() {
  const router = useRouter(),
    conversations = useConversations(),
    { proposals } = useApprovals();
  const chatOf = (item: OpenProposal) => {
    const group = conversations.rows.find(
      (row) => row.kind === "group" && !!item.conversationId && row.topicId === item.conversationId,
    );
    return group ?? conversations.find("bot", item.proposal.botId);
  };
  return (
    <>
      {proposals.items.map((item) => {
        const chat = chatOf(item);
        return (
          <RoutineProposalCard
            key={item.proposal.id}
            proposal={item.proposal}
            onOpenChat={
              chat ? () => router.push(`/conversation/${chat.kind}/${chat.id}`) : undefined
            }
          />
        );
      })}
    </>
  );
}
