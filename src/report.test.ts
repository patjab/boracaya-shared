import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LEAVE_GRACE_MS, MAX_BATCH, MAX_BATCH_BYTES, MAX_BREADCRUMBS, MAX_REPORTS_PER_SESSION, MAX_REPORT_BYTES,
  addBreadcrumb, fingerprintOf, flushReports, initReporter, leavePage, report, reportCaught,
  reporterSnapshot, resetReporter, routeTemplate, scrub,
} from './report';
import type { ReportContext, ReportFields } from './report';
import scrubVectors from './scrubVectors.json';

const ENDPOINT = 'https://public-api.test.boracaya.com/telemetry/errors';

const fetchMock = () => fetch as unknown as ReturnType<typeof vi.fn>;
/** The raw JSON string handed to fetch for the n-th batch — what actually crosses the wire. */
const sentBody = (n = 0) => (fetchMock().mock.calls[n][1] as RequestInit).body as string;
const sentBatches = () => fetchMock().mock.calls.map(
  (c) => JSON.parse((c[1] as RequestInit).body as string).reports as Array<Record<string, unknown>>,
);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
  resetReporter();
  initReporter({ app: 'valet', release: 'abc123', endpoint: ENDPOINT,
    context: () => ({ route: '/events/2f853dbf-82b2-4780-8a5a-8bc4029dd1f5/rsvp', eventId: 'evt-1',
      auth: { hasToken: true, expiresInS: 120 }, online: true, ua: 'UA' }) });
});

