// The guest's Google link: the identity claim (POST /events/{eventId}/auth/claim) and the
// unlink (POST /events/{eventId}/auth/unlink), split out of guestAuth.ts (shared#219). Every
// guest page loads the session helpers there; these are called only from the screens that
// link or unlink an account, so a consumer that loads those lazily ships them there. Both
// share guestAuth.ts's session cache through its @internal helpers, and the `identity` entry
// and the root re-export them unchanged. Like guestAuth.ts, nothing here touches storage
// at import time.
import {
  cacheGenerationNow, displayNameField, guestAuthHeaders, guestSubjectFromToken, noteUnlinked, readStored,
  received, supersedeInFlightExchanges, writeStored,
} from './guestAuth';
import { discardBody } from './discardBody';
import { GuestEventApi } from './publicApi';

// ---- identity claim / Google-first login (cdk#438 + cdk#439, #373 D2–D5) -------------
//
// POST /events/{eventId}/auth/claim, two lanes on one route (event-scoped, cdk#427):
//   * WITH userId (an invite session): bind/merge the Google email onto the invite's
//     canonical identity — the "link my Google account" affordance.
//   * WITHOUT userId: Google-first login — the verified email resolves to this event's
//     matching guest identities (guided zero-match, mint, or a labelled chooser 409).
// Either lane retries with chooseUserId after the guest picks from the chooser.
// On success the minted guest token is cached here (same shape the reservations calls
// read), and the caller is handed the CANONICAL userId to remember as the session
// identity (it may differ from the invite link's id after a merge).
//
// cdk#1763: the userId lane PROVES the invite session. A bare userId is a public
// identifier (cdk#1566), so the claim carries this guest's own session as
// `Authorization: Bearer <guest JWT>` — the same header the reservations calls send.
// And it never REPLACES a bound Google any more (the #1566 B2 decision): an identity
// already linked to a different account answers 409 with no `candidates`, which is
// "unlink first" (`unlinkIdentity`, then claim again), not a chooser.
//
// cdk#2759: a claim may carry `previousCredential`, a Google ID token for the account the
// identity is linked to now (switching in one call: the old account comes off and the new
// one goes on together) or was linked to last (linking a different account after an
// unlink). An identity whose last account was a different one answers 409 with
// `code: "PREVIOUS_ACCOUNT_REQUIRED"` until the claim carries it, and a claim whose
// `previousCredential` is for neither account answers 409 with
// `code: "PREVIOUS_CREDENTIAL_MISMATCH"`; a backend from before cdk#2759 ignores the field.

/** One chooser option (cdk#452): label is event-scoped — this event's guest name or a generic fallback. */
export interface ClaimCandidate {
  userId: string;
  label: string;
}

export type ClaimResult =
  /** Token minted + cached; `userId` is the canonical identity to remember, and
   *  `linkedEmail` is the account now linked to it (cdk#637). `displayName` (shore#503)
   *  is the guest's name as this event knows it, present only when the server named one. */
  | { kind: 'ok'; userId: string; claimed: boolean; linkedEmail: string | null; displayName?: string }
  /** #373 D5 zero-match: no invitation for this email — guide to the invite link. */
  | { kind: 'none' }
  /** #373 D4 multi-match: present the chooser, then re-call with `chooseUserId`. */
  | { kind: 'chooser'; candidates: ClaimCandidate[] }
  /** cdk#1763 (the #1566 B2 decision): this invitation is already linked to a DIFFERENT
   *  Google account, and a claim never replaces it. Switching accounts is unlink-then-link:
   *  `unlinkIdentity`, then claim again. Nothing was bound and no token was minted.
   *  Only the invite-session lane (`userId` set) answers this. */
  | { kind: 'unlinkFirst' }
  /** cdk#2759: nothing is linked now, but the invitation was last linked to a DIFFERENT
   *  Google account, and linking another needs that account too: claim again with its
   *  credential as `previousCredential`. `invalid` when the `previousCredential` sent did
   *  not verify. `mismatch` when it verified for an account that is neither the one linked
   *  now nor the one linked last (on a switch too: the account to sign in with is the one
   *  linked now). Nothing was bound and no token was minted. Invite-session lane only. */
  | { kind: 'previousAccountRequired'; invalid?: true; mismatch?: true }
  /** The Google credential was rejected (401). */
  | { kind: 'invalid' }
  /** Anything else (network failure, 4xx/5xx) — safe to offer a retry. `code` is the
   *  server's error code when its answer's JSON body carried one (a non-empty string), so
   *  the caller can choose its copy; absent for a network failure or a body without one. */
  | { kind: 'error'; code?: string };

/** The error result for an HTTP answer whose parsed body is `parsed`: with the body's
 *  `code` when it carries a non-empty string one. */
