"use strict";
// The client error reporter (cdk#1495, epic cdk#1494): ONE funnel every
// browser-side failure passes through — the ApiError throw sites in data.ts,
// the swallow sites in data.ts/cache.ts, ErrorBoundary.componentDidCatch, and
// the window error/rejection handlers the app installs (browser.ts). Each
// report carries what an agent needs to act on it without a human writing
// repro steps: app, release, route, eventId, auth state, a per-page-load
// session id, the backend request id of the failing response, and a ring
// buffer of breadcrumbs (route changes, API calls, clicks by accessible name).
//
// Plain TypeScript, DOM-free by design: no `window`, no `navigator` — the app
// hands in page context through `initReporter({ context })`, and the
// window-touching for the global handlers lives in browser.ts (cdk#1107). That
// keeps this module importable from data.ts without dragging the browser
// adapter into the Node/bootstrap consumer graphs (scripts/check-consumer-exports).
//
// PII rule (#933) enforced HERE, not by callers: the report shape is a fixed
// key allowlist, and every free-text field passes through `scrub`, which
// redacts email-shaped and token-shaped substrings. Never add a field that
// could carry an email, a name, an IP, or a bearer token.
//
// Failure posture: `report()` never throws and never blocks its caller. A
// failing telemetry POST is dropped — not retried, not logged as another
// report — so the reporter can never become the outage it exists to record.
Object.defineProperty(exports, "__esModule", { value: true });
exports.reportCaught = exports.noteApiCall = exports.reportApiFailure = exports.report = exports.leavePage = exports.flushReports = exports.addBreadcrumb = exports.reporterSnapshot = exports.resetReporter = exports.initReporter = exports.fingerprintOf = exports.routeTemplate = exports.scrub = exports.MAX_BATCH_BYTES = exports.MAX_REPORT_BYTES = exports.LEAVE_GRACE_MS = exports.FLUSH_DELAY_MS = exports.MAX_BATCH = exports.MAX_BREADCRUMBS = exports.MAX_REPORTS_PER_SESSION = void 0;
const apiObserver_1 = require("./apiObserver");
const cancelled_1 = require("./cancelled");
exports.MAX_REPORTS_PER_SESSION = 20;
exports.MAX_BREADCRUMBS = 20;
exports.MAX_BATCH = 10;
exports.FLUSH_DELAY_MS = 5000;
/**
 * A transport failure (an `api` report with no status: the fetch itself
 * rejected) is HELD this long before it may be sent. Leaving the page cancels
 * every request in flight, and every engine reports that as a network error
 * ("Load failed", "Failed to fetch") indistinguishable from a real one — so a
 * transport failure followed within the grace by `leavePage()` was the leaving,
 * and is dropped. The cdk#1494 inbox's first week was mostly these.
 */
exports.LEAVE_GRACE_MS = 1500;
/** One report's cap, in UTF-8 bytes of its JSON: well under a batch's. */
exports.MAX_REPORT_BYTES = 8 * 1024;
/**
 * One POST body's cap, in UTF-8 bytes (cdk#2661). The telemetry ingest
 * (boracaya-cdk lambdas/pda-boracay-telemetry MAX_BODY_BYTES = 32 KiB) refuses
 * a larger body whole with a 413, and the reporter never retries, so a flush
 * splits by bytes as well as by count and stays 2 KiB under that cap. The cdk
 * ingest tests pin the 32 KiB this depends on.
 */