afterEach(() => {
  resetReporter();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('scrub', () => {
  it('redacts emails, JWTs and bearer tokens', () => {
    const jwt = 'eyJhbGciOiJSUzI1NiIs.eyJlbWFpbCI6ImFAYi5jb20ifQ.c2lnbmF0dXJlLXNpZ25hdHVyZQ';
    expect(scrub(`sent to alex.smith+x@example.co.uk with ${jwt}`)).toBe('sent to [email] with [token]');
    expect(scrub('Authorization: Bearer abc.def.ghi failed')).toBe('Authorization: [token] failed');
  });
  it('caps length', () => {
    expect(scrub('x'.repeat(2000)).length).toBe(500);
  });
});

describe('scrub: linear in its input', () => {
  // Real clocks: the file's fake timers also stand in for performance.now().
  beforeEach(() => vi.useRealTimers());
  const count = (h: string, n: string) => h.split(n).length - 1;
  // Rule 5 as a plain global regex, from its parts: a local part (a run of `[\w.+'~-]` and the
  // escapes of `.`, `+`, `-`, `_`, `'` and `~`, once or twice encoded, that does not start with a
  // quote, or right before the `@` any one escape), a guard that refuses a start inside an escape
  // (`%20`, `%2520`), and the `@` and the domain's dot it reads. The fuzz below also runs it with a
  // part taken away, to count the texts where that part makes a difference, and the rules without
  // rule 6 (`glued: false`), without rule 2's second run (`requery: false`) or without rule 3's
  // (`reparam: false`).
  const LOCAL_CHAR = String.raw`[\w.+'~-]|%(?:25)?(?:2[7BDEbde]|5[Ff]|7[Ee])`;
  const LOCAL_RUN = String.raw`(?!'|%(?:25)?27)(?:${LOCAL_CHAR})+`;
  const ESCAPE = String.raw`%(?:25)?[0-9A-Fa-f]{2}`;
  const INSIDE_ESCAPE = String.raw`(?<=%(?:25)?)[0-9A-Fa-f]{2}|(?<=%(?:25)?[0-9A-Fa-f])[0-9A-Fa-f]`;
  type AddressParts = {
    localRun?: string; loneEscape?: boolean; guard?: boolean; encodedAt?: string; encodedDot?: string;
    glued?: boolean; requery?: boolean; reparam?: boolean;
  };
  const address = ({ localRun = LOCAL_RUN, loneEscape = true, guard = true }: AddressParts, at: string, dot: string) =>
    new RegExp(`${guard ? `(?!${INSIDE_ESCAPE})` : ''}(?:${localRun}${loneEscape ? `|${ESCAPE}` : ''})`
      + `(?:${at})[\\w-]+(?:(?:${dot})[\\w-]+)+`, 'g');
  const CREDENTIAL = /(%(?:25)?[0-9A-F]{2}|\b)(invite|invited|rsvpEmail|Policy|Signature|Key-Pair-Id|X-Amz-Signature|X-Amz-Credential|X-Amz-Security-Token)(=|%(?:25)?3D)[^&#\s"'<>()]+/gi;
  // Rule 2 on one token: the query and fragment of a URL or a path.
  const dropQueryOf = (token: string) => {
    let start = 0;
    if (!token.startsWith('/')) {
      start = token.search(/https?:\/\//i);
      if (start < 0) return token;
    }
    const q = token.slice(start).search(/[?#]/);
    return q < 0 ? token : `${token.slice(0, start + q)}?[query]`;
  };
  // The same eight rules written as plain global regexes: what `scrub` must keep computing.
  const plainRules = (text: string, parts: AddressParts = {}): string => text
    .replace(/\bBearer\s+\S+/gi, '[token]')
    .replace(/[^\s"'<>()]+/g, dropQueryOf)
    .replace(CREDENTIAL, '$1$2$3[token]')
    .replace(/\b[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[token]')
    .replace(address(parts, parts.encodedAt ?? '@|%(?:25)?40', parts.encodedDot ?? String.raw`\.|%2[Ee]`), '[email]')
    // Rule 6: an `@` and a domain right after a replaced address.
    .replace(/\[email\](?:@|%(?:25)?40)[\w-]+(?:(?:\.|%2[Ee])[\w-]+)+/g, (m) => (parts.glued === false ? m : '[email]'))
    // Rule 2 again: an address that took a `'` joined the two tokens of a URL or path it split.
    .replace(/[^\s"'<>()]+/g, (token) => (parts.requery === false ? token : dropQueryOf(token)))
    // Rule 3 again: a value runs on through the `?[query]` that rule 2's second run put after it.
    .replace(CREDENTIAL, (m: string, lead: string, name: string, equals: string) => (
      parts.reparam === false ? m : `${lead}${name}${equals}[token]`))
    .replace(/\/invites\/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}[A-Za-z0-9_]*/g, '/invites/{id}')
    // Rule 8: 43 run characters with a digit, an upper- and a lower-case letter, glued to no other
    // run character, or only to the hex digits of an escape before them.
    .replace(/(?:(?<![\w-])|(?<=%(?:25)?[0-9A-Fa-f]{2}))(?=[\w-]{0,42}\d)(?=[\w-]{0,42}[A-Z])(?=[\w-]{0,42}[a-z])[\w-]{43}(?![\w-])/g, '[token]')
    .slice(0, 500);

  it('finds exactly what the plain patterns find (seeded fuzz)', () => {
    let seed = 2915;
    const rand = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = (chars: string, n: number) => {
      let w = '';
      for (let k = 0; k < n; k += 1) w += chars[Math.floor(rand() * chars.length)];
      return w;
    };
    // Runs of each rule's leading characters, cut short and long around the 8-character segment
    // minimum, with the separators and neighbours that end a run or a match: `.`, `-`, `_`, `+`
    // (address-only), quotes and tildes, `@`, `%40`, `%2540`, percent escapes a local part reads and
    // ones it does not, once and twice encoded, a stray or incomplete `%`, word boundaries inside a
    // run (`-`), credential parameters with an encoded `=`, a 43-character key, and other text.
    const runChars = 'aZ9_-';
    const escapes = ['%2B', '%2b', '%2E', '%2d', '%5F', '%252B', '%252e', '%27', '%7E', '%2527',
      '%255F', '%257E', '%252D', '%25', '%40', '%20', '%2F', '%66', '%2520'];
    const struct = ['.', '.', '-', '_', '+', '@', '@', '%40', '%', '%4', ' ', '/', ':', '(', ')', 'Bearer ',
      '[token]', '[email]', '\u00e9', 'é', '?', '=', '/invites/',
      '%2B', '%2b', '%2E', '%25', '%2e', '%2540', '%2F', '%2', '%20', '%2520', '%5F', '%2D', '%22',
      "'", "'", '~', '%27', '%7e', 'invite', '%3D', '%253D', '%3F', '%26',
      'q3Jx0pV7mC1sZk8Yb2N4hT6uWfA9eRdLoGiPyUvXc5E', 'abJx0pV7mC1sZk8Yb2N4hT6uWfA9eRdLoGiPyUvXc5E'];
    const run = (lo: number, hi: number, chars = runChars) => pick(chars, lo + Math.floor(rand() * (hi - lo + 1)));
    // Near-misses as well as hits: segments around the 8-character minimum, one to three labels
    // after an `@`, `%40` or `%2540`, joined by a dot, an encoded dot or another escape, a local
    // part made of address-only characters, with an escape it reads or one it does not first,
    // inside or last in some.
    const jwtLike = () => [run(6, 11), run(6, 11), run(6, 11)].join(rand() < 0.9 ? '.' : '-.');
    const localPart = () => (rand() < 0.6 ? run(1, 6, "a.+-_9'~")
      : `${run(0, 3, "a.+-_9'~")}${escapes[Math.floor(rand() * escapes.length)]}${run(0, 3, "a.+-_9'~")}`);
    const domainDot = () => (rand() < 0.5 ? '.' : ['%2E', '%2e', '%2F'][Math.floor(rand() * 3)]);
    const domainLike = () => Array.from({ length: Math.floor(rand() * 3) + 1 }, () => run(0, 4, 'b-_8'))
      .reduce((domain, label) => `${domain}${domainDot()}${label}`);
    const addressLike = () => `${localPart()}${rand() < 0.5 ? '@' : rand() < 0.6 ? '%40' : '%2540'}${domainLike()}`;
    // A parameter after an escape, a space or nothing, its `=` literal or encoded once or twice
    // (or another escape), its value short, a key, or cut by an encoded `&`.
    const oneOf = (options: string[]) => options[Math.floor(rand() * options.length)];
    const paramLike = () => `${oneOf(['', ' ', '%3F', '%26', '%2526'])}${oneOf(['invite', 'Signature', 'next', 'reinvite'])}`
      + `${oneOf(['=', '%3D', '%3d', '%253D', '%3E'])}${oneOf([run(0, 8), 'q3Jx0pV7mC1sZk8Yb2N4hT6uWfA9eRdLoGiPyUvXc5E',
        `${run(1, 4)}%26${run(1, 4)}`, `${run(1, 4)}%2526${run(1, 4)}`])}`;
    // A URL or a path with an address whose local part holds a `'`, a query or a fragment after it
    // or not.
    const quotedPathLike = () => `${oneOf(['/', '/a/', 'https://x.test/', 'x/'])}${localPart()}'${addressLike()}`
      + `${oneOf(['', '?', '?q=1', '#f', '/b?c', '/invite=k#f', '%3Finvite%3Dk#', '/Policy=#f'])}`;
    let tokens = 0;
    let emails = 0;
    let escapedEmails = 0;
    let encodedEquals = 0;
    let quoteLeads = 0;
    let loneEscapes = 0;
    let guardedStarts = 0;
    let encodedDotsOrAts = 0;
    let requeried = 0;
    let reparamed = 0;
    let gluedDomains = 0;
    for (let i = 0; i < 20000; i += 1) {
      let text = '';
      for (let k = 1 + Math.floor(rand() * 10); k > 0; k -= 1) {
        const r = rand();
        if (r < 0.3) text += struct[Math.floor(rand() * struct.length)];
        else if (r < 0.5) text += run(1, 12);
        else if (r < 0.65) text += jwtLike();
        else if (r < 0.85) text += addressLike();
        else if (r < 0.93) text += paramLike();
        else if (r < 0.96) text += quotedPathLike();
        else text += run(1, 4, 'abcXYZ0123');
      }
      const out = scrub(text);
      expect(out, JSON.stringify(text)).toBe(plainRules(text));
      if (count(out, '[token]') > count(text, '[token]')) tokens += 1;
      if (count(out, '[email]') > count(text, '[email]')) emails += 1;
      // A credential or a key after an encoded `=` was replaced.
      if (/%(?:25)?3D\[token\]/i.test(out) && !/%(?:25)?3D\[token\]/i.test(text)) encodedEquals += 1;
      // A local part read an escape: without the escapes in a run, the address rules give
      // another result.
      if (plainRules(text, { localRun: String.raw`(?!')[\w.+'~-]+` }) !== out) escapedEmails += 1;
      // A local part did not start with a quote: with a quote allowed first, they give another result.
      if (plainRules(text, { localRun: `(?:${LOCAL_CHAR})+` }) !== out) quoteLeads += 1;
      // An escape right before an `@` was the local part.
      if (plainRules(text, { loneEscape: false }) !== out) loneEscapes += 1;
      // A start inside an escape was refused: without the guard, a local part is read from an
      // escape's hex digits.
      if (plainRules(text, { guard: false }) !== out) guardedStarts += 1;
      // Rule 5 read a `%2540` or an encoded dot that a form with `@`, `%40` and literal dots does not.
      if (plainRules(text, { encodedAt: '@|%40', encodedDot: String.raw`\.` }) !== out) encodedDotsOrAts += 1;
      // An `@` and a domain right after a replaced address went.
      if (plainRules(text, { glued: false }) !== out) gluedDomains += 1;
      // An address took the `'` that split a URL or path, and rule 2's second run dropped its query;
      // a credential value ran on through that `?[query]`, and rule 3's second run took it. No other
      // character that ends a token is one a local part reads, so neither run changes a text with no
      // `'` (the check above holds for every text).
      if (text.includes("'")) {
        if (plainRules(text, { requery: false }) !== out) requeried += 1;
        if (plainRules(text, { reparam: false }) !== out) reparamed += 1;
      }
    }
    // The inputs really exercise the parameter, JWT, address and key rules, a value after an
    // encoded `=`, escaped local parts, a quote that starts no local part, an escape as the local
    // part, starts refused inside an escape, double-encoded `@` signs and encoded dots included,
    // a domain glued after an address, and a URL or path joined by an address that took its `'`,
    // with a credential value before its fragment too, not only text they leave alone.
    expect(tokens).toBeGreaterThan(2000);
    expect(emails).toBeGreaterThan(2000);
    expect(encodedEquals).toBeGreaterThan(500);
    expect(escapedEmails).toBeGreaterThan(500);
    expect(quoteLeads).toBeGreaterThan(100);
    expect(loneEscapes).toBeGreaterThan(100);
    expect(guardedStarts).toBeGreaterThan(500);
    expect(encodedDotsOrAts).toBeGreaterThan(1000);
    expect(gluedDomains).toBeGreaterThan(50);
    expect(requeried).toBeGreaterThan(100);
    expect(reparamed).toBeGreaterThan(50);
    // Its counters run the rules some 200,000 times, near vitest's 5 s default on a loaded machine;
    // it gets the frozen-rules fuzz's time.
  }, 60_000);

  it.each([
    ['a run of word characters', 'a'.repeat(32 * 1024)],
    ['a run of dashes and letters', 'a-'.repeat(16 * 1024)],
    ['a run of dotted segments', 'a.'.repeat(16 * 1024)],
    ['an address local part with no domain', `${'a.'.repeat(16 * 1024)}@`],
    ['an encoded address local part with no domain', `${'a+'.repeat(16 * 1024)}%40`],
    ['a run of JWT-length segments joined by dashes', 'abcdefghi-'.repeat(3277)],
    ['a run of percent escapes', '%2B'.repeat(10923)],
    ['an escaped local part with no domain', `${'a%2B'.repeat(8 * 1024)}@`],
    ['an escaped local part with an encoded @ and no domain', `${'a%2E'.repeat(8 * 1024)}%40`],
    ['encoded @ signs, each before a name without a dot', '%40bbbbbbb'.repeat(3277)],
    ['percent-encoded words with no address', 'word%20'.repeat(4682)],
    ['stray and incomplete percent escapes', '%4%a'.repeat(8 * 1024)],
    ['a long domain of labels joined by encoded dots', `a@${'b%2E'.repeat(8 * 1024)}`],
    ['encoded @ signs, each before a label and an encoded dot', '%40b%2E'.repeat(4682)],
    ['a run of %25 escapes', '%25'.repeat(10923)],
    ['double-encoded @ signs, each before a name without a dot', '%2540bbbbb'.repeat(3277)],
    ['a run of double-encoded escapes a local part reads', '%252B'.repeat(6554)],
    ['names between escapes no local part reads, each before an encoded @', '%20a%40b'.repeat(4096)],
    ['a local part of letters and quotes with no domain', `${"a'".repeat(16 * 1024)}@`],
    ['encoded quotes, each before a name', '%27a'.repeat(8 * 1024)],
    ['credential names, each after an escape and before an encoded =', '%26invite%3D'.repeat(2730)],
    ['a run of encoded = signs between letters', '%3Da'.repeat(8 * 1024)],
    ['paths that addresses with a quote join, each with a query', "/a/o'b@x.ya?q".repeat(2521)],
    ['an address, then an encoded @ and a long domain of encoded dots', `a%40b.c%40${'b%2E'.repeat(8 * 1024)}`],
    ['addresses, each glued to an @ with no domain', 'a@b.c@'.repeat(5461)],
  ])('scrubs %s of 32 KiB well under a second', (_name, text) => {
    const started = performance.now();
    scrub(text);
    expect(performance.now() - started).toBeLessThan(250);
  });

  it('still redacts a credential that the length cap would cut', () => {
    const jwt = `${'a'.repeat(300)}.${'b'.repeat(300)}.${'c'.repeat(300)}`;
    expect(scrub(`at ${jwt} x`)).toBe('at [token] x');
    expect(scrub(`${'x'.repeat(498)} ${'p'.repeat(40)}@example.com`)).toBe(`${'x'.repeat(498)} [`);
  });
});

// The table both this package and the boracaya-cdk telemetry ingest are tested against.
describe('scrub vector table', () => {
  it.each(scrubVectors.map((v) => [v.name, v] as const))('%s', (_name, v) => {
    expect(scrub(v.in)).toBe(v.out);
    expect(scrub(v.out)).toBe(v.out);
  });

  it('covers each URL credential shape and the strings that must not change', () => {
    const names = scrubVectors.map((v) => v.name);
    expect(new Set(names).size).toBe(names.length);
    expect(scrubVectors.filter((v) => v.in === v.out).length).toBeGreaterThanOrEqual(10);
    for (const v of scrubVectors) expect(v.out.length).toBeLessThan(500);
  });
});

describe('scrub: URL credentials', () => {
  const INVITE = 'q3Jx0pV7mC1sZk8Yb2N4hT6uWfA9eRdLoGiPyUvXc5E';
  const UUID = '2f853dbf-6c1e-4f0a-9d53-0d4f6f3a9b11';
  const SIGNED = 'https://media.example.test/uploads/evt-1/a.jpg?Policy=eyJTdGF0ZW1lbnQi&Signature=Zm9vYmFy~-_&Key-Pair-Id=K2ABCDEFGHIJKL';
  const PRESIGNED = 'https://s3.example.test/b/k?X-Amz-Credential=AKIAEXAMPLE%2F20261205&X-Amz-Signature=3b1f0c6d9a8e';

  it.each([
    ['an invitation link', `Failed to load https://app.example.test/e/evt-1/?invite=${INVITE}`, INVITE],
    ['an invitation path', `/e/evt-1/?invite=${INVITE}`, INVITE],
    ['a bare invitation token', `token ${INVITE} refused`, INVITE],
    ['a signed media policy', `Failed to load ${SIGNED}`, 'Policy=eyJ'],
    ['a signed media signature', `Failed to load ${SIGNED}`, 'Signature=Zm9'],
    ['a signed media key pair', `Failed to load ${SIGNED}`, 'K2ABCDEFGHIJKL'],
    ['a presigned signature', `PUT ${PRESIGNED}`, '3b1f0c6d9a8e'],
    ['a presigned credential', `PUT ${PRESIGNED}`, 'AKIAEXAMPLE'],
    ['an organizer invite id', `GET https://app.example.test/invites/${UUID}`, UUID],
    ['a percent-encoded address', 'rsvpEmail=ana.cruz%40example.com', 'ana.cruz%40example.com'],
    ['a percent-encoded address in prose', 'no guest ana.cruz%40example.com', 'ana.cruz'],
    ['an address whose local part holds escapes, in a path', '/accounts/ACCT%23fixture.guest%2Btag%40example.com/', 'fixture'],
    ['an address whose local part holds escapes, literal @', 'sent to fixture%2bguest@example.com', 'fixture'],
    ['an address with an encoded dot in its domain', 'sent to fixture%40example%2Ecom', 'fixture'],
    ['an address with a double-encoded @', 'sent to fixture.guest%2540example.com', 'fixture'],
    ['an invitation key after an encoded =', `next=%2Fe%2Fevt-1%2F%3Finvite%3D${INVITE}%26lang%3Den`, INVITE],
    ['a signature after an encoded =', 'u=https%3A%2F%2Fmedia.example%2Fa.jpg%3FSignature%3DZm9vYmFy~-_', 'Zm9vYmFy'],
    ['an address with an apostrophe in its local part', "sent to mary.o'brien%40example.com", 'mary'],
  ])('removes %s', (_name, text, secret) => {
    expect(scrub(text)).not.toContain(secret);
  });

  it('leaves ordinary frames, ids in paths and prose alone', () => {
    for (const text of [
      'at getJson (https://host/assets/data-a1b2c3d4.js:1:2345)', 'at x (data.js:1:1)',
      'at f (https://host/assets/SwitchboardMessagesView-a1b2c3d4.js:3:14)', `guest ${UUID}`,
      `/events/${UUID}/rsvp`, 'why? and/or x=1', 'reinvite=yes',
    ]) expect(scrub(text)).toBe(text);
  });

  it('keeps every one of them off the wire: message, stack, component stack and crumbs', () => {
    const invited = `https://app.example.test/e/evt-1/?invite=${INVITE}`;
    addBreadcrumb({ type: 'note', detail: `/e/evt-1/?invite=${INVITE}` });
    report('uncaught', {
      message: `Failed to load ${SIGNED} and ${PRESIGNED}`,
      name: 'Error',
      stack: `Error: x\n    at open (${invited}:1:1)\n    at go (https://app.example.test/invites/${UUID}:2:2)`,
      componentStack: `at Gallery (${SIGNED}) rsvpEmail=ana.cruz%40example.com`,
    });
    flushReports();
    const body = sentBody();
    for (const secret of [INVITE, UUID, 'eyJTdGF0ZW1lbnQi', 'Zm9vYmFy', 'K2ABCDEFGHIJKL', 'AKIAEXAMPLE', '3b1f0c6d9a8e', 'ana.cruz']) {
      expect(body).not.toContain(secret);
    }
    const r = JSON.parse(body).reports[0];
    expect(r.stack).toEqual(['Error: x', 'at open (https://app.example.test/e/evt-1/?[query])',
      'at go (https://app.example.test/invites/{id}:2:2)']);
  });

  it.each([
    ['GET https://api.example.test/x?auth=Bearer opaqueSecret123 failed', 'GET https://api.example.test/x?[query] failed'],
    ['Signature=Bearer opaqueSecret123', 'Signature=[token]'],
    ['from p%40ana.cruz@example.com today', 'from [email] today'],
  ])('removes a Bearer value or an address the URL and parameter rules do not see whole: %s', (text, out) => {
    expect(scrub(text)).toBe(out);
  });

  it('never keeps more of any value or fragment the original rules removed (seeded fuzz)', () => {
    // The original rules (Bearer, a credential parameter after a word boundary and a literal `=`,
    // JWT, an address with a literal `@`, then one with `%40`, both with literal dots in the domain,
    // the invite path, a bare 43-character key, in that order), frozen here as they were, and what
    // each removed. Two counts, each of which may never be higher in scrub's output than in what the
    // original rules left:
    //  - every whole removed value of 4 or more characters (a Bearer value without the word), so a
    //    value made only of short runs (`Bearer ab.cd-ef`) is counted too. A value that the text
    //    holds more often than they removed it is also something else there, such as a parameter
    //    name (`Signature=invite%3D` before `invite%3D<key>`); its count says nothing about it, so
    //    it is left to the n-gram count;
    //  - every 5-character alphanumeric n-gram of the input that they removed. Fresh random words and
    //    uuids make each fragment traceable to the value it came from, so a JWT tail or an address
    //    domain left behind when another rule rewrote the value's first part shows.
    const originalRules = (text: string): [string, string[], number] => {
      const removed: string[] = [];
      let encoded = 0;
      const left = text
        .replace(/\bBearer\s+\S+/gi, (m) => { removed.push(m.replace(/^Bearer\s+/i, '')); return '[token]'; })
        .replace(/\b(invite|invited|rsvpEmail|Policy|Signature|Key-Pair-Id|X-Amz-Signature|X-Amz-Credential|X-Amz-Security-Token)=([^&#\s"'<>()]+)/gi,
          (_m, name: string, value: string) => { removed.push(value); return `${name}=[token]`; })
        .replace(/\b[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, (m) => { removed.push(m); return '[token]'; })
        .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, (m) => { removed.push(m); return '[email]'; })
        .replace(/[\w.+-]+%40[\w-]+(?:\.[\w-]+)+/g, (m) => { removed.push(m); encoded += 1; return '[email]'; })
        .replace(/\/invites\/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}[A-Za-z0-9_]*)/g,
          (_m, id: string) => { removed.push(id); return '/invites/{id}'; })
        .replace(/[A-Za-z0-9_-]+/g, (run) => {
          if (run.length !== 43 || !/\d/.test(run) || !/[A-Z]/.test(run) || !/[a-z]/.test(run)) return run;
          removed.push(run);
          return '[token]';
        });
      // A value that holds a placeholder an earlier rule wrote is not input text.
      return [left, removed.filter((v) => v.length >= 4 && !/\[(token|email|query)\]|\{id\}/.test(v)), encoded];
    };
    let seed = 1913;
    const rand = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = (chars: string, n: number) => {
      let w = '';
      for (let k = 0; k < n; k += 1) w += chars[Math.floor(rand() * chars.length)];
      return w;
    };
    const alnum = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    const word = (lo: number, hi: number) => pick(alnum, lo + Math.floor(rand() * (hi - lo + 1)));
    const uuid = () => [8, 4, 4, 4, 12].map((n) => pick('0123456789abcdefABCDEF', n)).join('-');
    // An address with a literal or an encoded `@` (`%40`, `%2540`) and a literal or an encoded dot,
    // and the separators a list of them is written with, none of which an address reads.
    const address = () => `${word(1, 6)}${['@', '%40', '%2540'][Math.floor(rand() * 3)]}${word(2, 6)}`
      + `${['.', '.', '%2E', '%2e'][Math.floor(rand() * 4)]}${word(2, 3)}`;
    const separators = [' ', ', ', '%20', '%2C', '%3B', '%252C'];
    // What two addresses are glued by: a character a domain or a local part holds, or its escape.
    const glues = ['.', '-', '_', '~', "'", '+', '%2B', '%2D', '%2E', '%2e', '%5F', '%27', '%7E'];
    let listed = false;
    const struct = ['Bearer ', 'bearer\t', 'Bearer', ' ', '/', '?', '#', '&', '=', '.', '-', '_', '@', '%40', '(', ')',
      'https://', '/invites/', '?auth=', 'Signature=', 'invite=', 'Key-Pair-Id=', '[token]', '{id}', '%2B', '%2e',
      '%5f', '%20', "'", '~', '%27', '%3D', 'invite%3D', '%', '%25', '%26', '%3F', 'Signature%253D'];
    const piece = () => {
      const r = rand();
      if (r < 0.4) return struct[Math.floor(rand() * struct.length)];
      if (r < 0.58) return word(1, 6);
      if (r < 0.7) return word(8, 12);
      if (r < 0.82) return `/invites/${uuid()}`;
      if (r < 0.84) return word(43, 43);
      // A key after an escape or a bare `%`, its first two characters hex digits.
      if (r < 0.86) return `${['%', '%25', '%3D', '%253D'][Math.floor(rand() * 4)]}${pick('0123456789abcdefABCDEF', 2)}${word(41, 41)}`;
      if (r < 0.93) return `${word(8, 12)}.${word(8, 12)}.${word(8, 12)}`;
      // One address, or a list of two or three joined by separators or glued together.
      let list = address();
      for (let n = Math.floor(rand() * 3); n > 0; n -= 1) {
        if (rand() < 0.75) {
          list += separators[Math.floor(rand() * separators.length)];
          listed = true;
        } else {
          list += glues[Math.floor(rand() * glues.length)];
        }
        list += address();
      }
      return list;
    };
    // Two addresses glued with no separator, the first one's domain running straight into the
    // second one's local part (`fixture%40example.com~other@example.org`,
    // `fixture%40example%2Ecom%2Eother%40example.org`), are checked like any other text; the count
    // below shows the fuzz writes them.
    const glued = /(?:@|%(?:25)?40)[\w-]+(?:(?:\.|%2[Ee])[\w-]+)+(?:[\w.+'~-]|%(?:25)?(?:2[7BDEbde]|5[Ff]|7[Ee]))*(?:@|%(?:25)?40)[\w-]+(?:(?:\.|%2[Ee])[\w-]+)+/;
    const grams = (text: string) => {
      const g = new Set<string>();
      for (const run of text.match(/[A-Za-z0-9]{5,}/g) ?? []) {
        for (let i = 0; i + 5 <= run.length; i += 1) g.add(run.slice(i, i + 5));
      }
      return g;
    };
    const count = (h: string, n: string) => h.split(n).length - 1;
    const placeholders = 'token email query invites bearer';
    let shortRunValues = 0;
    let hexKeysAfterPercent = 0;
    let encodedAddresses = 0;
    let separatedLists = 0;
    let gluedPairs = 0;
    for (let i = 0; i < 20000; i += 1) {
      let text = '';
      listed = false;
      for (let k = 1 + Math.floor(rand() * 12); k > 0; k -= 1) text += piece();
      if (glued.test(text)) gluedPairs += 1;
      const out = scrub(text);
      const [left, removed, encoded] = originalRules(text);
      for (const value of removed) {
        if (count(text, value) > removed.filter((v) => v === value).length) continue;
        expect(count(out, value), JSON.stringify([text, value, left, out])).toBeLessThanOrEqual(count(left, value));
      }
      for (const gram of grams(text)) {
        if (placeholders.includes(gram.toLowerCase()) || count(left, gram) >= count(text, gram)) continue;
        expect(count(out, gram), JSON.stringify([text, gram, left, out])).toBeLessThanOrEqual(count(left, gram));
      }
      if (removed.some((v) => !/[A-Za-z0-9]{5}/.test(v))) shortRunValues += 1;
      // A key after a `%` whose first two characters read as the escape's hex digits.
      if (removed.some((v) => /^[0-9A-Fa-f]{2}[\w-]{41}$/.test(v) && text.includes(`%${v}`))) hexKeysAfterPercent += 1;
      if (encoded > 0) encodedAddresses += 1;
      if (listed) separatedLists += 1;
    }
    // Values the n-gram count alone cannot see do occur, and so do keys whose first characters an
    // escape before them could take, addresses the original encoded-address rule removed and lists
    // of addresses joined by a separator, and texts with two addresses glued together. Most of
    // those come from the lists glued rather than joined: with a separator at every joint, fewer
    // than 1000 texts hold a glued pair.
    expect(shortRunValues).toBeGreaterThan(100);
    expect(hexKeysAfterPercent).toBeGreaterThan(100);
    expect(encodedAddresses).toBeGreaterThan(1000);
    expect(separatedLists).toBeGreaterThan(2000);
    expect(gluedPairs).toBeGreaterThan(2000);
  }, 60_000);

  it('is a fixed point on a seeded random mix of the rule alphabet', () => {
    const pieces = ['https://', 'http://', 'HTTPS://', '/', '?', '#', '&', '=', 'invite', 'invited', 'rsvpEmail',
      'Policy', 'Signature', 'Key-Pair-Id', 'X-Amz-Signature', 'X-Amz-Credential', '%40', '%4', '@', '.', 'a', 'Z',
      '9', '-', '_', ' ', '(', ')', '"', "'", '<', 'Bearer ', '/invites/', UUID, INVITE, 'aaaaaaaa', 'example.com',
      '\u00a0', '\u2028', '[token]', '?[query]', '{id}', 'x.y', '%2B', '%2e', '%25', '%2540', '%2E', '%2F',
      '%20', '%2520', '%5F', '%2D', '%22', '~', '%27', '%7E', '%3D', '%253D', '%26', '%3F', '%',
      'abJx0pV7mC1sZk8Yb2N4hT6uWfA9eRdLoGiPyUvXc5E',
      // A URL and a path with an address that holds a `'`, then a fragment or a query, or a
      // credential value and a fragment.
      "https://x.test/o'b@x.ya#f", "/u/o'b@x.ya?q=1", "/u/o'b@x.ya/invite=k#f", "https://x.test/o'b@x.ya%3FPolicy%3D"];
    let seed = 2840;
    const rand = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    let checked = 0;
    for (let i = 0; i < 20000; i += 1) {
      const n = 1 + Math.floor(rand() * 10);
      let text = '';
      for (let k = 0; k < n; k += 1) text += pieces[Math.floor(rand() * pieces.length)];
      const once = scrub(text);
      if (once.length >= 500) continue; // the cap cuts a replacement short; only uncut output is a fixed point
      checked += 1;
      expect(scrub(once), JSON.stringify(text)).toBe(once);
    }
    expect(checked).toBeGreaterThan(19000);
  });
});

describe('routeTemplate', () => {
  it('drops the host and query and replaces identifier segments', () => {
    expect(routeTemplate('https://valet-api.boracaya.com/events/2f853dbf-82b2-4780-8a5a-8bc4029dd1f5/stages/PRECHECKIN/responses/9a8b7c6d5e4f3a2b?x=1'))
      .toBe('/events/{id}/stages/PRECHECKIN/responses/{id}');
    expect(routeTemplate('/events/42/members/alex-and-alexa-2026-wedding-planner')).toBe('/events/{id}/members/{id}');
  });
  it('tolerates a bare path', () => {
    expect(routeTemplate('/accounts/me#top')).toBe('/accounts/me');
  });
});

describe('fingerprintOf', () => {
  it('keys api failures on call + status, not on the message', () => {
    const a = fingerprintOf('valet', 'api', { label: 'invites', method: 'GET', routeTemplate: '/events/{id}/invites', status: 401, message: 'HTTP 401 at 12:00' });
    const b = fingerprintOf('valet', 'api', { label: 'invites', method: 'GET', routeTemplate: '/events/{id}/invites', status: 401, message: 'HTTP 401 at 13:00' });
    const c = fingerprintOf('valet', 'api', { label: 'invites', method: 'GET', routeTemplate: '/events/{id}/invites', status: 503, message: 'x' });
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toMatch(/^[0-9a-f]{8}$/);
  });
  it('keys render errors on name + first frame with the chunk hash and line numbers stripped', () => {
    const a = fingerprintOf('shore', 'render', { name: 'TypeError', message: 'x', stack: ['TypeError: x', 'at render (https://x/assets/index-a1b2c3d4.js:1:2345)'] });
    const b = fingerprintOf('shore', 'render', { name: 'TypeError', message: 'y', stack: ['TypeError: y', 'at render (https://x/assets/index-ffeeddcc.js:9:1)'] });
    expect(a).toBe(b);
  });
  it('falls back to the digit-stripped message when there is no frame', () => {
    const a = fingerprintOf('shore', 'uncaught', { message: 'row 12 missing' });
    const b = fingerprintOf('shore', 'uncaught', { message: 'row 99 missing' });
    expect(a).toBe(b);
  });
});

describe('report', () => {
  it('is a no-op before init and never throws', () => {
    resetReporter();
    expect(() => report('api', { message: 'x' })).not.toThrow();
    expect(reporterSnapshot().queued).toBe(0);
  });

  it('builds the allowlisted shape with context, crumbs, scrubbed text and the request id', () => {
    addBreadcrumb({ type: 'route', detail: '/events/evt-1/rsvp' });
    addBreadcrumb({ type: 'click', detail: 'Save alex@example.com' });
    report('api', { message: 'invites: HTTP 401 for alex@example.com', name: 'ApiError', label: 'invites',
      method: 'GET', url: 'https://valet-api.boracaya.com/events/2f853dbf-82b2-4780-8a5a-8bc4029dd1f5/invites',
      status: 401, requestId: 'req-1', durationMs: 42, stack: 'ApiError: x\n  at getJson (data.js:1:1)' });
    flushReports();
    const [batch] = sentBatches();
    expect(batch).toHaveLength(1);
    const r = batch[0];
    expect(r).toMatchObject({
      v: 1, kind: 'api', app: 'valet', release: 'abc123', name: 'ApiError', label: 'invites', method: 'GET',
      routeTemplate: '/events/{id}/invites', status: 401, requestId: 'req-1', durationMs: 42,
      message: 'invites: HTTP 401 for [email]', route: '/events/{id}/rsvp', eventId: 'evt-1',
      auth: { hasToken: true, expiresInS: 120 }, online: true, ua: 'UA', automated: false,
    });
    expect(r.sessionId).toBe(reporterSnapshot().sessionId);
    expect(r.fingerprint).toMatch(/^[0-9a-f]{8}$/);
    expect(r.stack).toEqual(['ApiError: x', 'at getJson (data.js:1:1)']);
    expect(r.breadcrumbs).toEqual([
      expect.objectContaining({ type: 'route', detail: '/events/evt-1/rsvp' }),
      expect.objectContaining({ type: 'click', detail: 'Save [email]' }),
    ]);
    expect(JSON.stringify(r)).not.toContain('example.com');
    expect(fetchMock().mock.calls[0][0]).toBe(ENDPOINT);
    expect((fetchMock().mock.calls[0][1] as RequestInit).keepalive).toBe(true);
  });

  it("reads the endpoint's answer to a batch, which it otherwise ignores", async () => {
    const res = new Response('{"accepted":1}', { status: 202, headers: { 'Cache-Control': 'no-store' } });
    fetchMock().mockResolvedValue(res);
    report('uncaught', { message: 'boom' });
    // Read, not cancelled: a cancel also leaves bodyUsed true, and the browser
    // reports it as a failed request (discardBody.ts).
    const read = vi.spyOn(res, 'text');
    const cancel = vi.spyOn(res.body!, 'cancel');
    flushReports();
    expect(fetchMock()).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(res.bodyUsed).toBe(true));
    expect(read).toHaveBeenCalledTimes(1);
    expect(cancel).not.toHaveBeenCalled();
  });

  /** Lets the batch's promise chain settle, then names any rejection it left unhandled. */
  const unhandledAfterFlush = async () => {
    const seen: unknown[] = [];
    const onUnhandled = (reason: unknown) => void seen.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      flushReports();
      // Unhandled rejections are reported once the microtask queue has drained,
      // so wait for real macrotasks rather than a fixed count of microtasks.
      vi.useRealTimers();
      for (let i = 0; i < 5; i += 1) await new Promise((r) => setTimeout(r, 0));
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
    return seen;
  };

  it('a batch whose answer cannot be read is dropped quietly', async () => {
    fetchMock().mockResolvedValue({ status: 202, ok: true });
    report('uncaught', { message: 'boom' });
    await expect(unhandledAfterFlush()).resolves.toEqual([]);
    expect(fetchMock()).toHaveBeenCalledTimes(1);
  });

  it('a batch whose answer breaks off mid-body is dropped quietly', async () => {
    fetchMock().mockResolvedValue({
      status: 202, ok: true, text: () => Promise.reject(new TypeError('connection reset')),
    });
    report('uncaught', { message: 'boom' });
    await expect(unhandledAfterFlush()).resolves.toEqual([]);
    expect(fetchMock()).toHaveBeenCalledTimes(1);
  });

  it('omits absent optional fields and context', () => {
    initReporter({ app: 'shore', release: 'local', endpoint: ENDPOINT });
    report('uncaught', { message: 'boom' });
    flushReports();
    const r = sentBatches()[0][0];
    expect(Object.keys(r).sort()).toEqual(['app', 'automated', 'breadcrumbs', 'fingerprint', 'kind', 'message', 'release', 'sessionId', 't', 'v']);
  });

  it('stamps automated from navigator.webdriver: true under Playwright, false for a person, false with no navigator', () => {
    // distinct labels: api fingerprints key on the call, and a repeat is deduped per session
    vi.stubGlobal('navigator', { webdriver: true });
    report('api', { message: 'driven', label: 'a' });
    vi.stubGlobal('navigator', { webdriver: false });
    report('api', { message: 'a person', label: 'b' });
    vi.stubGlobal('navigator', undefined);
    report('api', { message: 'no navigator at all', label: 'c' });
    vi.advanceTimersByTime(LEAVE_GRACE_MS); // status-less api reports wait out the leave grace
    flushReports();
    expect(sentBatches()[0].map((r) => [r.message, r.automated])).toEqual([
      ['driven', true], ['a person', false], ['no navigator at all', false],
    ]);
  });

  it('drops unknown keys from the fields and from the context: neither key nor value reaches the wire', () => {
    // Values are deliberately NOT scrub-shaped, so only the allowlist can keep them off the wire.
    initReporter({ app: 'valet', release: 'abc123', endpoint: ENDPOINT,
      context: () => ({ route: '/r', secretToken: 'sk-CTX-LEAK', password: 'hunter2-ctx' } as ReportContext) });
    report('api', { message: 'a', label: 'a', status: 500,
      secretToken: 'sk-FIELD-LEAK', apiKey: 'ak-FIELD-LEAK' } as ReportFields);
    flushReports();
    const body = sentBody();
    expect(JSON.parse(body).reports[0]).toMatchObject({ message: 'a', label: 'a', route: '/r' });
    for (const s of ['secretToken', 'sk-CTX-LEAK', 'sk-FIELD-LEAK', 'password', 'hunter2-ctx', 'apiKey', 'ak-FIELD-LEAK']) {
      expect(body).not.toContain(s);
    }
  });

  it('scrubs every free-text field end to end: message, name, label, url, requestId, stack, componentStack, crumbs, context', () => {
    // One email, one JWT and one bearer token per field, all distinct, so a leak names the field that leaked.
    const email = (f: string) => `${f}.owner@leak-${f}.example`;
    const jwt = (f: string) => `eyJ${f}aaaaaaaa.eyJ${f}bbbbbbbb.${f}cccccccc`;
    const bearer = (f: string) => `Bearer ${f}-bearer-secret`;
    const sentinels: string[] = [];
    const sensitive = (f: string) => {
      sentinels.push(email(f), jwt(f), `${f}-bearer-secret`);
      return `${f}: ${email(f)} ${jwt(f)} ${bearer(f)}`;
    };
    addBreadcrumb({ type: 'route', detail: sensitive('crumbRoute') });
    addBreadcrumb({ type: 'api', detail: sensitive('crumbApi'), status: 500 });
    addBreadcrumb({ type: 'click', detail: sensitive('crumbClick') });
    addBreadcrumb({ type: 'auth', detail: sensitive('crumbAuth') });
    addBreadcrumb({ type: 'note', detail: sensitive('crumbNote') });
    // The context too: a path segment, an event id and the UA string are text a
    // proxy, a deep link or an extension can put an address or a token into.
    resetReporter();
    initReporter({ app: 'valet', release: 'abc123', endpoint: ENDPOINT,
      context: () => ({ route: `/events/${sensitive('route')}/rsvp`, eventId: sensitive('eventId'),
        ua: sensitive('ua'), online: true }) });
    addBreadcrumb({ type: 'note', detail: sensitive('crumbNote2') });
    report('render', {
      message: sensitive('message'),
      name: sensitive('name'),
      label: sensitive('label'),
      // A URL carries no literal `Bearer …` (the space would be %20-encoded), so
      // its sentinels are the two shapes a path can hold: an address, a JWT.
      url: `https://valet.test.boracaya.com/guests/${email('url')}/${jwt('url')}/edit`,
      requestId: sensitive('requestId'),
      stack: [sensitive('stack0'), `at f (${sensitive('stack1')}:1:1)`, `at g (${sensitive('stack2')}:2:2)`].join('\n'),
      componentStack: sensitive('componentStack'),
    });
    flushReports();
    const body = sentBody();
    const r = JSON.parse(body).reports[0];
    // Every field is still on the wire (redacted, not dropped) ...
    expect(r.message).toContain('[email]');
    expect(r.name).toContain('[token]');
    expect(r.label).toContain('[email]');
    expect(r.routeTemplate).toContain('[email]');
    expect(r.requestId).toContain('[token]');
    expect(r.stack).toHaveLength(3);
    expect(r.componentStack).toContain('[token]');
    expect(r.route).toContain('[email]');
    expect(r.eventId).toContain('[token]');
    expect(r.ua).toContain('[email]');
    expect(r.breadcrumbs).toHaveLength(1);
    // ... and none of the sentinels (17 fields x email/JWT/bearer, + the URL's two) survives in the raw request body.
    sentinels.push(email('url'), jwt('url'));
    expect(sentinels).toHaveLength(53);
    for (const s of sentinels) expect(body).not.toContain(s);
  });

  describe('a transport failure waits out the leave grace (cdk#1494 inbox: navigation-cancelled fetches)', () => {
    const transport = (label: string) => report('api', { message: `${label}: network error (Load failed)`,
      name: 'ApiError', label, method: 'GET', url: '/discover' });

    it('is held, not queued, and the timer sends it once the grace has passed', () => {
      transport('discover');
      expect(reporterSnapshot()).toMatchObject({ queued: 0, held: 1, accepted: 1 });
      flushReports(); // inside the grace: still held, nothing on the wire
      expect(fetchMock()).not.toHaveBeenCalled();
      expect(reporterSnapshot().held).toBe(1);
      vi.advanceTimersByTime(1_500); // the literal grace (LEAVE_GRACE_MS), pinned
      expect(sentBatches().flat().map((r) => r.label)).toEqual(['discover']);
      expect(reporterSnapshot()).toMatchObject({ queued: 0, held: 0 });
    });

    it('leaving the page inside the grace drops it, un-sees it, and sends everything else', () => {
      report('api', { message: 'invites: HTTP 500', label: 'invites', method: 'GET', url: '/invites', status: 500 });
      transport('discover');
      vi.advanceTimersByTime(LEAVE_GRACE_MS - 1);
      leavePage();
      expect(sentBatches().flat().map((r) => r.label)).toEqual(['invites']);
      expect(reporterSnapshot()).toMatchObject({ queued: 0, held: 0, accepted: 1 });
      // the same fingerprint later in this session is a real failure again (sent by the regular flush timer)
      transport('discover');
      vi.advanceTimersByTime(5_000);
      expect(sentBatches().flat().map((r) => r.label)).toEqual(['invites', 'discover']);
    });

    it('a transport failure that outlived the grace before the page is left is sent by leavePage', () => {
      transport('discover');
      vi.advanceTimersByTime(LEAVE_GRACE_MS);
      leavePage();
      expect(sentBatches().flat().map((r) => r.label)).toEqual(['discover']);
    });

    it('a failure with a status is never held', () => {
      report('api', { message: 'rsvp: HTTP 503', label: 'rsvp', method: 'GET', url: '/rsvp', status: 503 });
      expect(reporterSnapshot()).toMatchObject({ queued: 1, held: 0 });
      leavePage();
      expect(sentBatches().flat().map((r) => r.label)).toEqual(['rsvp']);
    });
  });

  it('keeps two caught failures apart whose encoded messages differ before an address', () => {
    const deliver = 'Could%20not%20deliver%20the%20invite%20to%20fixture%40example.com';
    const load = 'Could%20not%20load%20the%20guest%20list%20for%20other.guest%40example.org';
    expect(scrub(deliver)).toBe('Could%20not%20deliver%20the%20invite%20to%20[email]');
    expect(scrub(load)).toBe('Could%20not%20load%20the%20guest%20list%20for%20[email]');
    expect(fingerprintOf('valet', 'caught', { label: 'send', message: scrub(deliver) }))
      .not.toBe(fingerprintOf('valet', 'caught', { label: 'send', message: scrub(load) }));
    report('caught', { message: deliver, label: 'send' });
    report('caught', { message: load, label: 'send' });
    expect(reporterSnapshot().queued).toBe(2);
  });

  it('dedupes a fingerprint within the session', () => {
    for (let i = 0; i < 3; i += 1) report('api', { message: `m${i}`, label: 'x', method: 'GET', url: '/a', status: 500 });
    expect(reporterSnapshot().queued).toBe(1);
  });

  // The three operational limits below are pinned as LITERALS, not via the exported constants:
  // the contract is 20 reports per page load, 10 per batch, 5 s to flush (cdk#1495).
  it('accepts exactly 20 reports per page load: the 21st distinct fingerprint is dropped', () => {
    for (let i = 1; i <= 21; i += 1) report('api', { message: 'm', label: `l${i}`, method: 'GET', url: '/a', status: 500 });
    flushReports();
    const labels = sentBatches().flat().map((r) => r.label);
    expect(labels).toHaveLength(20);
    expect(labels[0]).toBe('l1');
    expect(labels[19]).toBe('l20');
    expect(labels).not.toContain('l21');
  });

  it('flushes a batch at exactly 10 reports: 9 wait, the 10th sends', () => {
    for (let i = 1; i <= 9; i += 1) report('api', { message: 'b', label: `b${i}`, status: 500 });
    expect(fetchMock()).not.toHaveBeenCalled();
    report('api', { message: 'b', label: 'b10', status: 500 });
    expect(fetchMock()).toHaveBeenCalledTimes(1);
    expect(sentBatches()[0]).toHaveLength(10);
  });

  it('flushes a lone report after exactly 5000 ms: nothing at 4999 ms, sent at 5000 ms', () => {
    report('api', { message: 'a', label: 'a', status: 500 });
    vi.advanceTimersByTime(4999);
    expect(fetchMock()).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fetchMock()).toHaveBeenCalledTimes(1);
    expect(sentBatches()[0]).toHaveLength(1);
  });

  it('keeps the breadcrumb ring at its cap', () => {
    for (let i = 0; i < MAX_BREADCRUMBS + 7; i += 1) addBreadcrumb({ type: 'note', detail: `n${i}` });
    const crumbs = reporterSnapshot().breadcrumbs;
    expect(crumbs).toHaveLength(MAX_BREADCRUMBS);
    expect(crumbs[0].detail).toBe('n7');
  });

  it('shrinks an oversized report by dropping the oldest breadcrumbs', () => {
    for (let i = 0; i < MAX_BREADCRUMBS; i += 1) addBreadcrumb({ type: 'note', detail: `${i}-${'x'.repeat(115)}` });
    const stack = Array.from({ length: 10 }, (_, i) => `at f${i} (${'y'.repeat(450)}:1:1)`).join('\n');
    report('render', { message: 'big', stack, componentStack: 'c'.repeat(600) });
    flushReports();
    const r = sentBatches()[0][0];
    expect(JSON.stringify(r).length).toBeLessThanOrEqual(MAX_REPORT_BYTES);
    const crumbs = r.breadcrumbs as Array<{ detail: string }>;
    expect(crumbs.length).toBeLessThan(MAX_BREADCRUMBS);
    expect(crumbs.at(-1)!.detail.startsWith(`${MAX_BREADCRUMBS - 1}-`)).toBe(true);
    expect((r.stack as string[]).length).toBe(10);
  });

  it('does not send without an endpoint, and swallows transport failures', () => {
    initReporter({ app: 'shore', release: 'local' });
    report('api', { message: 'a', label: 'a', status: 500 });
    flushReports();
    expect(fetchMock()).not.toHaveBeenCalled();
    initReporter({ app: 'shore', release: 'local', endpoint: ENDPOINT });
    fetchMock().mockRejectedValueOnce(new TypeError('offline'));
    report('api', { message: 'b', label: 'b', status: 500 });
    expect(() => flushReports()).not.toThrow();
    fetchMock().mockImplementationOnce(() => { throw new TypeError('bad url'); });
    report('api', { message: 'c', label: 'c', status: 500 });
    expect(() => flushReports()).not.toThrow();
    vi.stubGlobal('fetch', undefined);
    report('api', { message: 'd', label: 'd', status: 500 });
    expect(() => flushReports()).not.toThrow();
  });

  it('survives a throwing context provider', () => {
    initReporter({ app: 'shore', release: 'local', endpoint: ENDPOINT, context: () => { throw new Error('ctx'); } });
    expect(() => report('api', { message: 'a', label: 'a', status: 500 })).not.toThrow();
  });

  it('reportCaught handles Error and non-Error throwables', () => {
    reportCaught('guests', new RangeError('bad row'));
    reportCaught('guests', 'string throw');
    flushReports();
    const [batch] = sentBatches();
    expect(batch[0]).toMatchObject({ kind: 'caught', name: 'RangeError', label: 'guests', message: 'bad row' });
    expect(batch[1]).toMatchObject({ kind: 'caught', label: 'guests', message: 'string throw' });
    expect(batch[1].name).toBeUndefined();
  });

  it('drops a cancelled outcome and keeps the real one (#167)', () => {
    // cdk#1510 / cdk#1539: the nightly triage auto-filed the same cancelled
    // read twice. A cancellation is not an outcome, so it never becomes a
    // report — through the swallow funnel...
    reportCaught('event config', new DOMException('The user aborted a request.', 'AbortError'));
    // ...nor through the window handlers, where a cancelled promise arrives
    // with no call site left to guard it.
    report('rejection', { message: 'The user aborted a request.', name: 'AbortError' });
    report('uncaught', { message: 'signal is aborted without reason', name: 'AbortError' });
    // ...nor when it carries the `cancelled` flag rather than the AbortError
    // name, which is the shape a CancelledError keeps if a consumer renames it.
    reportCaught('event config', Object.assign(new Error('cancelled'), { cancelled: true }));
    flushReports();
    expect(sentBatches()).toEqual([]);

    // A real network error still reports, so the drop is a classification and
    // not a hole.
    reportCaught('event config', new TypeError('Load failed'));
    flushReports();
    const [batch] = sentBatches();
    expect(batch).toHaveLength(1);
    expect(batch[0]).toMatchObject({ kind: 'caught', name: 'TypeError', message: 'Load failed' });
  });

  it('mints a fallback session id when crypto.randomUUID is unavailable', () => {
    vi.stubGlobal('crypto', {});
    resetReporter();
    expect(reporterSnapshot().sessionId).toMatch(/^s-/);
  });
});

// cdk#2661: the ingest (boracaya-cdk lambdas/pda-boracay-telemetry MAX_BODY_BYTES)
// refuses a body over 32 KiB whole with a 413, and the reporter never retries.
// Ten ordinary stack-bearing reports came to 34,093 bytes in one POST, so the
// whole burst was lost. A flush now splits by UTF-8 bytes as well as by count.
describe('batch byte bound (cdk#2661)', () => {
  const INGEST_MAX_BODY_BYTES = 32 * 1024; // boracaya-cdk lambda_function.py MAX_BODY_BYTES
  const utf8 = (s: string) => new TextEncoder().encode(s).length;
  const bodies = () => fetchMock().mock.calls.map((c) => (c[1] as RequestInit).body as string);
  const EVENT = '2f853dbf-1111-4222-8333-944455556666';

  beforeEach(() => {
    resetReporter();
    initReporter({
      app: 'valet', release: 'f804d211ff8394d6ec0b263afe312799bec0415c', endpoint: ENDPOINT,
      context: () => ({ route: `/events/${EVENT}/photos`, eventId: EVENT, auth: { hasToken: true, expiresInS: 3000 },
        online: true,
        ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' }),
    });
  });

  /** The audit's burst: a full crumb ring, then ten caught reports with ordinary 10-frame stacks. */
  const burst = (sites: number, frameText = (site: number, f: number) =>
    `    at view${site}_${f} (https://valet.test.boracaya.com/assets/SwitchboardShell-B3k9Qx2a.js:${1000 + f}:${20000 + f * 7})`) => {
    for (let i = 0; i < 20; i += 1) {
      if (i % 2) addBreadcrumb({ type: 'route', detail: `/events/${EVENT}/${['photos', 'rsvp', 'guests', 'website', 'pulse'][i % 5]}` });
      else addBreadcrumb({ type: 'api', detail: `GET /events/{id}/${['moments', 'rsvp', 'roster', 'about', 'pulse-config'][i % 5]}`, status: 200 });
    }
    for (let site = 0; site < sites; site += 1) {
      const message = `Cannot read properties of undefined (reading 'map') while building the ${site} view model`;
      const stack = [`TypeError: ${message}`, ...Array.from({ length: 9 }, (_, f) => frameText(site, f))].join('\n');
      report('caught', { message, name: 'TypeError', label: `Could not load screen ${site}. Please try again.`, stack });
    }
  };

  it('MAX_BATCH_BYTES sits below the ingest cap (30 KiB < 32 KiB)', () => {
    expect(MAX_BATCH_BYTES).toBe(30 * 1024);
    expect(MAX_BATCH_BYTES).toBeLessThan(INGEST_MAX_BODY_BYTES);
    // One report at the per-report cap always fits a body on its own.
    expect(MAX_REPORT_BYTES + '{"reports":[]}'.length).toBeLessThanOrEqual(MAX_BATCH_BYTES);
  });

  it('the audit burst of ten caught reports goes out as two or more bodies, each within the cap, none lost', () => {
    burst(10);
    flushReports();
    const sent = bodies();
    expect(sent.length).toBeGreaterThanOrEqual(2);
    for (const body of sent) expect(utf8(body)).toBeLessThanOrEqual(MAX_BATCH_BYTES);
    const labels = sentBatches().flat().map((r) => r.label);
    expect(labels).toEqual(Array.from({ length: 10 }, (_, s) => `Could not load screen ${s}. Please try again.`));
  });

  it('measures UTF-8 bytes, not UTF-16 length: a non-Latin burst is split by its encoded size', () => {
    // Each frame character is three bytes in UTF-8 but one UTF-16 unit.
    burst(MAX_BATCH, (site, f) => `    at ビュー${site}_${f} (${'表示'.repeat(60)}.js:1:1)`);
    flushReports();
    const sent = bodies();
    for (const body of sent) expect(utf8(body)).toBeLessThanOrEqual(MAX_BATCH_BYTES);
    expect(sentBatches().flat()).toHaveLength(MAX_BATCH);
    // The bound bit: the whole burst would not have fit one body by its UTF-8 size.
    const whole = JSON.stringify({ reports: sentBatches().flat() });
    expect(utf8(whole)).toBeGreaterThan(MAX_BATCH_BYTES);
  });

  it('every report of a full session, each at its byte cap, is delivered within the cap', () => {
    for (let i = 0; i < MAX_BREADCRUMBS; i += 1) addBreadcrumb({ type: 'note', detail: `${i}-${'é'.repeat(115)}` });
    for (let i = 0; i < MAX_REPORTS_PER_SESSION; i += 1) {
      const stack = Array.from({ length: 10 }, (_, f) => `at f${i}_${f} (${'ü'.repeat(450)}:1:1)`).join('\n');
      report('render', { message: `big ${i}`, label: `l${i}`, stack, componentStack: 'ç'.repeat(600) });
    }
    flushReports();
    const delivered = sentBatches().flat();
    expect(delivered).toHaveLength(MAX_REPORTS_PER_SESSION);
    for (const r of delivered) expect(utf8(JSON.stringify(r))).toBeLessThanOrEqual(MAX_REPORT_BYTES);
    for (const body of bodies()) expect(utf8(body)).toBeLessThanOrEqual(MAX_BATCH_BYTES);
    for (const batch of sentBatches()) expect(batch.length).toBeLessThanOrEqual(MAX_BATCH);
  });

  it('the per-report cap is UTF-8 bytes: non-ASCII crumbs are trimmed to fit it', () => {
    for (let i = 0; i < MAX_BREADCRUMBS; i += 1) addBreadcrumb({ type: 'note', detail: `${i}-${'界'.repeat(115)}` });
    report('caught', { message: 'one', label: 'x' });
    flushReports();
    const [r] = sentBatches()[0];
    expect(utf8(JSON.stringify(r))).toBeLessThanOrEqual(MAX_REPORT_BYTES);
    // UTF-16 length alone would have kept every crumb (20 x ~125 units is under 8 KiB).
    expect((r.breadcrumbs as unknown[]).length).toBeLessThan(MAX_BREADCRUMBS);
  });

  it('a report whose frames alone pass the cap loses trailing frames, keeping the first', () => {
    const stack = Array.from({ length: 10 }, (_, f) => `at f${f} (${'界'.repeat(480)}:1:1)`).join('\n');
    report('render', { message: 'huge', stack, componentStack: '界'.repeat(600) });
    flushReports();
    const [r] = sentBatches()[0];
    expect(utf8(JSON.stringify(r))).toBeLessThanOrEqual(MAX_REPORT_BYTES);
    expect((r.stack as string[])[0].startsWith('at f0 ')).toBe(true);
  });

  it('when one frame is all that is left, the component stack goes before the cap is passed', () => {
    const wide = '界'.repeat(500);
    // About 8.8 KB with the component stack, about 7.3 KB without it.
    report('render', { message: wide, name: wide, requestId: wide, label: '界'.repeat(250),
      stack: `at f0 (${'界'.repeat(490)}:1:1)
at f1 (x.js:1:1)`, componentStack: wide });
    flushReports();
    const [r] = sentBatches()[0];
    expect(utf8(JSON.stringify(r))).toBeLessThanOrEqual(MAX_REPORT_BYTES);
    expect(r.componentStack).toBeUndefined();
    expect((r.stack as string[])).toHaveLength(1);
    expect(r.message).toBe(wide);
  });

  it('more than MAX_BATCH small reports in one flush go out MAX_BATCH to a body, in order', () => {
    // Three transport failures wait out their grace while nine reports queue (no
    // count-triggered flush below ten); the flush then sends all twelve.
    for (let i = 1; i <= 3; i += 1) report('api', { message: 'net', label: `t${i}`, method: 'GET', url: `https://x.test/t${i}` });
    vi.setSystemTime(Date.now() + LEAVE_GRACE_MS + 1);
    for (let i = 1; i <= 9; i += 1) report('api', { message: 'b', label: `b${i}`, status: 500 });
    expect(fetchMock()).not.toHaveBeenCalled();
    flushReports();
    const sent = sentBatches().map((b) => b.map((r) => r.label));
    expect(sent.map((b) => b.length)).toEqual([MAX_BATCH, 2]);
    expect(sent.flat()).toEqual([...Array.from({ length: 9 }, (_, i) => `b${i + 1}`), 't1', 't2', 't3']);
  });

  it('small batches are not split: count and order hold as before', () => {
    for (let i = 1; i <= 3; i += 1) report('api', { message: 'b', label: `b${i}`, status: 500 });
    flushReports();
    expect(sentBatches().map((b) => b.map((r) => r.label))).toEqual([['b1', 'b2', 'b3']]);
  });
});
