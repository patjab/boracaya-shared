"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isPlatformApiUrl = isPlatformApiUrl;
exports.isOrganizerApiUrl = isOrganizerApiUrl;
// Which hosts may receive the organizer's Google ID token (shared#199, finding 3
// of valet#562). getJson / sendJson / useApi attached it to EVERY url, so a
// misconfigured base, a url built from server data or a third-party host got the
// real token — not a scoped session — with the authority of every event that
// organizer administers. valet#568 narrowed valet's own fetch patch, but these
// paths set Authorization before that patch sees the request, so it could not help.
//
// The allowlist is the EXACT set of service hosts api.ts / publicApi.ts build,
// across prod and testing. Deliberately excluded: frontends and the moments CDN.
// The faces box hosts (faces-control and faces on pdaboracay.com) left with the
// box (shared#203). Keep in lockstep with api.ts / publicApi.ts: a too-narrow
// list ships tokenless requests that 401.
const API_SERVICE_HOSTS = {
    'boracaya.com': ['valet-api', 'public-api', 'reservations-api', 'share-api', 'moments-api', 'faces-api'],
};
// The env marker api.ts inserts between the service label and the apex:
// none for prod, 'test' for the testing mirror (valet-api.test.boracaya.com).
const ENV_MARKERS = ['test'];
/** The service label of a first-party API url (`valet-api`, `public-api`, ...), or undefined. */
const platformService = (url) => {
    let parsed;
    try {
        parsed = new URL(url);
    }
    catch (_a) {
        return undefined;
    }
    if (parsed.protocol !== 'https:')
        return undefined;
    const host = parsed.hostname.toLowerCase();
    for (const apex of Object.keys(API_SERVICE_HOSTS)) {
        const suffix = `.${apex}`;
        if (!host.endsWith(suffix))
            continue;
        const [service, ...markers] = host.slice(0, -suffix.length).split('.');
        if (!API_SERVICE_HOSTS[apex].includes(service))
            continue;
        if (markers.length === 0)
            return service;
        if (markers.length === 1 && ENV_MARKERS.includes(markers[0]))
            return service;
    }
    return undefined;
};
/**
 * True only for a first-party API host. Matching is on the PARSED hostname,
 * decomposed exactly — never a substring — so look-alikes
 * (`valet-api.boracaya.com.evil.com`, `evil-valet-api.boracaya.com`), bare
 * apexes, the retired faces hosts, non-https urls and relative urls (the page's own
 * origin, never an API) all return false.
 */
function isPlatformApiUrl(url) {
    return platformService(url) !== undefined;
}
// Services whose every route is anonymous, or takes a guest session the caller
// passes itself (guestAuthHeaders): none of them reads the organizer's token, so
// it never rides there (cdk#2919). public-api serves the guest site's reads
// (config, about, pulse, discover, ...), the guest sign-in lanes and the error
// reporter.
const ANONYMOUS_SERVICES = ['public-api'];
/**
 * True for a first-party API host that takes the organizer's Google ID token:
 * every {@link isPlatformApiUrl} host except public-api. getJson, sendJson and
 * useApi attach the token only where this holds; a fetch wrapper that attaches
 * it should ask the same question.
 */
function isOrganizerApiUrl(url) {
    const service = platformService(url);
    return service !== undefined && !ANONYMOUS_SERVICES.includes(service);
}
