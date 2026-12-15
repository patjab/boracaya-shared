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

import { ApiFailure, observeApiCalls } from './apiObserver';
import { isCancelled } from './cancelled';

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
  auth?: { hasToken: boolean; expiresInS?: number };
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
  auth?: { hasToken: boolean; expiresInS?: number };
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

export const MAX_REPORTS_PER_SESSION = 20;
export const MAX_BREADCRUMBS = 20;
export const MAX_BATCH = 10;
export const FLUSH_DELAY_MS = 5_000;
/**
 * A transport failure (an `api` report with no status: the fetch itself
 * rejected) is HELD this long before it may be sent. Leaving the page cancels
 * every request in flight, and every engine reports that as a network error
 * ("Load failed", "Failed to fetch") indistinguishable from a real one — so a
 * transport failure followed within the grace by `leavePage()` was the leaving,
 * and is dropped. The cdk#1494 inbox's first week was mostly these.
 */
export const LEAVE_GRACE_MS = 1_500;
/** One report's cap, in UTF-8 bytes of its JSON: well under a batch's. */
export const MAX_REPORT_BYTES = 8 * 1024;
/**
 * One POST body's cap, in UTF-8 bytes (cdk#2661). The telemetry ingest
 * (boracaya-cdk lambdas/pda-boracay-telemetry MAX_BODY_BYTES = 32 KiB) refuses
 * a larger body whole with a 413, and the reporter never retries, so a flush
 * splits by bytes as well as by count and stays 2 KiB under that cap. The cdk
 * ingest tests pin the 32 KiB this depends on.
 */
export const MAX_BATCH_BYTES = 30 * 1024;
const MAX_STACK_FRAMES = 10;
const MAX_TEXT = 500;

interface ReporterState {
  config: ReporterConfig | null;
  sessionId: string;
  breadcrumbs: Breadcrumb[];
  queue: ErrorReport[];
  /** Transport failures waiting out LEAVE_GRACE_MS before they join the queue. */
  held: Array<{ r: ErrorReport; at: number }>;
  /** Reports accepted this session (queued or already sent) — the cap counts both. */
  accepted: number;
  seen: Set<string>;
  timer: ReturnType<typeof setTimeout> | null;
}

/** `navigator.webdriver` is the automation flag every engine exposes; absent (a worker, a test) reads as a person. */
const isAutomated = (): boolean => {
  try {
    const nav = (globalThis as { navigator?: { webdriver?: unknown } }).navigator;
    return nav?.webdriver === true;
  } catch {
    return false;
  }
};

const newSessionId = (): string => {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};