exports.MAX_BATCH_BYTES = 30 * 1024;
const MAX_STACK_FRAMES = 10;
const MAX_TEXT = 500;
/** `navigator.webdriver` is the automation flag every engine exposes; absent (a worker, a test) reads as a person. */
const isAutomated = () => {
    try {
        const nav = globalThis.navigator;
        return (nav === null || nav === void 0 ? void 0 : nav.webdriver) === true;
    }
    catch (_a) {
        return false;
    }
};
const newSessionId = () => {
    const c = globalThis.crypto;
    if (c && typeof c.randomUUID === 'function')
        return c.randomUUID();
    return `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};
const freshState = () => ({
    config: null,
    sessionId: newSessionId(),
    breadcrumbs: [],
    queue: [],
    held: [],
    accepted: 0,
    seen: new Set(),
    timer: null,
});
let state = freshState();
// A "word" for the query rule: a maximal run of characters that are not
// whitespace and not one of " ' < > ( ).
const URL_TOKEN = /[^\s"'<>()]+/g;
const URL_SCHEME = /https?:\/\//i;
const QUERY_START = /[?#]/;
/** The query and fragment of a URL or a path inside free text become `?[query]`. */
const dropQuery = (token) => {
    let start = 0;
    if (!token.startsWith('/')) {
        start = token.search(URL_SCHEME);
        if (start < 0)
            return token;
    }
    const q = token.slice(start).search(QUERY_START);
    return q < 0 ? token : `${token.slice(0, start + q)}?[query]`;
};
// The organizer invite link's id is its credential: `/invites/<uuid>`, together with
// any word characters glued to the uuid, so no part of the id stays in clear.
const INVITE_PATH = /\/invites\/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}[A-Za-z0-9_]*/g;
// Parameters that carry a credential, wherever they appear (signed media and storage URLs, invitations).
const CREDENTIAL_PARAM = /\b(invite|invited|rsvpEmail|Policy|Signature|Key-Pair-Id|X-Amz-Signature|X-Amz-Credential|X-Amz-Security-Token)=[^&#\s"'<>()]+/gi;
const ID_RUN = /[A-Za-z0-9_-]+/g;
/** A bare 43-character base64url run with a digit, an upper- and a lower-case letter (a 32-byte key). */
const bareToken = (run) => run.length === 43 && /\d/.test(run) && /[A-Z]/.test(run) && /[a-z]/.test(run) ? '[token]' : run;
// Rules 4-6. Written as plain global regexes they are unanchored, and V8 retries
// every start position inside a long run of word characters, so their cost grew
// with the square of the run's length (seconds for a 32 KiB run). Every match
// starts inside one maximal run of its pattern's leading characters
// (`[A-Za-z0-9_-]` for the JWT rule, `[\w.+-]` for the address rules), and every
// start inside a run that the pattern could begin at reaches the same end of that
// run, so the earliest such start is the only one worth trying: the run's first
// position, or for the JWT rule its first word boundary. `replaceByRuns` makes
// that one attempt per run and finds exactly the matches the global regex finds,
// in linear time; report.test.ts checks the two agree on seeded random text. The
// boracaya-cdk telemetry ingest scans the same way (`_sub_by_runs`).
const JWT = /\b[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/y;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/y;
const EMAIL_ENCODED = /[\w.+-]+%40[\w-]+(?:\.[\w-]+)+/y;
const JWT_RUN = /[A-Za-z0-9_-]+/g;
const EMAIL_RUN = /[\w.+-]+/g;
const WORD_CHAR = /\w/;
/** A `\b` (ASCII word boundary) at position i of text. */
const wordBoundary = (text, i) => (i > 0 && WORD_CHAR.test(text[i - 1])) !== (i < text.length && WORD_CHAR.test(text[i]));
/**
 * `text.replace(<pattern with the g flag>, replacement)`, attempting `pattern`
 * (sticky) once per maximal run of `runs` (global): at the run's first position,
 * or with `firstBoundary` at its first word boundary.
 */
const replaceByRuns = (text, pattern, runs, replacement, firstBoundary = false) => {
    let out = '';
    let pos = 0;
    for (;;) {
        runs.lastIndex = pos;
        const run = runs.exec(text);
        if (!run)
            break;
        const end = run.index + run[0].length;
        let start = run.index;
        if (firstBoundary)
            while (start < end && !wordBoundary(text, start))
                start += 1;
        let match = null;
        if (start < end) {
            pattern.lastIndex = start;
            match = pattern.exec(text);
        }
        if (!match) {
            out += text.slice(pos, end);
            pos = end;
            continue;
        }
        out += text.slice(pos, match.index) + replacement;
        pos = match.index + match[0].length;
    }
    return out + text.slice(pos);
};
/**
 * Redact anything that could identify a person or carry a credential. Applied
 * to every free-text field. The rules run in this order (the boracaya-cdk
 * telemetry ingest applies the same rules in the same order, and
 * src/scrubVectors.json is the shared table both are tested against):
 *  1. `Bearer <value>`, as a whole. Before 2 and 3, which would otherwise
 *     consume the word "Bearer" (`?auth=Bearer x`, `Signature=Bearer x`) and
 *     leave its value in clear; before 4, which would leave a bare "Bearer";
 *  2. the query and fragment of a URL (a token containing `http://` or
 *     `https://`) or of a path (a token starting with `/`) become `?[query]`;
 *  3. `<name>=<value>` becomes `<name>=[token]` for the credential parameters;
 *  4. a three-part JWT;
 *  5. an email address with a literal `@`;
 *  6. an email address with a percent-encoded `@` (`%40`). After 5, so a
 *     `%40` inside an address's local part (`p%40ana@example.com`) cannot
 *     claim the real address's local part as its domain;
 *  7. `/invites/<uuid>` (and any word characters glued to it) becomes
 *     `/invites/{id}`. After 4-6, so a uuid that is the first segment of a
 *     JWT or the local part of an address goes with the rest of it;
 *  8. a bare 43-character base64url run (see `bareToken`).
 * The result is a fixed point: scrubbing it again changes nothing. Every rule
 * is linear in the length of the text (rules 4-6 through `replaceByRuns`), and
 * the cap to MAX_TEXT comes last, so a value cut by the cap was already redacted.
 */
