import { GuardedState } from '../data';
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
export declare function useCachedLoad<T>(key: string, load: (signal: AbortSignal) => Promise<T>, errorMessage: string, opts?: {
    ttlMs?: number;
}): GuardedState<T> & {
    reload: () => void;
};
