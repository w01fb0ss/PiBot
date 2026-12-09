import { setTimeout as delay } from "node:timers/promises";
import { ChannelError } from "./adapters/types.ts";

/** Minimum spacing between outbound writes in the same chat to stay inside platform burst limits. */
const MIN_GAP_MS = 120;
const MAX_RATE_RETRIES = 3;
const MAX_RETRY_WAIT_MS = 30_000;
const MAX_QUEUE_PER_CHAT = 64;

interface ChatLane {
  tail: Promise<void>;
  pending: number;
  lastAt: number;
}

/**
 * Per-chat serialized outbound queue with rate-limit backoff. Keeps sends and edits in one chat
 * strictly ordered without blocking other chats.
 */
export class OutboundQueue {
  private readonly lanes = new Map<string, ChatLane>();
  private disposed = false;

  enqueue<T>(key: string, signal: AbortSignal, task: () => Promise<T>): Promise<T> {
    if (this.disposed || signal.aborted) return Promise.reject(new ChannelError("internal"));
    const lane = this.lanes.get(key) ?? { tail: Promise.resolve(), pending: 0, lastAt: 0 };
    if (lane.pending >= MAX_QUEUE_PER_CHAT)
      return Promise.reject(new ChannelError("rate_limited", 5));
    lane.pending++;
    this.lanes.set(key, lane);

    const run = async (): Promise<T> => {
      if (this.disposed || signal.aborted) throw new ChannelError("internal");
      const gap = lane.lastAt + MIN_GAP_MS - Date.now();
      if (gap > 0) await delay(gap, undefined, { signal }).catch(() => {});
      let attempt = 0;
      while (true) {
        if (this.disposed || signal.aborted) throw new ChannelError("internal");
        try {
          const result = await task();
          lane.lastAt = Date.now();
          return result;
        } catch (error) {
          if (
            error instanceof ChannelError &&
            error.failure === "rate_limited" &&
            attempt < MAX_RATE_RETRIES &&
            !signal.aborted
          ) {
            attempt++;
            const waitMs = Math.min(
              Math.max((error.retryAfter ?? attempt * 2) * 1000, 1000),
              MAX_RETRY_WAIT_MS,
            );
            await delay(waitMs, undefined, { signal }).catch(() => {});
            continue;
          }
          throw error;
        }
      }
    };

    const resultPromise = lane.tail.then(run, run);
    const cleanup = () => {
      lane.pending--;
      if (lane.pending <= 0 && this.lanes.get(key) === lane) this.lanes.delete(key);
    };
    lane.tail = resultPromise.then(cleanup, cleanup);
    return resultPromise;
  }

  dispose() {
    this.disposed = true;
    this.lanes.clear();
  }
}
