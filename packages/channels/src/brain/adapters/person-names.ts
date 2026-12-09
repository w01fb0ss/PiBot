// Cache names per live account, including misses. Anonymous senders and permission errors
// must not create an unbounded directory request queue or hold up interactive acknowledgments.
const MAX_NAMES = 500;
const MAX_PENDING = 8;
const NAME_TTL_MS = 30 * 60_000;
const MISS_TTL_MS = 60_000;
const LOOKUP_TIMEOUT_MS = 800;

function untilAbort(promise: Promise<string | undefined>, signal: AbortSignal) {
  return new Promise<string | undefined>((resolve) => {
    const done = (value: string | undefined) => {
      signal.removeEventListener("abort", aborted);
      resolve(value);
    };
    const aborted = () => done(undefined);
    // Attach both handlers even on cancellation, so a late network failure is harmless.
    promise.then(done, aborted);
    if (signal.aborted) aborted();
    else signal.addEventListener("abort", aborted, { once: true });
  });
}

/** Lazily refresh on use; the names never survive replacement of this account connection. */
export function personNameResolver(
  lifetime: AbortSignal,
  lookup: (id: string, signal: AbortSignal) => Promise<string | undefined>,
) {
  const cache = new Map<string, { name?: string; expiresAt: number }>();
  const pending = new Map<string, Promise<string | undefined>>();
  return async (id: string, caller: AbortSignal): Promise<string | undefined> => {
    const signal = AbortSignal.any([lifetime, caller]);
    if (signal.aborted || !id) return undefined;
    const cached = cache.get(id);
    if (cached && cached.expiresAt > Date.now()) {
      cache.delete(id);
      cache.set(id, cached);
      return cached.name;
    }
    const existing = pending.get(id);
    if (existing) return untilAbort(existing, signal);
    if (pending.size >= MAX_PENDING) return undefined;

    const bounded = AbortSignal.any([signal, AbortSignal.timeout(LOOKUP_TIMEOUT_MS)]);
    const request = untilAbort(lookup(id, bounded), bounded)
      .then((rawName) => {
        const value = rawName?.trim().slice(0, 200);
        const name = value && value !== id ? value : undefined;
        if (!signal.aborted) {
          cache.delete(id);
          cache.set(id, { name, expiresAt: Date.now() + (name ? NAME_TTL_MS : MISS_TTL_MS) });
          if (cache.size > MAX_NAMES) {
            const oldest = cache.keys().next().value;
            if (oldest !== undefined) cache.delete(oldest);
          }
        }
        return name;
      })
      .finally(() => pending.delete(id));
    pending.set(id, request);
    return request;
  };
}
