/** Browser identity and guest-token operations. UI controls live in `boracaya-shared/ui`. */
export { authHeaders, getEmail, getIdToken, initAuth, signOut, } from '../auth.js';
export { idTokenExpiresInSeconds } from '../authToken.js';
export { isOrganizerApiUrl, isPlatformApiUrl } from '../apiHosts.js';
export { clearGuestToken, ensureGuestToken, hasGuestSession, exchangeInvitationToken, exchangeLegacyInvite, guestAuthHeaders, guestLinkedEmail, guestSubjectFromToken, guestTokenExpiresInSeconds, loginNoEvent, refreshGuestSession, } from '../guestAuth.js';
// The Google link (shared#219): its own module, so a page that never links or unlinks an
// account does not ship it.
export { claimIdentity, unlinkIdentity } from '../identityLink.js';