const scrub = (text) => replaceByRuns(replaceByRuns(replaceByRuns(text
    .replace(/\bBearer\s+\S+/gi, '[token]')
    .replace(URL_TOKEN, dropQuery)
    .replace(CREDENTIAL_PARAM, '$1=[token]'), JWT, JWT_RUN, '[token]', true), EMAIL, EMAIL_RUN, '[email]'), EMAIL_ENCODED, EMAIL_RUN, '[email]')
    .replace(INVITE_PATH, '/invites/{id}')
    .replace(ID_RUN, bareToken)
    .slice(0, MAX_TEXT);
exports.scrub = scrub;
// A path segment that is an identifier rather than a resource name: a uuid,
// a hex/digit run, or a long opaque token. `/events/{eventId}/rsvp` and
// `/events/2f853dbf-…/rsvp` must fingerprint the same.
const ID_SEGMENT = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{12,}|\d+|[A-Za-z0-9_-]{20,})$/i;
/** The URL's path with identifier segments replaced by `{id}`, no host, no query. */
const routeTemplate = (url) => {
    let path = url;
    try {
        path = new URL(url).pathname;
    }
    catch (_a) {
        path = url.split('?')[0].split('#')[0];
    }
    return path
        .split('/')
        .map((seg) => (ID_SEGMENT.test(seg) ? '{id}' : seg))
        .join('/');
};
exports.routeTemplate = routeTemplate;
// Vite emits `chunk-a1b2c3d4.js`; the hash changes per release while the bug
// does not, so it is stripped along with line:column before hashing.
const normalizeFrame = (frame) => frame.trim().replace(/-[A-Za-z0-9_]{6,12}\.js/g, '.js').replace(/:\d+(?::\d+)?\)?$/, '');
const stackFrames = (stack) => {
    if (!stack)
        return undefined;
    const frames = stack.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, MAX_STACK_FRAMES);
    return frames.length ? frames.map(exports.scrub) : undefined;
};
// djb2 — tiny, stable across engines, good enough to key an issue on.
const hash = (s) => {
    let h = 5381;
    for (let i = 0; i < s.length; i += 1)
        h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(16).padStart(8, '0');
};
/**
 * What "the same bug" means: for API failures the call and its status; for
 * everything else the error's name plus its first meaningful frame (or, with
 * no stack, the digit-stripped head of the message). Release is deliberately
 * NOT in the key — the nightly job reports it per issue instead.
 */