const errorResult = (parsed: unknown): ClaimResult => {
  const code = refusalCode(parsed);
  return code ? { kind: 'error', code } : { kind: 'error' };
};

export async function claimIdentity(params: {
  /** The SPA's path tenant (cdk#427): candidates/labels are scoped to this event (cdk#452). */
  eventId: string;
  credential: string;
  userId?: string;
  chooseUserId?: string;
  /** cdk#2759: a Google ID token for the account linked now or last (see above). */
  previousCredential?: string;
}): Promise<ClaimResult> {
  try {
    const { eventId, ...body } = params;
    const res = await fetch(GuestEventApi.claim(eventId), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await claimProof(eventId, params.userId)) },
      body: JSON.stringify(body),
    });
    if (res.status === 200) {
      // The response's userId is the CANONICAL identity — after a merge it differs
      // from params.userId (the invite link's provisional id); never conflate them.
      const { token, exp, userId: canonicalUserId, claimed, linkedEmail, displayName } = (await res.json()) as {
        token: string;
        exp: number;
        userId: string;
        claimed?: boolean;
        linkedEmail?: string | null;
        displayName?: unknown;
      };
      supersedeInFlightExchanges(); // invalidate any in-flight exchange for the old identity
      writeStored(received({ token, exp, userId: canonicalUserId, eventId, linkedEmail: linkedEmail ?? null }));
      return {
        kind: 'ok', userId: canonicalUserId, claimed: claimed === true, linkedEmail: linkedEmail ?? null,
        ...displayNameField(displayName),
      };
    }
    if (res.status === 404 || res.status === 401) {
      await discardBody(res);
      return res.status === 404 ? { kind: 'none' } : { kind: 'invalid' };
    }
    if (res.status === 403 && params.userId && params.previousCredential) {
      const parsed: unknown = await res.json().catch(() => null);
      if (refusalCode(parsed) === 'PREVIOUS_CREDENTIAL_INVALID') {
        return { kind: 'previousAccountRequired', invalid: true };
      }
      return errorResult(parsed);
    }
    if (res.status === 409) {
      // Any body that is not an object (unparseable, `null`, a bare value) has no candidates.
      const parsed: unknown = await res.json().catch(() => null);
      if (params.userId && refusalCode(parsed) === 'PREVIOUS_ACCOUNT_REQUIRED') {
        return { kind: 'previousAccountRequired' };
      }
      if (params.userId && params.previousCredential && refusalCode(parsed) === 'PREVIOUS_CREDENTIAL_MISMATCH') {
        return { kind: 'previousAccountRequired', mismatch: true };
      }
      const candidates = parsed && typeof parsed === 'object'
        ? (parsed as { candidates?: unknown }).candidates
        : undefined;
      if (Array.isArray(candidates) && candidates.length > 0) {
        return { kind: 'chooser', candidates: candidates as ClaimCandidate[] };
      }
      // No one to choose between: the B2 refusal (cdk#1763). It is only ever the answer
      // to an invite-session claim; on the login lane a candidate-less 409 is not a state
      // the guest can act on, so it is a retryable error rather than an empty chooser.
      return params.userId ? { kind: 'unlinkFirst' } : errorResult(parsed);
    }
    const parsed: unknown = await res.json().catch(() => null);
    return res.ok ? { kind: 'error' } : errorResult(parsed);
  } catch {
    return { kind: 'error' };
  }
}

/** The `code` of a refusal body, when it is an object that carries a string one. */
function refusalCode(parsed: unknown): string | undefined {
  const code = parsed && typeof parsed === 'object' ? (parsed as { code?: unknown }).code : undefined;
  return typeof code === 'string' ? code : undefined;
}

/**
 * The invite-session proof for the claim's userId lane (cdk#1763): this guest's own
 * session as a bearer header, ensured the way every reservations call ensures it.
 * The login lane (no userId) has no session to prove and sends none.
 *
 * Backward compatible both ways. A backend from before cdk#1763 reads no header on
 * this route (the gateway's CORS preflight already allows `Authorization`, which
 * `/auth/unlink` relies on), so the header is inert there. And this never throws or
 * fails the claim: no session (storage unavailable, the legacy lane closed, a failed
 * exchange) sends no header — the request every client sent before — which a cdk#1763
 * backend still accepts through the legacy grace period.
 */
async function claimProof(
  eventId: string,
  userId: string | undefined,
): Promise<Record<string, string>> {
  if (!userId) return {};
  try {
    return await guestAuthHeaders(eventId, userId);
  } catch {
    return {};
  }
}

