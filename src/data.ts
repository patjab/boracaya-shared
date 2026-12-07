// The shared data-access layer (#28): one seam for fetch + auth-header attach +
// ok-guard + JSON parse + error mapping, the resilient multi-read pattern, and
// the defensive response-shape coercions — so screens stop hand-rolling (and
// drifting on) each of these. React binding lives in hooks/useGuardedLoad.ts;
// this module is plain TypeScript so Node consumers (e2e, contract tests) can
// import it safely.
import { isOrganizerApiUrl } from './apiHosts';
import { authHeaders } from './authToken';
import { apiCaught, apiFailed, apiSucceeded } from './apiObserver';
import { isCancelled, isCancelledCall } from './cancelled';
import { discardBody } from './discardBody';
import { retryAfterSeconds as parseRetryAfterSeconds } from './security';

// The token rides only to a first-party API host (shared#199): these helpers
// used to attach it to any url they were handed. Not to public-api either
// (cdk#2919): its routes are anonymous or take a guest session the caller
// passes in `headers`. authHeaders() must also stay Node-safe (e2e, the
// contract test) like guestAuth.ts — no token simply means nothing to attach.
const safeAuthHeaders = (url: string): Record<string, string> => {
  if (!isOrganizerApiUrl(url)) return {};
  try {
    return authHeaders();
  } catch {
    return {};
  }
};

/**
 * Typed failure from the call primitives. `status` is set for HTTP-level
 * failures (non-2xx); network/parse failures leave it undefined. `label` is the
 * caller's short name for the read/write ("invites", "save template") so logs
 * and error states say which call failed without URL spelunking.
 */
export class ApiError extends Error {
  readonly label: string;

  readonly status?: number;

  readonly retryAfterSeconds?: number;

  /**
   * The server's machine-readable `code` from a non-2xx JSON body (e.g.
   * `ASK_CLOSED`, `RATE_LIMITED`), so a caller can choose its copy without
   * matching the free-text message (shore#518). Undefined when the body had none.
   */
  readonly code?: string;

  /**
   * The server's `field` from a non-2xx JSON body: the key of the input the
   * refusal is about (e.g. the question key on `ANSWER_REQUIRED`), so a form can
   * mark that input (cdk#2826). Undefined when the body had no non-blank string one.
   */
  readonly field?: string;

  constructor(
    label: string, message: string, status?: number, retryAfter?: number, code?: string, field?: string,
  ) {
    super(message);
    this.name = 'ApiError';
    this.label = label;
    this.status = status;
    this.retryAfterSeconds = retryAfter;
    this.code = code;
    this.field = field;
  }
}

/**
 * A call the app itself cancelled (#167). Extends ApiError so every existing
 * `instanceof ApiError` catch keeps working, but carries `name = 'AbortError'`
 * and `cancelled = true` so a caller can tell it from a failure — which is the
 * whole point: the old code rethrew the browser's abort as
 * `ApiError: <label>: network error (The user aborted a request.)`, and the
 * cancellation's identity was lost inside a message.
 *
 * No `status`. A cancelled read has no outcome, and the 200 the old
 * "failed to read the response body" path attached said otherwise.
 */
export class CancelledError extends ApiError {
  readonly cancelled = true;

  constructor(label: string) {
    super(label, `${label}: cancelled`);
    // After super(), which sets 'ApiError'.
    this.name = 'AbortError';
  }
}

export { isCancelled };

const reasonOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

// cdk#1495: every failure the call primitives raise is observed ONCE, here,
// with the join key to the backend (`x-amzn-RequestId`, exposed through CORS
// by cdk#1496) and the call's duration; a success leaves only a breadcrumb.
// Through the apiObserver seam, not the reporter itself, so this module stays
// out of the reporter's graph (the bootstrap size gate).
const requestIdOf = (res: Response): string | undefined => {
  const id = res.headers && typeof res.headers.get === 'function'
    ? res.headers.get('x-amzn-RequestId')
    : null;
  return id ?? undefined;
};

const failed = (
  err: ApiError, method: string, url: string, startedAt: number, res?: Response,
): ApiError => {
  apiFailed({
    label: err.label, message: err.message, status: err.status, method, url,
    requestId: res ? requestIdOf(res) : undefined, durationMs: Date.now() - startedAt,
  });
  return err;
};

// A non-2xx the caller declared it handles (`expect`) still throws — the call
// site's contract is unchanged — but from the reporter's point of view the
// call RESOLVED: a breadcrumb with the status, no report. The inbox was
// filing "rsvp-view → 404" (no RSVP yet) and "event config → 404" (a fresh
// event) as bugs, because the reporter saw the throw before the call site
// classified it.
const expected = (err: ApiError, method: string, url: string, status: number): ApiError => {
  apiSucceeded(method, url, status);
  return err;
};