const fingerprintOf = (app, kind, f) => {
    var _a, _b, _c, _d, _e, _f, _g;
    const parts = [app, kind];
    if (kind === 'api') {
        parts.push((_a = f.label) !== null && _a !== void 0 ? _a : '', (_b = f.method) !== null && _b !== void 0 ? _b : '', (_c = f.routeTemplate) !== null && _c !== void 0 ? _c : '', String((_d = f.status) !== null && _d !== void 0 ? _d : 'net'));
    }
    else {
        // The label (a cache key, a guarded load's message) separates two
        // swallow sites that share one throwing function.
        parts.push((_e = f.name) !== null && _e !== void 0 ? _e : '', (_f = f.label) !== null && _f !== void 0 ? _f : '');
        const frame = (_g = f.stack) === null || _g === void 0 ? void 0 : _g.find((l) => /^at |@/.test(l));
        parts.push(frame ? normalizeFrame(frame) : f.message.replace(/\d+/g, '#').slice(0, 60));
    }
    return hash(parts.join('|'));
};
exports.fingerprintOf = fingerprintOf;
/** UTF-8 length: what the ingest measures (a UTF-16 `.length` undercounts non-ASCII text). */
const utf8Bytes = (text) => {
    var _a;
    const Encoder = globalThis.TextEncoder;
    if (Encoder)
        return new Encoder().encode(text).length;
    let n = 0;
    for (const ch of text) {
        const c = (_a = ch.codePointAt(0)) !== null && _a !== void 0 ? _a : 0;
        n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
    }
    return n;
};
const bytesOf = (r) => utf8Bytes(JSON.stringify(r));
/**
 * Shrink a report that would blow the per-report cap (UTF-8 bytes): drop the
 * oldest breadcrumbs first, then trailing stack frames (the first frame, the
 * one the fingerprint keys on, stays), then the component stack. Text fields
 * are capped at scrub time, so what remains is small.
 */
const fit = (r) => {
    const out = { ...r };
    while (bytesOf(out) > exports.MAX_REPORT_BYTES && out.breadcrumbs.length) {
        out.breadcrumbs = out.breadcrumbs.slice(1);
    }
    while (bytesOf(out) > exports.MAX_REPORT_BYTES && out.stack && out.stack.length > 1) {
        out.stack = out.stack.slice(0, -1);
    }
    if (bytesOf(out) > exports.MAX_REPORT_BYTES && out.componentStack !== undefined)
        delete out.componentStack;
    return out;
};
/**
 * Configure the reporter for this page load and attach it to the data layer's
 * observer seam. Idempotent; a second call replaces the config.
 */
const initReporter = (config) => {
    state.config = config;
    (0, apiObserver_1.observeApiCalls)({ failure: exports.reportApiFailure, success: exports.noteApiCall, caught: exports.reportCaught });
};
exports.initReporter = initReporter;
/** Test seam: drop config, buffer, crumbs, the session and the observer — a fresh page load. */
const resetReporter = () => {
    if (state.timer)
        clearTimeout(state.timer);
    state = freshState();
    (0, apiObserver_1.observeApiCalls)(null);
};
exports.resetReporter = resetReporter;
/** Snapshot for tests and for the app's own diagnostics surface. */
const reporterSnapshot = () => ({
    sessionId: state.sessionId,
    queued: state.queue.length,
    held: state.held.length,
    accepted: state.accepted,
    breadcrumbs: [...state.breadcrumbs],
});
exports.reporterSnapshot = reporterSnapshot;
const addBreadcrumb = (crumb) => {
    var _a;
    const detail = (0, exports.scrub)(crumb.detail).slice(0, 120);
    state.breadcrumbs.push({ ...crumb, detail, t: (_a = crumb.t) !== null && _a !== void 0 ? _a : Date.now() });
    if (state.breadcrumbs.length > exports.MAX_BREADCRUMBS)
        state.breadcrumbs.shift();
};
exports.addBreadcrumb = addBreadcrumb;
// The body is `{"reports":[` + the reports joined by `,` + `]}`.
const ENVELOPE_BYTES = utf8Bytes('{"reports":[]}');
/**
 * Split the queue into POST bodies of at most MAX_BATCH reports and at most
 * MAX_BATCH_BYTES (UTF-8), in order. A report too big to share a body goes
 * alone; one at MAX_REPORT_BYTES always fits.
 */
