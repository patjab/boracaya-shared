import { ApiFailure } from './apiObserver';
export type ReportKind = 'api' | 'render' | 'uncaught' | 'rejection' | 'caught';
export type BreadcrumbType = 'route' | 'api' | 'click' | 'auth' | 'note';
export interface Breadcrumb {
    /** ms since epoch */
    t: number;
    type: BreadcrumbType;
    /** Short, PII-free detail: a route, `GET /events/{id}/rsvp`, an accessible name. */
    detail: string;
    /** HTTP status on `api` crumbs. */
    status?: number;
}
/** Page context the app supplies per report (read fresh each time). */
export interface ReportContext {
    route?: string;
    eventId?: string;
    auth?: {
        hasToken: boolean;
        expiresInS?: number;
    };
    online?: boolean;
    ua?: string;
}
export interface ReporterConfig {
    /** 'valet' | 'shore' — the reporting app. */
    app: string;
    /** Build identity (the deploying commit SHA); 'local' outside CI. */
    release: string;
    /** Where batches POST. Unset => reports are buffered but never sent. */
    endpoint?: string;
    /** Fresh page context per report; the app's browser adapter supplies it. */
    context?: () => ReportContext;
}
/** Fields a caller may attach; everything else is dropped by the allowlist. */
export interface ReportFields {
    message: string;
    name?: string;
    /** The data-layer call label ("invites", "save template"). */
    label?: string;
    method?: string;
    /** The URL the call went to — reduced to a route template before it is stored. */
    url?: string;
    status?: number;
    /** `x-amzn-RequestId` of the failing response — the join key to backend logs. */
    requestId?: string;
    durationMs?: number;
    /** Raw stack text; reduced to the first frames, normalized. */
    stack?: string;
    componentStack?: string;
}
/** One line in the client-errors log group. `v` is the schema version. */
export interface ErrorReport {
    v: 1;
    kind: ReportKind;
    app: string;
    release: string;
    sessionId: string;
    fingerprint: string;
    t: string;
    message: string;
    name?: string;
    label?: string;
    method?: string;
    routeTemplate?: string;
    status?: number;
    requestId?: string;
    durationMs?: number;
    stack?: string[];
    componentStack?: string;
    breadcrumbs: Breadcrumb[];
    route?: string;
    eventId?: string;
    auth?: {
        hasToken: boolean;
        expiresInS?: number;
    };
    online?: boolean;
    ua?: string;
    /**
     * True when the page is driven by automation (`navigator.webdriver`, which
     * Playwright sets in every engine). The triage job files a report from a
     * person on first sight and holds automated ones to its recurrence
     * thresholds — the e2e suite runs the real apps every few hours and must
     * never look like a user (cdk#1494).
     */
    automated: boolean;
}
export declare const MAX_REPORTS_PER_SESSION = 20;
export declare const MAX_BREADCRUMBS = 20;
export declare const MAX_BATCH = 10;
export declare const FLUSH_DELAY_MS = 5000;
/**
 * A transport failure (an `api` report with no status: the fetch itself
 * rejected) is HELD this long before it may be sent. Leaving the page cancels
 * every request in flight, and every engine reports that as a network error
 * ("Load failed", "Failed to fetch") indistinguishable from a real one — so a
 * transport failure followed within the grace by `leavePage()` was the leaving,
 * and is dropped. The cdk#1494 inbox's first week was mostly these.
 */
export declare const LEAVE_GRACE_MS = 1500;
/** One report's cap, in UTF-8 bytes of its JSON: well under a batch's. */
export declare const MAX_REPORT_BYTES: number;
/**
 * One POST body's cap, in UTF-8 bytes (cdk#2661). The telemetry ingest
 * (boracaya-cdk lambdas/pda-boracay-telemetry MAX_BODY_BYTES = 32 KiB) refuses
 * a larger body whole with a 413, and the reporter never retries, so a flush
 * splits by bytes as well as by count and stays 2 KiB under that cap. The cdk
 * ingest tests pin the 32 KiB this depends on.
 */
