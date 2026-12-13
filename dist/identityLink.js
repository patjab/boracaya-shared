"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.claimIdentity = claimIdentity;
exports.unlinkIdentity = unlinkIdentity;
// The guest's Google link: the identity claim (POST /events/{eventId}/auth/claim) and the
// unlink (POST /events/{eventId}/auth/unlink), split out of guestAuth.ts (shared#219). Every
// guest page loads the session helpers there; these are called only from the screens that
// link or unlink an account, so a consumer that loads those lazily ships them there. Both
// share guestAuth.ts's session cache through its @internal helpers, and the `identity` entry
// and the root re-export them unchanged. Like guestAuth.ts, nothing here touches storage
// at import time.
const guestAuth_1 = require("./guestAuth");
const discardBody_1 = require("./discardBody");
const publicApi_1 = require("./publicApi");
/** The error result for an HTTP answer whose parsed body is `parsed`: with the body's
 *  `code` when it carries a non-empty string one. */
const errorResult = (parsed) => {
    const code = refusalCode(parsed);
    return code ? { kind: 'error', code } : { kind: 'error' };
};
async function claimIdentity(params) {
    try {
        const { eventId, ...body } = params;
        const res = await fetch(publicApi_1.GuestEventApi.claim(eventId), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...(await claimProof(eventId, params.userId)) },
            body: JSON.stringify(body),
        });
        if (res.status === 200) {
            // The response's userId is the CANONICAL identity — after a merge it differs
            // from params.userId (the invite link's provisional id); never conflate them.
            const { token, exp, userId: canonicalUserId, claimed, linkedEmail, displayName } = (await res.json());
            (0, guestAuth_1.supersedeInFlightExchanges)(); // invalidate any in-flight exchange for the old identity
            (0, guestAuth_1.writeStored)((0, guestAuth_1.received)({ token, exp, userId: canonicalUserId, eventId, linkedEmail: linkedEmail !== null && linkedEmail !== void 0 ? linkedEmail : null }));
            return {
                kind: 'ok', userId: canonicalUserId, claimed: claimed === true, linkedEmail: linkedEmail !== null && linkedEmail !== void 0 ? linkedEmail : null,
                ...(0, guestAuth_1.displayNameField)(displayName),
            };
        }
        if (res.status === 404 || res.status === 401) {
            await (0, discardBody_1.discardBody)(res);
            return res.status === 404 ? { kind: 'none' } : { kind: 'invalid' };
        }
        if (res.status === 403 && params.userId && params.previousCredential) {
            const parsed = await res.json().catch(() => null);
            if (refusalCode(parsed) === 'PREVIOUS_CREDENTIAL_INVALID') {
                return { kind: 'previousAccountRequired', invalid: true };
            }
            return errorResult(parsed);
        }
        if (res.status === 409) {
            // Any body that is not an object (unparseable, `null`, a bare value) has no candidates.
            const parsed = await res.json().catch(() => null);
            if (params.userId && refusalCode(parsed) === 'PREVIOUS_ACCOUNT_REQUIRED') {
                return { kind: 'previousAccountRequired' };
            }
            if (params.userId && params.previousCredential && refusalCode(parsed) === 'PREVIOUS_CREDENTIAL_MISMATCH') {
                return { kind: 'previousAccountRequired', mismatch: true };
            }
            const candidates = parsed && typeof parsed === 'object'
                ? parsed.candidates
                : undefined;
            if (Array.isArray(candidates) && candidates.length > 0) {
                return { kind: 'chooser', candidates: candidates };
            }
            // No one to choose between: the B2 refusal (cdk#1763). It is only ever the answer
            // to an invite-session claim; on the login lane a candidate-less 409 is not a state
            // the guest can act on, so it is a retryable error rather than an empty chooser.
            return params.userId ? { kind: 'unlinkFirst' } : errorResult(parsed);
        }
        const parsed = await res.json().catch(() => null);
        return res.ok ? { kind: 'error' } : errorResult(parsed);
    }
    catch (_a) {
        return { kind: 'error' };
    }
}
/** The `code` of a refusal body, when it is an object that carries a string one. */
function refusalCode(parsed) {
    const code = parsed && typeof parsed === 'object' ? parsed.code : undefined;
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
async function claimProof(eventId, userId) {
    if (!userId)
        return {};
    try {
        return await (0, guestAuth_1.guestAuthHeaders)(eventId, userId);
    }
    catch (_a) {
        return {};
    }
}
/** The service's 403 body `code` for an unlink it refused over the credential, or null for
 *  any other 403 (a body that is not the service's JSON included). */
async function unlinkCredentialProblem(res) {
    const code = refusalCode(await res.json().catch(() => null));
    if (code === 'CREDENTIAL_REQUIRED')
        return 'required';
    if (code === 'CREDENTIAL_INVALID')
        return 'invalid';
    if (code === 'CREDENTIAL_MISMATCH')
        return 'mismatch';
    return null;
}
/**
 * Unlink the guest's Google account on `eventId`. `credential` is a Google ID token for
 * the account that is linked (the guest signs in with it to confirm); without one the
 * call is sent with no body, as before.
 */
async function unlinkIdentity(eventId, credential) {
    const stored = (0, guestAuth_1.readStored)(eventId);
    // The token must be THIS event's (auth is event-scoped, cdk#427) and unexpired-ish;
    // the server re-verifies, so this is only a fast local guard against a pointless call.
    if (!stored || !stored.token)
        return { kind: 'unauthenticated' };
    const generation = (0, guestAuth_1.cacheGenerationNow)();
    try {
        const res = await fetch(publicApi_1.GuestEventApi.unlink(eventId), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${stored.token}` },
            ...(credential ? { body: JSON.stringify({ credential }) } : {}),
        });
        if (res.status === 200) {
            // `noteUnlinked` tells a refresh still in flight that its linkedEmail predates this
            // unlink; it is bumped before the body is read so a refresh that ends meanwhile
            // already knows.
            (0, guestAuth_1.noteUnlinked)();
            const fresh = await unlinkSession(res);
            // shore#395: act on the entry cached NOW, read after the body with no await before
            // the write — a refresh that landed meanwhile renewed the token, a sign-out removed
            // the entry, a claim or login replaced it, and writing an earlier read back would
            // undo any of them.
            const current = (0, guestAuth_1.readStored)(eventId);
            if (current && current.userId === stored.userId) {
                // The answer's own session (cdk#2759), when it carries one for this same identity
                // and no claim or login replaced the cache meanwhile: it is the one the server
                // goes on renewing. Otherwise the cached token is kept and only the marker cleared.
                (0, guestAuth_1.writeStored)(fresh && generation === (0, guestAuth_1.cacheGenerationNow)()
                    && (0, guestAuth_1.guestSubjectFromToken)(fresh.token) === stored.userId
                    ? (0, guestAuth_1.received)({ ...fresh, userId: stored.userId, eventId, linkedEmail: null })
                    : { ...current, linkedEmail: null });
            }
            return { kind: 'ok' };
        }
        if (res.status === 403) {
            const problem = await unlinkCredentialProblem(res);
            return problem ? { kind: 'error', credential: problem } : { kind: 'error' };
        }
        await (0, discardBody_1.discardBody)(res);
        return res.status === 401 ? { kind: 'unauthenticated' } : { kind: 'error' };
    }
    catch (_a) {
        return { kind: 'error' };
    }
}
/** The session an unlink answer carries (`token`, `exp`), or null when it carries none or
 *  the body is unreadable: the unlink itself succeeded either way. */
async function unlinkSession(res) {
    const body = await res.json().catch(() => null);
    if (!body || typeof body !== 'object')
        return null;
    const { token, exp } = body;
    return typeof token === 'string' && token && typeof exp === 'number' && Number.isFinite(exp)
        ? { token, exp } : null;
}
