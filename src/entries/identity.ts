/** Browser identity and guest-token operations. UI controls live in `boracaya-shared/ui`. */
export {
  authHeaders,
  getEmail,
  getIdToken,
  initAuth,
  signOut,
} from '../auth';
export type { AuthApp } from '../auth';
export { idTokenExpiresInSeconds } from '../authToken';
export { isOrganizerApiUrl, isPlatformApiUrl } from '../apiHosts';
export {
  clearGuestToken,
  ensureGuestToken,
  hasGuestSession,
  exchangeInvitationToken,
  exchangeLegacyInvite,
  guestAuthHeaders,
  guestLinkedEmail,
  guestSubjectFromToken,
  guestTokenExpiresInSeconds,
  loginNoEvent,
  refreshGuestSession,
} from '../guestAuth';
export type {
  GuestSessionRefresh,
  InvitationExchange,
  NoEventLoginChoice,
  NoEventLoginResult,
} from '../guestAuth';
// The Google link (shared#219): its own module, so a page that never links or unlinks an
// account does not ship it.
export { claimIdentity, unlinkIdentity } from '../identityLink';
export type { ClaimCandidate, ClaimResult, UnlinkCredentialProblem, UnlinkResult } from '../identityLink';
