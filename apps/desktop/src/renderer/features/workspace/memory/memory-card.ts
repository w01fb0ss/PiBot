import type { MemoryProposal, MemoryProposalDestination } from "@pibot/protocol";

/**
 * Where an approved proposal lands. The brain fills `card.destination`; older brains (or rows a
 * group screen builds itself) may not, so the same rule is applied here from the scope fields.
 */
export function memoryProposalDestination(proposal: MemoryProposal): MemoryProposalDestination {
  if (proposal.card?.destination) return proposal.card.destination;
  if (proposal.projectPath && proposal.projectDiff) return "project_agents_md";
  if (proposal.scope === "project") return "project_db";
  if (proposal.scope === "user" || proposal.scope === "group") return proposal.scope;
  return "bot";
}

/** The project folder's own name, so the card can say 「PiBot_web」 instead of a full path. */
export function memoryProposalFolder(proposal: MemoryProposal): string {
  const path = proposal.card?.fileChange?.path ?? proposal.projectPath ?? "";
  // Both separators: Windows paths (drive letters, UNC shares) arrive with backslashes.
  const parts = path.split(/[/\\]+/).filter(Boolean);
  return parts.at(-2) ?? parts.at(-1) ?? "";
}

/** The short, plain heading for a proposal; `ask` adds the Bot's name for the inbox header. */
export function memoryProposalHeadingKey(proposal: MemoryProposal, form: "heading" | "ask") {
  if (proposal.comparison?.conflict) return `workspace.memoryCard.${form}.conflict` as const;
  if (proposal.comparison) return `workspace.memoryCard.${form}.duplicate` as const;
  const action = proposal.action;
  if (action !== "add") return `workspace.memoryCard.${form}.${action}` as const;
  const destination = memoryProposalDestination(proposal);
  const where =
    destination === "project_agents_md" || destination === "project_db" ? "project" : destination;
  return `workspace.memoryCard.${form}.add.${where}` as const;
}