// The one place a rejection is classified. A cancellation (the caller's own
// abort — a key switch, dispose, the last joined reader leaving — or the
// engine's: WebKit cancels a body read with an AbortError when the document
// moves on, signal or no signal) becomes a CancelledError, unreported. Anything
// else is the failure it looks like, mapped and observed once.
const rejected = (
  e: unknown, err: ApiError, method: string, url: string, startedAt: number, opts: CallOptions, res?: Response,
): ApiError => (isCancelledCall(e, opts.signal)
  ? new CancelledError(err.label)
  : failed(err, method, url, startedAt, res));

// A body-stream read failure (connection reset mid-body, etc.) is a failed
// call, not a successful empty response — surface it instead of masking it.
const readBody = async (
  res: Response, label: string, method: string, url: string, startedAt: number, opts: CallOptions,
): Promise<string> => {
  try {
    return await res.text();
  } catch (e) {
    const err = new ApiError(label, `${label}: failed to read the response body (${reasonOf(e)})`, res.status);
    throw rejected(e, err, method, url, startedAt, opts, res);
  }
};

export interface CallOptions {
  /** Short human name for the call, used in errors/logs. Defaults to the URL. */
  label?: string;
  /** Extra headers; merged over the auto-attached auth headers. */
  headers?: Record<string, string>;
  /**
   * Cancels the underlying fetch when aborted (cache.ts threads this through
   * so a key switch stops the old key's request on the wire, admin#159).
   */
  signal?: AbortSignal;
  /**
   * Statuses the call site handles as a STATE rather than a failure (a 404
   * that means "nothing here yet", a 401 that means "not this identity").
   * They still throw an ApiError with that status; they are not reported.
   */
  expect?: readonly number[];
}

/**
 * Read primitive: GET the URL, guard `res.ok`, parse JSON. The signed-in Google
 * token (when present) is attached automatically — same behavior consumers get
 * from the admin's patched fetch, made explicit. Throws ApiError on any failure.
 * A successful empty response (204, or 200 with a blank body) resolves to
 * undefined — reflected in the return type — rather than failing JSON parse.
 */
export async function getJson<T>(url: string, opts: CallOptions = {}): Promise<T | undefined> {
  const label = opts.label ?? url;
  const startedAt = Date.now();
  let res: Response;
  try {
    res = await fetch(url, { headers: { ...safeAuthHeaders(url), ...opts.headers }, signal: opts.signal });
  } catch (e) {
    const err = new ApiError(label, `${label}: network error (${reasonOf(e)})`);
    throw rejected(e, err, 'GET', url, startedAt, opts);
  }
  if (!res.ok) {
    // The error is the status's alone, but the body is still read: see discardBody.
    await discardBody(res);
    const err = new ApiError(label, `${label}: HTTP ${res.status}`, res.status);
    throw opts.expect?.includes(res.status)
      ? expected(err, 'GET', url, res.status)
      : failed(err, 'GET', url, startedAt, res);
  }
  const text = await readBody(res, label, 'GET', url, startedAt, opts);
  if (!text.trim()) {
    apiSucceeded('GET', url, res.status);
    return undefined;
  }
  let parsed: T;
  try {
    parsed = JSON.parse(text) as T;
  } catch {
    throw failed(new ApiError(label, `${label}: response was not valid JSON`, res.status), 'GET', url, startedAt, res);
  }
  apiSucceeded('GET', url, res.status);
  return parsed;
}

/**
 * Resilient read: like getJson but NEVER throws — a failure logs and returns
 * the fallback, so one failing endpoint degrades only its own slice of a
 * multi-read screen instead of blanking it. (The `jsonOr` both RSVP screens
 * independently reinvented, homed.)
 */
export async function jsonOr<T>(url: string, label: string, fallback: T, opts: CallOptions = {}): Promise<T> {
  try {
    return (await getJson<T>(url, { ...opts, label })) ?? fallback;
  } catch (e) {
    // Cancelled: nobody is waiting for this read any more, so there is nothing
    // to log and nothing to report. The fallback still returns because jsonOr's
    // contract is that it never throws.
    if (isCancelled(e)) return fallback;
    console.error(`data: ${label} failed to load:`, e);
    // An ApiError already reported itself at the throw site; anything else
    // (a parse of the parsed body throwing) is a swallowed failure worth one.
    if (!(e instanceof ApiError)) apiCaught(label, e);
    return fallback;
  }
}

export interface SendOptions extends CallOptions {
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** JSON-serialized as the request body when provided. */
  body?: unknown;
}

/**
 * Write primitive: JSON body, ok-guard, and error mapping that prefers the
 * server's own message — a non-2xx with `{ "error": "..." }` surfaces that text
 * (e.g. a 409 "template already exists") instead of a bare status code.
 * Returns the parsed response body, or undefined when the response has none
 * (reflected in the return type).
 */