const batches = (queue) => {
    const out = [];
    let batch = [];
    let bytes = ENVELOPE_BYTES;
    for (const r of queue) {
        const size = bytesOf(r);
        const added = (batch.length ? 1 : 0) + size;
        if (batch.length && (batch.length >= exports.MAX_BATCH || bytes + added > exports.MAX_BATCH_BYTES)) {
            out.push(batch);
            batch = [];
            bytes = ENVELOPE_BYTES;
        }
        bytes += (batch.length ? 1 : 0) + size;
        batch.push(r);
    }
    if (batch.length)
        out.push(batch);
    return out;
};
const send = (batch) => {
    var _a;
    const endpoint = (_a = state.config) === null || _a === void 0 ? void 0 : _a.endpoint;
    if (!endpoint || typeof fetch !== 'function')
        return;
    try {
        // keepalive: the batch survives the page unloading beneath it (pagehide flush).
        // NOT sendJson — the reporter must never observe its own failures. The answer
        // is read and dropped so the request completes (see discardBody.ts); a failed
        // read is dropped with the rest.
        void fetch(endpoint, {
            method: 'POST',
            keepalive: true,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ reports: batch }),
        }).then((res) => res.text()).catch(() => undefined);
    }
    catch (_b) {
        /* a synchronous fetch throw (bad URL) is dropped like any other transport failure */
    }
};
const isTransportFailure = (r) => r.kind === 'api' && r.status === undefined;
/** Held transport failures that have waited out the grace join the queue. */
const releaseHeld = (now) => {
    const still = [];
    for (const h of state.held) {
        if (now - h.at >= exports.LEAVE_GRACE_MS)
            state.queue.push(h.r);
        else
            still.push(h);
    }
    state.held = still;
};
const arm = (delayMs) => {
    if (!state.timer)
        state.timer = setTimeout(exports.flushReports, delayMs);
};
/**
 * Send everything queued now. A transport failure still inside its grace stays
 * held (the timer comes back for it); everything else goes.
 */
const flushReports = () => {
    if (state.timer) {
        clearTimeout(state.timer);
        state.timer = null;
    }
    releaseHeld(Date.now());
    for (const batch of batches(state.queue.splice(0)))
        send(batch);
    if (state.held.length)
        arm(exports.LEAVE_GRACE_MS);
};
exports.flushReports = flushReports;
/**
 * The page is being left (the app calls this on pagehide): a transport
 * failure still inside its grace was the leaving — dropped, and its
 * fingerprint un-seen so a real one later in this session still reports.
 * Everything else is sent now, with keepalive.
 */
const leavePage = () => {
    releaseHeld(Date.now());
    for (const h of state.held) {
        state.seen.delete(h.r.fingerprint);
        state.accepted -= 1;
    }
    state.held = [];
    (0, exports.flushReports)();
};
exports.leavePage = leavePage;
const schedule = () => {
    if (state.queue.length >= exports.MAX_BATCH) {
        (0, exports.flushReports)();
        return;
    }
    arm(exports.FLUSH_DELAY_MS);
};
/**
 * Record one failure. Safe to call from anywhere, any time: before init it is
 * a no-op, past the per-session cap it is a no-op, a repeat of a fingerprint
 * already reported this session is a no-op. Never throws.
 */