export declare const MAX_BATCH_BYTES: number;
/**
 * Redact anything that could identify a person or carry a credential. Applied
 * to every free-text field. The rules run in this order (the boracaya-cdk
 * telemetry ingest applies the same rules in the same order, and
 * src/scrubVectors.json is the shared table both are tested against):
 *  1. `Bearer <value>`, as a whole. Before 2 and 3, which would otherwise
 *     consume the word "Bearer" (`?auth=Bearer x`, `Signature=Bearer x`) and
 *     leave its value in clear; before 4, which would leave a bare "Bearer";
 *  2. the query and fragment of a URL (a token containing `http://` or
 *     `https://`) or of a path (a token starting with `/`) become `?[query]`.
 *     A quote ends a token, and 5 reads a `'` inside a local part, so an
 *     address can take the `'` that split a URL or path in two and join the
 *     two tokens: 2 runs again right after 6, so the query of the joined URL
 *     or path goes in the same pass (`/a/o'b@example.com?q=1` becomes
 *     `/a/[email]?[query]`), and 3 runs again right after it, as a value runs
 *     on through the `?[query]` that took the place of a fragment after it
 *     (`/a/o'b@example.com/invite=<key>#top` becomes
 *     `/a/[email]/invite=[token]`);
 *  3. `<name>=<value>` becomes `<name>=[token]` for the credential parameters.
 *     The `=` may be percent-encoded once or twice (`%3D`, `%253D`), as in a URL
 *     carried inside another one, and the name may follow a percent escape as
 *     well as a word boundary: `%3Finvite%3D<key>` becomes `%3Finvite%3D[token]`.
 *     The value runs to the next `&`, `#`, space, quote or parenthesis, so the
 *     rest of an encoded URL after it goes with it;
 *  4. a three-part JWT;
 *  5. an email address: a local part, an `@` (literal, or percent-encoded once
 *     or twice: `%40`, `%2540`) and a domain of labels joined by `.` or by a
 *     percent-encoded dot (`%2E`). The local part is `[\w.+'~-]` and the
 *     percent escapes of `.`, `+`, `-`, `_`, `'` and `~` (`%2E`, `%2B`, `%2D`,
 *     `%5F`, `%27`, `%7E`, in either case, also encoded twice: `%252B`), so
 *     `fixture%2Bguest@example.com`, `mary.o'brien@example.com`,
 *     `fixture%40example%2Ecom` and `fixture.guest%2540example.com` are each
 *     replaced whole. It does not start with a quote, so a quoted address keeps
 *     its quotes (`'fixture@example.com'` becomes `'[email]'`). Any other escape
 *     ends a local part, as its character would, and no local part starts
 *     inside an escape: `to%20fixture@example.com` becomes `to%20[email]`.
 *     Right before the `@`, such an escape is the local part itself
 *     (`%5E@example.com` becomes `[email]`). The domain reads no escape but
 *     `%2E`, so an encoded path after an address stays
 *     (`fixture%40example.com%2Fpath` becomes `[email]%2Fpath`);
 *  6. an `@`, `%40` or `%2540` and a domain right after a replaced address go
 *     with it. Two addresses written together, the first one's domain running
 *     straight into the second one's local part, are one address to 5 up to
 *     the second `@`, and 6 takes the rest of the pair:
 *     `fixture%40example.com.other@example.org` becomes `[email]`. Between
 *     them, a character no domain holds (`'`, `~`, `+`, an escape other than
 *     `%2E`) ends the first address, and each goes on its own
 *     (`fixture%40example.com'other@example.org` becomes `[email]'[email]`);
 *  7. `/invites/<uuid>` (and any word characters glued to it) becomes
 *     `/invites/{id}`. After 4 and 5, so a uuid that is the first segment of a
 *     JWT or the local part of an address goes with the rest of it;
 *  8. a bare 43-character base64url key (see `bareToken`), also one glued to a
 *     percent escape: `next%3D<key>` becomes `next%3D[token]`.
 * The result is a fixed point: scrubbing it again changes nothing, except for
 * a text the cap cut, which a second scrub may change once more, and only by
 * removing more: the cut can end the text with the first 43 characters of a
 * longer run, which the second scrub reads as a key. Every rule is linear in
 * the length of the text (rules 4 and 5 through `replaceByRuns`), and the cap
 * to MAX_TEXT comes last, so a value cut by the cap was already redacted.
 */
export declare const scrub: (text: string) => string;
/** The URL's path with identifier segments replaced by `{id}`, no host, no query. */
export declare const routeTemplate: (url: string) => string;
/**
 * What "the same bug" means: for API failures the call and its status; for
 * everything else the error's name plus its first meaningful frame (or, with
 * no stack, the digit-stripped head of the message). Release is deliberately
 * NOT in the key — the nightly job reports it per issue instead.
 */
export declare const fingerprintOf: (app: string, kind: ReportKind, f: {
    name?: string;
    label?: string;
    method?: string;
    routeTemplate?: string;
    status?: number;
    message: string;
    stack?: string[];
}) => string;
/**
 * Configure the reporter for this page load and attach it to the data layer's
 * observer seam. Idempotent; a second call replaces the config.
 */
export declare const initReporter: (config: ReporterConfig) => void;
/** Test seam: drop config, buffer, crumbs, the session and the observer — a fresh page load. */
export declare const resetReporter: () => void;
/** Snapshot for tests and for the app's own diagnostics surface. */
export declare const reporterSnapshot: () => {
    sessionId: string;
    queued: number;
    held: number;
    accepted: number;
    breadcrumbs: Breadcrumb[];
};
export declare const addBreadcrumb: (crumb: Omit<Breadcrumb, "t"> & {
    t?: number;
}) => void;
/**
 * Send everything queued now. A transport failure still inside its grace stays
 * held (the timer comes back for it); everything else goes.
 */
export declare const flushReports: () => void;
/**
 * The page is being left (the app calls this on pagehide): a transport
 * failure still inside its grace was the leaving — dropped, and its
 * fingerprint un-seen so a real one later in this session still reports.
 * Everything else is sent now, with keepalive.
 */
export declare const leavePage: () => void;
/**
 * Record one failure. Safe to call from anywhere, any time: before init it is
 * a no-op, past the per-session cap it is a no-op, a repeat of a fingerprint
 * already reported this session is a no-op. Never throws.
 */
export declare const report: (kind: ReportKind, fields: ReportFields) => void;
/** A failed data-layer call: the crumb everyone else's report will show, plus its own report. */
export declare const reportApiFailure: (f: ApiFailure) => void;
/** A successful data-layer call leaves only a crumb. */
export declare const noteApiCall: (method: string, url: string, status: number) => void;
/** A caught, non-ApiError failure at a swallow site (a view-model transform throwing). */
export declare const reportCaught: (label: string, e: unknown) => void;