export async function sendJson<T = void>(url: string, opts: SendOptions): Promise<T | undefined> {
  const label = opts.label ?? url;
  const startedAt = Date.now();
  let res: Response;
  try {
    res = await fetch(url, {
      method: opts.method,
      signal: opts.signal,
      headers: {
        ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...safeAuthHeaders(url),
        ...opts.headers,
      },
      ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
    });
  } catch (e) {
    const err = new ApiError(label, `${label}: network error (${reasonOf(e)})`);
    throw rejected(e, err, opts.method, url, startedAt, opts);
  }
  const text = await readBody(res, label, opts.method, url, startedAt, opts);
  if (!res.ok) {
    let serverMessage: string | undefined;
    let bodyRetryAfter: number | undefined;
    let serverCode: string | undefined;
    let serverField: string | undefined;
    try {
      const parsed = JSON.parse(text) as {
        error?: unknown; message?: unknown; retryAfterSeconds?: unknown; code?: unknown; field?: unknown;
      };
      const m = parsed?.error ?? parsed?.message;
      if (typeof m === 'string' && m.trim()) serverMessage = m;
      if (typeof parsed?.code === 'string' && parsed.code.trim()) serverCode = parsed.code;
      if (typeof parsed?.field === 'string' && parsed.field.trim()) serverField = parsed.field;
      if (typeof parsed.retryAfterSeconds === 'number'
          && Number.isSafeInteger(parsed.retryAfterSeconds)
          && parsed.retryAfterSeconds >= 0) {
        bodyRetryAfter = parsed.retryAfterSeconds;
      }
    } catch {
      /* non-JSON error body -> fall through to the status message */
    }
    const retryHeader = res.headers && typeof res.headers.get === 'function'
      ? res.headers.get('Retry-After')
      : null;
    const err = new ApiError(
      label,
      serverMessage ?? `${label}: HTTP ${res.status}`,
      res.status,
      parseRetryAfterSeconds(retryHeader) ?? bodyRetryAfter,
      serverCode,
      serverField,
    );
    throw opts.expect?.includes(res.status)
      ? expected(err, opts.method, url, res.status)
      : failed(err, opts.method, url, startedAt, res);
  }
  if (!text.trim()) {
    apiSucceeded(opts.method, url, res.status);
    return undefined;
  }
  let parsed: T;
  try {
    parsed = JSON.parse(text) as T;
  } catch {
    throw failed(new ApiError(label, `${label}: response was not valid JSON`, res.status), opts.method, url, startedAt, res);
  }
  apiSucceeded(opts.method, url, res.status);
  return parsed;
}

/**
 * Defensive text coercion, homed here so every surface handles response-shape
 * quirks the same way. Coerce before trimming: joined API rows occasionally
 * carry a non-string in a field treated as text (e.g. a boolean `attending`),
 * and a bare `.trim()` on it throws — the failure class behind admin#69's
 * forever-spinner.
 */
export const clean = (v?: unknown): string => (v == null ? '' : String(v)).trim();

/**
 * Envelope coercion: accepts a bare array or an `{ items: [...] }` wrapper and
 * always returns a real array — anything else (error object, null, off-shape
 * envelope) becomes [] so a single bad read degrades its slice instead of
 * throwing out of the screen's view-model join.
 */
export const asArray = <T>(v: unknown): T[] => {
  if (Array.isArray(v)) return v as T[];
  const items = (v as { items?: unknown } | null | undefined)?.items;
  return Array.isArray(items) ? (items as T[]) : [];
};

export interface GuardedState<T> {
  data: T | null;
  isLoading: boolean;
  error: string | null;
}

/**
 * The loading/error contract, as a plain function so the guarantee is testable
 * without React: run the loader (fetches AND the view-model transform — so a
 * bad field surfaces as an error state, not a hang), report the result through
 * `set`, and ALWAYS clear isLoading via finally. hooks/useGuardedLoad binds
 * this to component state.
 */
export async function runGuarded<T>(
  load: () => Promise<T>,
  set: (next: GuardedState<T>) => void,
  errorMessage: string,
): Promise<void> {
  set({ data: null, isLoading: true, error: null });
  let data: T | null = null;
  let error: string | null = null;
  try {
    data = await load();
  } catch (e) {
    // A cancelled load is not a failed one: leave `error` null so the screen
    // the reader is walking away from does not flash a message on the way out.
    // isLoading still clears in the finally — the contract this function exists
    // for — and callers with a generation guard (useGuardedLoad, cache.ts)
    // discard the write anyway.
    if (!isCancelled(e)) {
      console.error(`data: guarded load failed (${errorMessage}):`, e);
      if (!(e instanceof ApiError)) apiCaught(errorMessage, e);
      error = errorMessage;
    }
  } finally {
    set({ data, isLoading: false, error });
  }
}
