"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.GOOGLE_CLIENT_ID_BY_APP = exports.getIdToken = exports.getEmail = exports.authHeaders = void 0;
exports.initAuth = initAuth;
exports.renderGoogleSignInButton = renderGoogleSignInButton;
exports.signOut = signOut;
// Sign-in for the pda-boracay frontends via Google Identity Services (GIS) (#161).
//
// The browser obtains a Google ID token directly from Google (no Cognito); the apps
// send it on gated API calls and the API authorizer verifies it (Google JWKS, aud =
// our client) against the RSVP guest list. Google-only — no email OTP. Token is held
// in module scope (authToken.ts) and attached by useApi.
//
// One Google OAuth Web client PER ENVIRONMENT (cdk#1883): a shared client let an ID
// token minted on any testing origin pass prod's `aud` check. The client is picked
// at runtime from the page hostname (env.ts), the same way api.ts picks the API, and
// must equal that environment's ENV_CONFIG[env].auth.googleClientId in the CDK.
//
// And one PER APP (cdk#2779): an ID token names the app it was minted for only
// through `aud`, so the operator console has a client of its own, which Mission
// Control verifies (ENV_CONFIG[env].auth.operatorGoogleClientId in the CDK). The
// guest site ('checkin') and the organizer console ('admin') keep the environment's
// shared client.
const authToken_1 = require("./authToken");
const env_1 = require("./env");
var authToken_2 = require("./authToken");
Object.defineProperty(exports, "authHeaders", { enumerable: true, get: function () { return authToken_2.authHeaders; } });
Object.defineProperty(exports, "getEmail", { enumerable: true, get: function () { return authToken_2.getEmail; } });
Object.defineProperty(exports, "getIdToken", { enumerable: true, get: function () { return authToken_2.getIdToken; } });
const SHARED_CLIENT_ID_BY_ENV = {
    PROD: '129809912902-gudslqiduqd2opdk7n1rat829msgtias.apps.googleusercontent.com',
    TEST: '129809912902-chmba2sh0uhjh8pasm2t2bc8houb2u32.apps.googleusercontent.com',
};
/** The GIS client id per app and environment (cdk#1883, cdk#2779). Each operator entry
 *  holds the shared client until that environment's operator client exists; switching
 *  is one line, and must ship with the same value in the CDK's operatorGoogleClientId. */
exports.GOOGLE_CLIENT_ID_BY_APP = {
    checkin: { ...SHARED_CLIENT_ID_BY_ENV },
    admin: { ...SHARED_CLIENT_ID_BY_ENV },
    operator: {
        PROD: SHARED_CLIENT_ID_BY_ENV.PROD, // cdk#2779: until the prod operator client exists
        TEST: SHARED_CLIENT_ID_BY_ENV.TEST, // cdk#2779: until the testing operator client exists
    },
};
/** The app a call without one signs in as (the guest site's and the organizer console's client). */
const DEFAULT_APP = 'admin';
/** The GIS client id for an app in the page's environment. */
const googleClientId = (app) => exports.GOOGLE_CLIENT_ID_BY_APP[app][(0, env_1.getEnv)()];
const GSI_SRC = 'https://accounts.google.com/gsi/client';
const gsi = () => { var _a, _b; return (typeof window !== 'undefined' ? (_b = (_a = window.google) === null || _a === void 0 ? void 0 : _a.accounts) === null || _b === void 0 ? void 0 : _b.id : undefined); };
// Load GIS once and initialize it with the asking app's client. A call without an
// app reuses the client last asked for, even after a failed load, or the default
// one when nothing has asked yet. A call whose app needs another
// client initializes GIS again with it, after any load in flight; the page keeps
// one gsi <script>.
//
// On failure (script load error, or `initialize` throwing) the memo is reset so the
// next call retries instead of returning the cached rejected promise forever (#1278).
let gsiPromise = null;
let gsiClientId = null;
const loadGsi = () => new Promise((resolve, reject) => {
    if (gsi())
        return resolve();
    const s = document.createElement('script');
    s.src = GSI_SRC;
    s.async = true;
    s.defer = true;
    s.onload = () => resolve();
    s.onerror = () => {
        var _a;
        // A failed element is dead weight: drop it so a retry's script is the only
        // gsi <script> in <head> (shore#577).
        (_a = s.parentNode) === null || _a === void 0 ? void 0 : _a.removeChild(s);
        reject(new Error('Failed to load Google Identity Services'));
    };
    document.head.appendChild(s);
});
function initAuth(app) {
    if (typeof window === 'undefined')
        return Promise.resolve();
    const clientId = app ? googleClientId(app) : gsiClientId !== null && gsiClientId !== void 0 ? gsiClientId : googleClientId(DEFAULT_APP);
    if (gsiPromise && gsiClientId === clientId)
        return gsiPromise;
    // Another client while a load is in flight: wait for it rather than add a second script.
    const loaded = gsiPromise ? gsiPromise.catch(() => undefined).then(loadGsi) : loadGsi();
    const attempt = loaded.then(() => {
        gsi().initialize({
            client_id: clientId,
            // TRUE since valet#640 moved the token out of sessionStorage: nothing
            // carries a session across a page load any more, so without automatic
            // selection the organizer re-clicks "Continue with Google" on every
            // refresh, tab restore and deploy reload.
            //
            // NECESSARY BUT NOT SUFFICIENT, and the distinction cost a review round
            // (Codex r3 on shared#161). `auto_select` governs what happens when a One
            // Tap prompt RUNS; `initialize()` does not start one. Setting it here and
            // stopping would configure automatic selection for a prompt nothing ever
            // fires — the option would read as delivering silent re-auth while
            // changing nothing at all.
            //
            // Starting the prompt is the CONSUMER's call, deliberately: it puts
            // visible UI on the page, and a GIS client can be shared across apps, so
            // one app opting in must not decide for the rest. boracaya-valet does it
            // on load when unauthenticated, with a fallback to the rendered button —
            // still needed, since One Tap can be suppressed by a post-dismissal
            // cooldown or by third-party-cookie restrictions. An app that never
            // prompts simply gets the button, exactly as before.
            auto_select: true,
            callback: (r) => {
                if (r.credential) {
                    (0, authToken_1.setIdToken)(r.credential);
                    window.dispatchEvent(new Event('pdab-auth-change'));
                }
            },
        });
    }).catch((err) => {
        // Allow a later call to retry (#1278). gsiClientId stays: a retry that names no app
        // (the sign-in button's) asks for the client this page last asked for.
        if (gsiPromise === attempt)
            gsiPromise = null;
        throw err;
    });
    gsiPromise = attempt;
    gsiClientId = clientId;
    return gsiPromise;
}
/** Internal UI adapter used by GoogleSignInButton after initAuth resolves. */
function renderGoogleSignInButton(element, text = 'continue_with') {
    const identity = gsi();
    if (!identity)
        throw new Error('Google Identity Services is not initialized');
    identity.renderButton(element, {
        type: 'standard',
        theme: 'filled_blue',
        size: 'large',
        text,
        shape: 'pill',
        logo_alignment: 'left',
    });
}
// ---- sign out ------------------------------------------------------------
function signOut() {
    var _a;
    (0, authToken_1.clearIdToken)();
    try {
        (_a = gsi()) === null || _a === void 0 ? void 0 : _a.disableAutoSelect();
    }
    catch (_b) {
        /* ignore */
    }
    window.dispatchEvent(new Event('pdab-auth-change'));
}
