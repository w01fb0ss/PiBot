import type { InboxItem, RoutineProposal } from "@pibot/protocol";
import { RpcError } from "@pibot/protocol";
import { useRuntime } from "../../runtime/context.tsx";
import type { MobileRuntime } from "../../runtime/runtime.ts";
import { useRemoteValue } from "../chat/controls/use-remote-value.ts";

export type OpenProposal = Extract<InboxItem, { kind: "routine_proposal" }>;
type Caller = Pick<MobileRuntime, "call">;

/** Whether accepting gives the routine standing permissions (the phone's unlock gates those). */
export const grantsPermissions = (proposal: RoutineProposal) =>
  (proposal.payload.draft.preauth?.length ?? 0) > 0;

/**
 * Missing details can only be filled in the computer's editor; the brain refuses an accept
 * without them, so the phone does not offer one.
 */
export const needsComputer = (proposal: RoutineProposal) =>
  proposal.payload.missingFields.length > 0;

/** The computer's current copy; it decides whether the card is still open. */
async function current(c: Caller, proposal: RoutineProposal, signal: AbortSignal) {
  const [found] = await c.call("routines.proposals", { id: proposal.id }, signal);
  // The same ownership check as the desktop card: a different Bot or message is not this card.
  if (!found || found.botId !== proposal.botId || found.messageId !== proposal.messageId)
    throw new Error("routine_proposal_unavailable");
  return found;
}

function settled(proposal: RoutineProposal): never {
  throw new Error(
    proposal.status === "expired" ? "routine_proposal_expired" : "routine_proposal_handled",
  );
}

/**
 * Confirm or decline through the same `routines.proposal.resolve` as the desktop card, with the
 * card exactly as proposed (the gateway refuses edits). Accepting a card that grants permissions
 * first asks for the phone's own unlock, then re-reads the card: the computer may have handled
 * it meanwhile.
 */
export async function resolveProposal(
  c: Caller,
  proposal: RoutineProposal,
  accept: boolean,
  unlock: (signal: AbortSignal) => Promise<void>,
  signal: AbortSignal,
) {
  let latest = await current(c, proposal, signal);
  if (latest.status !== "open") settled(latest);
  if (accept && needsComputer(latest)) throw new Error("routine_proposal_missing");
  if (accept && grantsPermissions(latest)) {
    await unlock(signal);
    latest = await current(c, proposal, signal);
    if (latest.status !== "open") settled(latest);
    // What the person unlocked for must still be what gets granted.
    if (JSON.stringify(latest.payload) !== JSON.stringify(proposal.payload))
      throw new Error("routine_proposal_unavailable");
  }
  try {
    // Creating waits for the Bot's chat to take the confirmation notice, like the desktop card.
    const result = await c.call(
      "routines.proposal.resolve",
      { proposalId: latest.id, accept },
      signal,
      60_000,
    );
    if (result.proposal.id !== latest.id || result.proposal.botId !== latest.botId)
      throw new Error("routine_proposal_unavailable");
    return result.proposal;
  } catch (error) {
    // "Unavailable" also covers a card the computer settled first: say which.
    if (error instanceof RpcError && error.message === "routine_proposal_unavailable") {
      const now = await current(c, proposal, signal).catch(() => undefined);
      if (now && now.status !== "open") settled(now);
    }
    throw error;
  }
}

/**
 * Open proposals for the approvals tab and its badge, as the computer's inbox lists them. An
 * older computer cannot answer them from the phone, so none are listed there.
 */
export function useRoutineProposalsState() {
  const runtime = useRuntime();
  const supported = runtime.supportsRoutineProposals();
  const state = useRemoteValue(
    supported ? "routineproposals" : undefined,
    async (signal) => {
      const items = await runtime.call(
        "inbox.list",
        { kind: "routine_proposal", limit: 20 },
        signal,
      );
      return items.flatMap((item) =>
        item.kind === "routine_proposal" && item.proposal.status === "open" ? [item] : [],
      );
    },
    ["inbox.changed", "routines.changed"],
  );
  return { items: supported ? (state.value ?? []) : [], load: state.load };
}
