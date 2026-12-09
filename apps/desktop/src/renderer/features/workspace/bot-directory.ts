import type { Bot } from "@pibot/protocol";

const PAGE = 200;
/** 4,000 Bots: far past any real workspace, and still a bound on one refresh. */
const MAX_PAGES = 20;

/**
 * Looks up Bots by id from the paged list that includes archived ones. Group members keep archived
 * Bots (their history stays), and asking `bots.profile` about each of those was refused and logged
 * as a failed request on every sidebar or group refresh; one list read answers every member and
 * says which ones are archived.
 */
export async function findBots(
  ids: readonly string[],
  list: (page: { before?: string; limit: number; includeArchived: true }) => Promise<Bot[]>,
  signal: AbortSignal,
): Promise<Map<string, Bot>> {
  const wanted = new Set(ids);
  const found = new Map<string, Bot>();
  let before: string | undefined;
  for (let page = 0; wanted.size && page < MAX_PAGES; page++) {
    signal.throwIfAborted();
    const bots = await list({ ...(before ? { before } : {}), limit: PAGE, includeArchived: true });
    for (const bot of bots) if (wanted.delete(bot.id)) found.set(bot.id, bot);
    if (bots.length < PAGE) break;
    before = bots.at(-1)?.id;
  }
  return found;
}
