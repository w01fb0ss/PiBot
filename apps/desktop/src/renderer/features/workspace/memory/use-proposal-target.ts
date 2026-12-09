import type { Memory, MemoryProposal } from "@pibot/protocol";
import { useRpc, useRpcEvent } from "@pibot/renderer-kit";
import { useEffect, useState } from "react";

export type ProposalTarget =
  | { status: "none" }
  | { status: "loading" }
  | { status: "failed" }
  | { status: "gone" }
  | { status: "ready"; memory: Memory };

/**
 * The one note an update / remove suggestion changes, read by the suggestion's id. A list page
 * cannot stand in for it: a notebook with hundreds of imported notes, most in the reference
 * layer, keeps the target far past the first page.
 */
export function useProposalTarget(
  proposal: Pick<MemoryProposal, "id" | "action" | "memoryId" | "status">,
) {
  const { peer } = useRpc();
  const needed =
    proposal.status === "pending" && (proposal.action === "update" || proposal.action === "remove");
  const [reads, setReads] = useState(0);
  const [state, setState] = useState<{ id: string; key: string; target: ProposalTarget }>();
  const key = `${proposal.id}:${reads}`;
  useEffect(() => {
    if (!needed || !peer) return;
    let active = true;
    peer.call("memory.proposalTarget", { proposalId: proposal.id }).then(
      ({ memory }) => {
        if (!active) return;
        // An archived note is as gone as a deleted one: resolving would change nothing live.
        setState({
          id: proposal.id,
          key,
          target: memory && !memory.archivedAt ? { status: "ready", memory } : { status: "gone" },
        });
      },
      () => {
        // A failed read keeps confirmation disabled; the card offers Retry for a fresh read.
        if (active) setState({ id: proposal.id, key, target: { status: "failed" } });
      },
    );
    return () => {
      active = false;
    };
  }, [needed, peer, proposal.id, key]);
  // Only an edit to this very note (or a cleared notebook) can change what the card shows.
  useRpcEvent("memory.changed", (event) => {
    if (!needed) return;
    if (event.reason === "cleared" || (event.memoryId && event.memoryId === proposal.memoryId))
      setReads((count) => count + 1);
  });
  const target: ProposalTarget = !needed
    ? { status: "none" }
    : state?.key === key
      ? state.target
      : // A re-read after an edit keeps showing the last answer instead of flickering to loading.
        state?.id === proposal.id && state.target.status !== "failed"
        ? state.target
        : { status: "loading" };
  return { target, retry: () => setReads((count) => count + 1) };
}
