import { useCallback, useEffect, useRef, useState } from 'react';
import { GuardedState } from '../data';
import { CachedLoadHandle, createCachedLoad, DEFAULT_CACHE_TTL_MS, seedFromCache } from '../cache';

/**
 * The React binding of the guarded-load contract (admin#159): GuardedState
 * plus the shared per-event cache — so screen hooks get load/error state and
 * tab bounces stop being cold fetches.
 *
 * - `key` is the cache identity (key per eventId+resource, e.g.
 *   `${eventId}/guests`). A fresh hit renders instantly with no fetch; a
 *   stale hit renders instantly while a background refresh runs; a miss
 *   follows the plain guarded contract (loading, then data or error).
 * - Changing `key` disposes the old handle, which ABORTS the old key's
 *   in-flight fetch — thread the provided AbortSignal into getJson/sendJson.
 * - `reload` invalidates the key and refetches — it reliably hits the
 *   network, never a cache no-op. (A write that affects OTHER keys still
 *   calls invalidateCache(prefix) itself.)
 */
export function useCachedLoad<T>(
  key: string,
  load: (signal: AbortSignal) => Promise<T>,
  errorMessage: string,
  opts: { ttlMs?: number } = {},
): GuardedState<T> & { reload: () => void } {
  const ttlMs = opts.ttlMs ?? DEFAULT_CACHE_TTL_MS;
  // State is stored WITH the key it belongs to. Seeding from the cache means
  // a cached value paints on the very first render (no one-frame spinner on
  // a tab bounce), and the key tag lets the render below detect a key switch
  // before the effect has re-run.
  const [entry, setEntry] = useState<{ key: string; state: GuardedState<T> }>(() => ({
    key,
    state: seedFromCache<T>(key, ttlMs),
  }));

  // Always call the latest load, not the one captured when the key last
  // changed — the handle stays per-key, but the loader never goes stale.
  const loadRef = useRef(load);
  loadRef.current = load;

  const handleRef = useRef<CachedLoadHandle | null>(null);

  useEffect(() => {
    const handle = createCachedLoad<T>({
      key,
      ttlMs,
      load: (signal) => loadRef.current(signal),
      set: (state) => setEntry({ key, state }),
      errorMessage,
    });
    handleRef.current = handle;
    handle.run();
    // Disposing on key change / unmount stops state writes AND aborts the
    // in-flight fetch of the old key (the #159 abort item).
    return () => {
      handle.dispose();
    };
    // errorMessage is a static UX string at every call site; re-keying the
    // handle on it would abort and refetch for a copy change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ttlMs]);

  const reload = useCallback(() => handleRef.current?.reload(), []);

  // When `key` changes, the component renders once BEFORE the effect swaps
  // handles — deriving from the NEW key's cache seed at render time means
  // that frame shows the new key's cached value (or its loading state), never
  // a flash of the previous key's data.
  const state = entry.key === key ? entry.state : seedFromCache<T>(key, ttlMs);

  return { ...state, reload };
}