const freshState = (): ReporterState => ({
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
const dropQuery = (token: string): string => {
  let start = 0;
  if (!token.startsWith('/')) {
    start = token.search(URL_SCHEME);
    if (start < 0) return token;
  }
  const q = token.slice(start).search(QUERY_START);
  return q < 0 ? token : `${token.slice(0, start + q)}?[query]`;
};

// The organizer invite link's id is its credential: `/invites/<uuid>`, together with
// any word characters glued to the uuid, so no part of the id stays in clear.
const INVITE_PATH = /\/invites\/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}[A-Za-z0-9_]*/g;
// Parameters that carry a credential, wherever they appear (signed media and storage URLs, invitations),
// after a word boundary or a percent escape, which stays (`%3Finvite=…`). The `=` may be
// percent-encoded once or twice (`%3D`, `%253D`), as in a URL carried inside another one; the value
// still runs to a literal `&`, `#`, space, quote or parenthesis, so the rest of that URL goes with it.
const CREDENTIAL_PARAM = /(%(?:25)?[0-9A-F]{2}|\b)(invite|invited|rsvpEmail|Policy|Signature|Key-Pair-Id|X-Amz-Signature|X-Amz-Credential|X-Amz-Security-Token)(=|%(?:25)?3D)[^&#\s"'<>()]+/gi;
const ID_RUN = /[A-Za-z0-9_-]+/g;
/** A 43-character base64url run with a digit, an upper- and a lower-case letter (a 32-byte key). */
const isKey = (run: string): boolean =>
  run.length === 43 && /\d/.test(run) && /[A-Z]/.test(run) && /[a-z]/.test(run);
/**
 * Rule 8 on a run of ID_RUN: the run, if it is a key; and after a `%`, the run without the hex
 * digits of the escape it starts, once or twice encoded (`%3D<key>`, `%253D<key>`), which stay.
 */
const bareToken = (run: string, offset: number, text: string): string => {
  if (isKey(run)) return '[token]';
  if (text[offset - 1] !== '%' || !/^[0-9A-Fa-f]{2}/.test(run)) return run;
  const digits = run.length === 47 && /^25[0-9A-Fa-f]{2}/.test(run) ? 4 : 2;
  return isKey(run.slice(digits)) ? `${run.slice(0, digits)}[token]` : run;
};

// Rules 4 and 5. Written as plain global regexes they are unanchored, and V8
// retries every start position inside a long run of word characters, so their
// cost grew with the square of the run's length (seconds for a 32 KiB run).
// `replaceByRuns` attempts each rule once per token instead:
//  - for the JWT rule a maximal run of `[A-Za-z0-9_-]`, tried at its first word
//    boundary: a match from a later start has a first segment that ends where
//    the run ends, as one from that boundary does;
//  - for the address rule a token of EMAIL_RUN: a maximal run of local-part
//    characters (`[\w.+'~-]`, and the percent escape of `.`, `+`, `-`, `_`, `'`
//    or `~`, once or twice encoded: `%2E`, `%2b`, `%2D`, `%5F`, `%27`, `%7E`,
//    `%252B`) that does not start with a quote (`'`, `%27`), or one other
//    escape (`%20`, `%2520`, `%40`, or a `%27` where a run would start). No
//    token starts inside an escape, so no local part is read from an escape's
//    hex digits (`to%20fixture%40example.com` keeps `to%20`), and a quoted
//    address keeps its opening quote. A local part is one whole token: no `@`,
//    `%40` or `%2540` lies inside a run, so from any start in a run the local
//    part ends where the run ends; and an escape no local part reads is a local
//    part only right before the `@` (`%5E@example.com` goes whole). The domain
//    after the `@`, `%40` or `%2540` (labels of `[\w-]` joined by `.` or `%2E`,
//    neither of which a label character starts) has one reading.
// So one attempt per token finds exactly the matches of the global regex that
// refuses a start inside an escape, in linear time; report.test.ts checks the
// two agree on seeded random text. The boracaya-cdk telemetry ingest scans the
// same way (`_sub_by_runs`).
const JWT = /\b[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/y;
const EMAIL = /(?:(?:[\w.+~-]|%(?:25)?(?:2[BDEbde]|5[Ff]|7[Ee]))(?:[\w.+'~-]|%(?:25)?(?:2[7BDEbde]|5[Ff]|7[Ee]))*|%(?:25)?[0-9A-Fa-f]{2})(?:@|%(?:25)?40)[\w-]+(?:(?:\.|%2[Ee])[\w-]+)+/y;
const JWT_RUN = /[A-Za-z0-9_-]+/g;
const EMAIL_RUN = /(?:[\w.+~-]|%(?:25)?(?:2[BDEbde]|5[Ff]|7[Ee]))(?:[\w.+'~-]|%(?:25)?(?:2[7BDEbde]|5[Ff]|7[Ee]))*|%(?:25)?[0-9A-Fa-f]{2}/g;
// Rule 6: an `@`, `%40` or `%2540` and a domain right after an address rule 5 replaced. Two
// addresses written together, the first one's domain running straight into the second one's local
// part, read as one address up to the second `@`; this takes the rest of the pair.
const GLUED_DOMAIN = /\[email\](?:@|%(?:25)?40)[\w-]+(?:(?:\.|%2[Ee])[\w-]+)+/g;
const WORD_CHAR = /\w/;

/** A `\b` (ASCII word boundary) at position i of text. */
const wordBoundary = (text: string, i: number): boolean =>
  (i > 0 && WORD_CHAR.test(text[i - 1])) !== (i < text.length && WORD_CHAR.test(text[i]));

/**
 * `text.replace(<pattern with the g flag>, replacement)`, attempting `pattern`
 * (sticky) once per match of `runs` (global), a token: at its first position,
 * or with `firstBoundary` at its first word boundary.
 */
const replaceByRuns = (
  text: string, pattern: RegExp, runs: RegExp, replacement: string, firstBoundary = false,
): string => {
  let out = '';
  let pos = 0;
  for (;;) {
    runs.lastIndex = pos;
    const run = runs.exec(text);
    if (!run) break;
    const end = run.index + run[0].length;
    let start = run.index;
    if (firstBoundary) while (start < end && !wordBoundary(text, start)) start += 1;
    let match: RegExpExecArray | null = null;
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
export const scrub = (text: string): string =>
  replaceByRuns(
    replaceByRuns(
      text
        .replace(/\bBearer\s+\S+/gi, '[token]')
        .replace(URL_TOKEN, dropQuery)
        .replace(CREDENTIAL_PARAM, '$1$2$3[token]'),
      JWT, JWT_RUN, '[token]', true,
    ),
    EMAIL, EMAIL_RUN, '[email]',
  )
    .replace(GLUED_DOMAIN, '[email]')
    .replace(URL_TOKEN, dropQuery)
    .replace(CREDENTIAL_PARAM, '$1$2$3[token]')
    .replace(INVITE_PATH, '/invites/{id}')
    .replace(ID_RUN, bareToken)
    .slice(0, MAX_TEXT);

// A path segment that is an identifier rather than a resource name: a uuid,
// a hex/digit run, or a long opaque token. `/events/{eventId}/rsvp` and
// `/events/2f853dbf-…/rsvp` must fingerprint the same.
const ID_SEGMENT = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{12,}|\d+|[A-Za-z0-9_-]{20,})$/i;

/** The URL's path with identifier segments replaced by `{id}`, no host, no query. */
export const routeTemplate = (url: string): string => {
  let path = url;
  try {
    path = new URL(url).pathname;
  } catch {
    path = url.split('?')[0].split('#')[0];
  }
  return path
    .split('/')
    .map((seg) => (ID_SEGMENT.test(seg) ? '{id}' : seg))
    .join('/');
};

// Vite emits `chunk-a1b2c3d4.js`; the hash changes per release while the bug
// does not, so it is stripped along with line:column before hashing.
const normalizeFrame = (frame: string): string =>
  frame.trim().replace(/-[A-Za-z0-9_]{6,12}\.js/g, '.js').replace(/:\d+(?::\d+)?\)?$/, '');

const stackFrames = (stack: string | undefined): string[] | undefined => {
  if (!stack) return undefined;
  const frames = stack.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, MAX_STACK_FRAMES);
  return frames.length ? frames.map(scrub) : undefined;
};

// djb2 — tiny, stable across engines, good enough to key an issue on.
const hash = (s: string): string => {
  let h = 5381;
  for (let i = 0; i < s.length; i += 1) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(16).padStart(8, '0');
};

/**
 * What "the same bug" means: for API failures the call and its status; for
 * everything else the error's name plus its first meaningful frame (or, with
 * no stack, the digit-stripped head of the message). Release is deliberately
 * NOT in the key — the nightly job reports it per issue instead.
 */
export const fingerprintOf = (
  app: string,
  kind: ReportKind,
  f: { name?: string; label?: string; method?: string; routeTemplate?: string; status?: number;
       message: string; stack?: string[] },
): string => {
  const parts = [app, kind];
  if (kind === 'api') {
    parts.push(f.label ?? '', f.method ?? '', f.routeTemplate ?? '', String(f.status ?? 'net'));
  } else {
    // The label (a cache key, a guarded load's message) separates two
    // swallow sites that share one throwing function.
    parts.push(f.name ?? '', f.label ?? '');
    const frame = f.stack?.find((l) => /^at |@/.test(l));
    parts.push(frame ? normalizeFrame(frame) : f.message.replace(/\d+/g, '#').slice(0, 60));
  }
  return hash(parts.join('|'));
};

/** UTF-8 length: what the ingest measures (a UTF-16 `.length` undercounts non-ASCII text). */
const utf8Bytes = (text: string): number => {
  const Encoder = (globalThis as { TextEncoder?: typeof TextEncoder }).TextEncoder;
  if (Encoder) return new Encoder().encode(text).length;
  let n = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
};

const bytesOf = (r: ErrorReport): number => utf8Bytes(JSON.stringify(r));

/**
 * Shrink a report that would blow the per-report cap (UTF-8 bytes): drop the
 * oldest breadcrumbs first, then trailing stack frames (the first frame, the
 * one the fingerprint keys on, stays), then the component stack. Text fields
 * are capped at scrub time, so what remains is small.
 */
const fit = (r: ErrorReport): ErrorReport => {
  const out = { ...r };
  while (bytesOf(out) > MAX_REPORT_BYTES && out.breadcrumbs.length) {
    out.breadcrumbs = out.breadcrumbs.slice(1);
  }
  while (bytesOf(out) > MAX_REPORT_BYTES && out.stack && out.stack.length > 1) {
    out.stack = out.stack.slice(0, -1);
  }
  if (bytesOf(out) > MAX_REPORT_BYTES && out.componentStack !== undefined) delete out.componentStack;
  return out;
};

/**
 * Configure the reporter for this page load and attach it to the data layer's
 * observer seam. Idempotent; a second call replaces the config.
 */
export const initReporter = (config: ReporterConfig): void => {
  state.config = config;
  observeApiCalls({ failure: reportApiFailure, success: noteApiCall, caught: reportCaught });
};

/** Test seam: drop config, buffer, crumbs, the session and the observer — a fresh page load. */
export const resetReporter = (): void => {
  if (state.timer) clearTimeout(state.timer);
  state = freshState();
  observeApiCalls(null);
};

/** Snapshot for tests and for the app's own diagnostics surface. */
export const reporterSnapshot = () => ({
  sessionId: state.sessionId,
  queued: state.queue.length,
  held: state.held.length,
  accepted: state.accepted,
  breadcrumbs: [...state.breadcrumbs],
});

export const addBreadcrumb = (crumb: Omit<Breadcrumb, 't'> & { t?: number }): void => {
  const detail = scrub(crumb.detail).slice(0, 120);
  state.breadcrumbs.push({ ...crumb, detail, t: crumb.t ?? Date.now() });
  if (state.breadcrumbs.length > MAX_BREADCRUMBS) state.breadcrumbs.shift();
};

// The body is `{"reports":[` + the reports joined by `,` + `]}`.
const ENVELOPE_BYTES = utf8Bytes('{"reports":[]}');

/**
 * Split the queue into POST bodies of at most MAX_BATCH reports and at most
 * MAX_BATCH_BYTES (UTF-8), in order. A report too big to share a body goes
 * alone; one at MAX_REPORT_BYTES always fits.
 */
const batches = (queue: ErrorReport[]): ErrorReport[][] => {
  const out: ErrorReport[][] = [];
  let batch: ErrorReport[] = [];
  let bytes = ENVELOPE_BYTES;
  for (const r of queue) {
    const size = bytesOf(r);
    const added = (batch.length ? 1 : 0) + size;
    if (batch.length && (batch.length >= MAX_BATCH || bytes + added > MAX_BATCH_BYTES)) {
      out.push(batch);
      batch = [];
      bytes = ENVELOPE_BYTES;
    }
    bytes += (batch.length ? 1 : 0) + size;
    batch.push(r);
  }
  if (batch.length) out.push(batch);
  return out;
};

const send = (batch: ErrorReport[]): void => {
  const endpoint = state.config?.endpoint;
  if (!endpoint || typeof fetch !== 'function') return;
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
  } catch {
    /* a synchronous fetch throw (bad URL) is dropped like any other transport failure */
  }
};

const isTransportFailure = (r: ErrorReport): boolean => r.kind === 'api' && r.status === undefined;

/** Held transport failures that have waited out the grace join the queue. */
const releaseHeld = (now: number): void => {
  const still: ReporterState['held'] = [];
  for (const h of state.held) {
    if (now - h.at >= LEAVE_GRACE_MS) state.queue.push(h.r);
    else still.push(h);
  }
  state.held = still;
};

const arm = (delayMs: number): void => {
  if (!state.timer) state.timer = setTimeout(flushReports, delayMs);
};

/**
 * Send everything queued now. A transport failure still inside its grace stays
 * held (the timer comes back for it); everything else goes.
 */
export const flushReports = (): void => {
  if (state.timer) {
    clearTimeout(state.timer);
    state.timer = null;
  }
  releaseHeld(Date.now());
  for (const batch of batches(state.queue.splice(0))) send(batch);
  if (state.held.length) arm(LEAVE_GRACE_MS);
};

/**
 * The page is being left (the app calls this on pagehide): a transport
 * failure still inside its grace was the leaving — dropped, and its
 * fingerprint un-seen so a real one later in this session still reports.
 * Everything else is sent now, with keepalive.
 */
export const leavePage = (): void => {
  releaseHeld(Date.now());
  for (const h of state.held) {
    state.seen.delete(h.r.fingerprint);
    state.accepted -= 1;
  }
  state.held = [];
  flushReports();
};

const schedule = (): void => {
  if (state.queue.length >= MAX_BATCH) {
    flushReports();
    return;
  }
  arm(FLUSH_DELAY_MS);
};

/**
 * Record one failure. Safe to call from anywhere, any time: before init it is
 * a no-op, past the per-session cap it is a no-op, a repeat of a fingerprint
 * already reported this session is a no-op. Never throws.
 */
export const report = (kind: ReportKind, fields: ReportFields): void => {
  try {
    // A cancellation is not an outcome (#167). Dropped HERE rather than at each
    // funnel so it holds for all of them: `caught` (a swallow site), and
    // `rejection` / `uncaught` (the window handlers, where a cancelled promise
    // surfaces with no call site left to guard it). `isCancelled` reads `.name`,
    // which is what ReportFields already carries. This is what filed the same
    // cancelled read twice in the nightly triage (cdk#1510, cdk#1539).
    if (isCancelled(fields)) return;
    const cfg = state.config;
    if (!cfg || state.accepted >= MAX_REPORTS_PER_SESSION) return;
    const ctx = cfg.context ? cfg.context() : {};
    const stack = stackFrames(fields.stack);
    const template = fields.url ? routeTemplate(fields.url) : undefined;
    const message = scrub(fields.message);
    const fingerprint = fingerprintOf(cfg.app, kind, {
      name: fields.name, label: fields.label, method: fields.method,
      routeTemplate: template, status: fields.status, message, stack,
    });
    if (state.seen.has(fingerprint)) return;
    state.seen.add(fingerprint);
    const r: ErrorReport = fit({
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
      ...(fields.name ? { name: scrub(fields.name) } : {}),
      ...(fields.label ? { label: scrub(fields.label) } : {}),
      ...(fields.method ? { method: fields.method } : {}),
      ...(template ? { routeTemplate: scrub(template) } : {}),
      ...(fields.status !== undefined ? { status: fields.status } : {}),
      ...(fields.requestId ? { requestId: scrub(fields.requestId) } : {}),
      ...(fields.durationMs !== undefined ? { durationMs: fields.durationMs } : {}),
      ...(stack ? { stack } : {}),
      ...(fields.componentStack ? { componentStack: scrub(fields.componentStack) } : {}),
      breadcrumbs: [...state.breadcrumbs],
      automated: isAutomated(),
      ...(ctx.route ? { route: scrub(routeTemplate(ctx.route)) } : {}),
      ...(ctx.eventId ? { eventId: scrub(ctx.eventId) } : {}),
      ...(ctx.auth ? { auth: ctx.auth } : {}),
      ...(ctx.online !== undefined ? { online: ctx.online } : {}),
      ...(ctx.ua ? { ua: scrub(ctx.ua).slice(0, 200) } : {}),
    });
    if (isTransportFailure(r)) state.held.push({ r, at: Date.now() });
    else state.queue.push(r);
    state.accepted += 1;
    schedule();
  } catch {
    /* the reporter never becomes the error */
  }
};

/** A failed data-layer call: the crumb everyone else's report will show, plus its own report. */
export const reportApiFailure = (f: ApiFailure): void => {
  addBreadcrumb({ type: 'api', detail: `${f.method} ${routeTemplate(f.url)}`, status: f.status });
  report('api', {
    message: f.message, name: 'ApiError', label: f.label, method: f.method, url: f.url,
    status: f.status, requestId: f.requestId, durationMs: f.durationMs,
  });
};

/** A successful data-layer call leaves only a crumb. */
export const noteApiCall = (method: string, url: string, status: number): void => {
  addBreadcrumb({ type: 'api', detail: `${method} ${routeTemplate(url)}`, status });
};

/** A caught, non-ApiError failure at a swallow site (a view-model transform throwing). */
export const reportCaught = (label: string, e: unknown): void => {
  if (isCancelled(e)) return;
  const err = e instanceof Error ? e : undefined;
  report('caught', {
    message: err?.message ?? String(e),
    name: err?.name,
    label,
    stack: err?.stack,
  });
};