// ---- in-UI unlink (cdk#637) ---------------------------------------------------------
//
// POST /events/{eventId}/auth/unlink — remove the caller's single primary Google. AUTH:
// the cached guest JWT (there is no APIGW authorizer on the auth lanes; the token's own
// `sub` scopes the unlink server-side, so a caller can only unlink their own identity),
// and, where the server asks for it (cdk#2759), a Google ID token for the account that is
// linked, sent as the body's `credential`. A server that does not ask ignores the body.
// The guest stays signed in: the linked-Google marker is cleared, so the gated-screen
// toggle flips back to "Link", and when the answer carries a session (`token`, `exp`) it
// replaces the cached one, which the server no longer renews after an unlink.
// Sign-in-with-Google stops resolving to them until they link again; their invite link
// still works.

/** Why the server would not unlink with the credential it was given (cdk#2759): none was
 *  sent, it did not verify, or it is for a different account than the linked one. */
export type UnlinkCredentialProblem = 'required' | 'invalid' | 'mismatch';

export type UnlinkResult =
  /** The binding was removed (or was already absent) — the identity is now unlinked. */
  | { kind: 'ok' }
  /** No cached token, or the server rejected it (401): the SPA should send the guest back
   *  through their invite link. */
  | { kind: 'unauthenticated' }
  /** Anything else (network failure, 4xx/5xx) — safe to offer a retry. `credential` is
   *  present when the server answered that the unlink needs a Google credential for the
   *  linked account: ask the guest to sign in with that account and call again with the
   *  ID token. The session is unaffected. */
  | { kind: 'error'; credential?: UnlinkCredentialProblem };

/** The service's 403 body `code` for an unlink it refused over the credential, or null for
 *  any other 403 (a body that is not the service's JSON included). */
async function unlinkCredentialProblem(res: Response): Promise<UnlinkCredentialProblem | null> {
  const code = refusalCode(await res.json().catch(() => null));
  if (code === 'CREDENTIAL_REQUIRED') return 'required';
  if (code === 'CREDENTIAL_INVALID') return 'invalid';
  if (code === 'CREDENTIAL_MISMATCH') return 'mismatch';
  return null;
}

/**
 * Unlink the guest's Google account on `eventId`. `credential` is a Google ID token for
 * the account that is linked (the guest signs in with it to confirm); without one the
 * call is sent with no body, as before.
 */
export async function unlinkIdentity(eventId: string, credential?: string): Promise<UnlinkResult> {
  const stored = readStored(eventId);
  // The token must be THIS event's (auth is event-scoped, cdk#427) and unexpired-ish;
  // the server re-verifies, so this is only a fast local guard against a pointless call.
  if (!stored || !stored.token) return { kind: 'unauthenticated' };
  const generation = cacheGenerationNow();
  try {
    const res = await fetch(GuestEventApi.unlink(eventId), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${stored.token}` },
      ...(credential ? { body: JSON.stringify({ credential }) } : {}),
    });
    if (res.status === 200) {
      // `noteUnlinked` tells a refresh still in flight that its linkedEmail predates this
      // unlink; it is bumped before the body is read so a refresh that ends meanwhile
      // already knows.
      noteUnlinked();
      const fresh = await unlinkSession(res);
      // shore#395: act on the entry cached NOW, read after the body with no await before
      // the write — a refresh that landed meanwhile renewed the token, a sign-out removed
      // the entry, a claim or login replaced it, and writing an earlier read back would
      // undo any of them.
      const current = readStored(eventId);
      if (current && current.userId === stored.userId) {
        // The answer's own session (cdk#2759), when it carries one for this same identity
        // and no claim or login replaced the cache meanwhile: it is the one the server
        // goes on renewing. Otherwise the cached token is kept and only the marker cleared.
        writeStored(fresh && generation === cacheGenerationNow()
            && guestSubjectFromToken(fresh.token) === stored.userId
          ? received({ ...fresh, userId: stored.userId, eventId, linkedEmail: null })
          : { ...current, linkedEmail: null });
      }
      return { kind: 'ok' };
    }
    if (res.status === 403) {
      const problem = await unlinkCredentialProblem(res);
      return problem ? { kind: 'error', credential: problem } : { kind: 'error' };
    }
    await discardBody(res);
    return res.status === 401 ? { kind: 'unauthenticated' } : { kind: 'error' };
  } catch {
    return { kind: 'error' };
  }
}

/** The session an unlink answer carries (`token`, `exp`), or null when it carries none or
 *  the body is unreadable: the unlink itself succeeded either way. */
async function unlinkSession(res: Response): Promise<{ token: string; exp: number } | null> {
  const body: unknown = await res.json().catch(() => null);
  if (!body || typeof body !== 'object') return null;
  const { token, exp } = body as { token?: unknown; exp?: unknown };
  return typeof token === 'string' && token && typeof exp === 'number' && Number.isFinite(exp)
    ? { token, exp } : null;
}