const report = (kind, fields) => {
    try {
        // A cancellation is not an outcome (#167). Dropped HERE rather than at each
        // funnel so it holds for all of them: `caught` (a swallow site), and
        // `rejection` / `uncaught` (the window handlers, where a cancelled promise
        // surfaces with no call site left to guard it). `isCancelled` reads `.name`,
        // which is what ReportFields already carries. This is what filed the same
        // cancelled read twice in the nightly triage (cdk#1510, cdk#1539).
        if ((0, cancelled_1.isCancelled)(fields))
            return;
        const cfg = state.config;
        if (!cfg || state.accepted >= exports.MAX_REPORTS_PER_SESSION)
            return;
        const ctx = cfg.context ? cfg.context() : {};
        const stack = stackFrames(fields.stack);
        const template = fields.url ? (0, exports.routeTemplate)(fields.url) : undefined;
        const message = (0, exports.scrub)(fields.message);
        const fingerprint = (0, exports.fingerprintOf)(cfg.app, kind, {
            name: fields.name, label: fields.label, method: fields.method,
            routeTemplate: template, status: fields.status, message, stack,
        });
        if (state.seen.has(fingerprint))
            return;
        state.seen.add(fingerprint);
        const r = fit({
            v: 1,
            kind,
            app: cfg.app,
            release: cfg.release,
            sessionId: state.sessionId,
            fingerprint,
            t: new Date().toISOString(),
            message,
            // Every free-text field goes through `scrub`, not only the ones a
            // human writes: a thrown value's name, a label, a request id echoed by
            // a proxy, a path segment, the UA string — any of them can carry an
            // address or a token (Codex r2 on #162 found name/label/requestId/
            // route/ua/eventId/routeTemplate went out verbatim).
            ...(fields.name ? { name: (0, exports.scrub)(fields.name) } : {}),
            ...(fields.label ? { label: (0, exports.scrub)(fields.label) } : {}),
            ...(fields.method ? { method: fields.method } : {}),
            ...(template ? { routeTemplate: (0, exports.scrub)(template) } : {}),
            ...(fields.status !== undefined ? { status: fields.status } : {}),
            ...(fields.requestId ? { requestId: (0, exports.scrub)(fields.requestId) } : {}),
            ...(fields.durationMs !== undefined ? { durationMs: fields.durationMs } : {}),
            ...(stack ? { stack } : {}),
            ...(fields.componentStack ? { componentStack: (0, exports.scrub)(fields.componentStack) } : {}),
            breadcrumbs: [...state.breadcrumbs],
            automated: isAutomated(),
            ...(ctx.route ? { route: (0, exports.scrub)((0, exports.routeTemplate)(ctx.route)) } : {}),
            ...(ctx.eventId ? { eventId: (0, exports.scrub)(ctx.eventId) } : {}),
            ...(ctx.auth ? { auth: ctx.auth } : {}),
            ...(ctx.online !== undefined ? { online: ctx.online } : {}),
            ...(ctx.ua ? { ua: (0, exports.scrub)(ctx.ua).slice(0, 200) } : {}),
        });
        if (isTransportFailure(r))
            state.held.push({ r, at: Date.now() });
        else
            state.queue.push(r);
        state.accepted += 1;
        schedule();
    }
    catch (_a) {
        /* the reporter never becomes the error */
    }
};
exports.report = report;
/** A failed data-layer call: the crumb everyone else's report will show, plus its own report. */
const reportApiFailure = (f) => {
    (0, exports.addBreadcrumb)({ type: 'api', detail: `${f.method} ${(0, exports.routeTemplate)(f.url)}`, status: f.status });
    (0, exports.report)('api', {
        message: f.message, name: 'ApiError', label: f.label, method: f.method, url: f.url,
        status: f.status, requestId: f.requestId, durationMs: f.durationMs,
    });
};
exports.reportApiFailure = reportApiFailure;
/** A successful data-layer call leaves only a crumb. */
const noteApiCall = (method, url, status) => {
    (0, exports.addBreadcrumb)({ type: 'api', detail: `${method} ${(0, exports.routeTemplate)(url)}`, status });
};
exports.noteApiCall = noteApiCall;
/** A caught, non-ApiError failure at a swallow site (a view-model transform throwing). */
const reportCaught = (label, e) => {
    var _a;
    if ((0, cancelled_1.isCancelled)(e))
        return;
    const err = e instanceof Error ? e : undefined;
    (0, exports.report)('caught', {
        message: (_a = err === null || err === void 0 ? void 0 : err.message) !== null && _a !== void 0 ? _a : String(e),
        name: err === null || err === void 0 ? void 0 : err.name,
        label,
        stack: err === null || err === void 0 ? void 0 : err.stack,
    });
};
exports.reportCaught = reportCaught;
