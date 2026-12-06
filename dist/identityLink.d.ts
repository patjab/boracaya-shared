/** One chooser option (cdk#452): label is event-scoped — this event's guest name or a generic fallback. */
export interface ClaimCandidate {
    userId: string;
    label: string;
}
export type ClaimResult = 
/** Token minted + cached; `userId` is the canonical identity to remember, and
 *  `linkedEmail` is the account now linked to it (cdk#637). `displayName` (shore#503)
 *  is the guest's name as this event knows it, present only when the server named one. */
{
    kind: 'ok';
    userId: string;
    claimed: boolean;
    linkedEmail: string | null;
    displayName?: string;
}
/** #373 D5 zero-match: no invitation for this email — guide to the invite link. */
 | {
    kind: 'none';
}
/** #373 D4 multi-match: present the chooser, then re-call with `chooseUserId`. */
 | {
    kind: 'chooser';
    candidates: ClaimCandidate[];
}
/** cdk#1763 (the #1566 B2 decision): this invitation is already linked to a DIFFERENT
 *  Google account, and a claim never replaces it. Switching accounts is unlink-then-link:
 *  `unlinkIdentity`, then claim again. Nothing was bound and no token was minted.
 *  Only the invite-session lane (`userId` set) answers this. */
 | {
    kind: 'unlinkFirst';
}
/** cdk#2759: nothing is linked now, but the invitation was last linked to a DIFFERENT
 *  Google account, and linking another needs that account too: claim again with its
 *  credential as `previousCredential`. `invalid` when the `previousCredential` sent did
 *  not verify. `mismatch` when it verified for an account that is neither the one linked
 *  now nor the one linked last (on a switch too: the account to sign in with is the one
 *  linked now). Nothing was bound and no token was minted. Invite-session lane only. */
 | {
    kind: 'previousAccountRequired';
    invalid?: true;
    mismatch?: true;
}
/** The Google credential was rejected (401). */
 | {
    kind: 'invalid';
}
/** Anything else (network failure, 4xx/5xx) — safe to offer a retry. `code` is the
 *  server's error code when its answer's JSON body carried one (a non-empty string), so
 *  the caller can choose its copy; absent for a network failure or a body without one. */
 | {
    kind: 'error';
    code?: string;
};
export declare function claimIdentity(params: {
    /** The SPA's path tenant (cdk#427): candidates/labels are scoped to this event (cdk#452). */
    eventId: string;
    credential: string;
    userId?: string;
    chooseUserId?: string;
    /** cdk#2759: a Google ID token for the account linked now or last (see above). */
    previousCredential?: string;
}): Promise<ClaimResult>;
/** Why the server would not unlink with the credential it was given (cdk#2759): none was
 *  sent, it did not verify, or it is for a different account than the linked one. */
export type UnlinkCredentialProblem = 'required' | 'invalid' | 'mismatch';
export type UnlinkResult = 
/** The binding was removed (or was already absent) — the identity is now unlinked. */
{
    kind: 'ok';
}
/** No cached token, or the server rejected it (401): the SPA should send the guest back
 *  through their invite link. */
 | {
    kind: 'unauthenticated';
}
/** Anything else (network failure, 4xx/5xx) — safe to offer a retry. `credential` is
 *  present when the server answered that the unlink needs a Google credential for the
 *  linked account: ask the guest to sign in with that account and call again with the
 *  ID token. The session is unaffected. */
 | {
    kind: 'error';
    credential?: UnlinkCredentialProblem;
};
/**
 * Unlink the guest's Google account on `eventId`. `credential` is a Google ID token for
 * the account that is linked (the guest signs in with it to confirm); without one the
 * call is sent with no body, as before.
 */
export declare function unlinkIdentity(eventId: string, credential?: string): Promise<UnlinkResult>;
