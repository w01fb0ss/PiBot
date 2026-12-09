// Maps the repository's fixed refusal messages to the reason codes the window and logs show.

/**
 * `memory_quota`: an edit would overfill the resident layer (moving a note to reference frees it).
 * `memory_full`: a new note fits in neither layer, so something has to be deleted or archived.
 * `memory_unavailable`: the Bot, note or source it names is gone or outside the caller's reach.
 */
export function storageErrorCode(
  message: string,
): "memory_quota" | "memory_full" | "memory_unavailable" | undefined {
  if (message === "Memory quota exceeded") return "memory_quota";
  if (message === "Memory notebook full" || message === "Reference memory quota exceeded")
    return "memory_full";
  if (
    [
      "Unknown owned memory",
      "Unknown active Bot",
      "Source message is outside Bot conversations",
      "Proposal target no longer exists",
    ].includes(message)
  )
    return "memory_unavailable";
  return undefined;
}
