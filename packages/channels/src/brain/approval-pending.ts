import { z } from "zod";
import type { ChannelKernelPort } from "./context.ts";

const PAGE = 200;
/** Beyond this many pending approvals the sweep gives up rather than guess. */
const MAX_PAGES = 25;
const Page = z.array(z.object({ id: z.string() }));

/**
 * Every approval the kernel still waits on (live or paused), or undefined when the list could not
 * be read completely: a partial list must never make a live card look stale.
 */
export async function pendingApprovalIds(
  kernel: ChannelKernelPort,
  accountId: string,
  signal: AbortSignal,
): Promise<Set<string> | undefined> {
  const ids = new Set<string>();
  let before: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const items = Page.parse(
      await kernel.dispatch(
        "approvals.pending",
        { limit: PAGE, ...(before ? { before } : {}) },
        { deviceId: `channel:${accountId}`, signal },
      ),
    );
    for (const item of items) ids.add(item.id);
    if (items.length < PAGE) return ids;
    before = items.at(-1)?.id;
  }
  return undefined;
}
