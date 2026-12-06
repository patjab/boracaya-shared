import {
  ensureGuestToken,
  guestAuthHeaders,
  loginNoEvent,
  refreshGuestSession,
} from 'boracaya-shared/identity';
import { formatEventDate } from 'boracaya-shared/domain';

/**
 * A guest page's eager graph: the session helpers every page loads, and a date
 * formatter. Linking or unlinking a Google account and the event day's window
 * are only reached through a lazy route (`./shore-guest-link`), so a code-split
 * build must keep `claimIdentity`, `unlinkIdentity` and `eventDayWindow` out of
 * the chunks this entry loads (shared#219).
 */
export const exerciseGuestSession = async (eventId: string, userId: string, credential?: string) => {
  const token = await ensureGuestToken(eventId, userId);
  const headers = await guestAuthHeaders(eventId, userId);
  const refreshed = await refreshGuestSession(eventId);
  const login = credential ? await loginNoEvent(credential) : undefined;
  return { token, headers, refreshed, login, date: formatEventDate('2027-02-14') };
};

export const loadLinkRoute = () => import('./shore-guest-link');
