/**
 * The organizer's Google ID token rides only to first-party API hosts
 * (shared#199). Pins the allowlist itself and the two data-layer call paths
 * that used to attach it to any url.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { isOrganizerApiUrl, isPlatformApiUrl } from './apiHosts';

describe('isPlatformApiUrl', () => {
  it.each([
    'https://valet-api.boracaya.com/events',
    'https://valet-api.test.boracaya.com/events',
    'https://public-api.boracaya.com/events/e1/config',
    'https://public-api.test.boracaya.com/events/e1/config',
    'https://reservations-api.boracaya.com/x',
    'https://share-api.boracaya.com/x',
    'https://moments-api.test.boracaya.com/x',
    'https://faces-api.boracaya.com/x',
    'https://VALET-API.boracaya.com/events',
  ])('allows %s', (url) => {
    expect(isPlatformApiUrl(url)).toBe(true);
  });

  it.each([
    ['third-party host', 'https://example.com/x'],
    ['look-alike suffix', 'https://valet-api.boracaya.com.evil.com/x'],
    ['look-alike prefix', 'https://evil-valet-api.boracaya.com/x'],
    ['bare apex', 'https://boracaya.com/x'],
    ['frontend', 'https://valet.boracaya.com/x'],
    ['retired faces box', 'https://faces.pdaboracay.com/x'],
    ['retired faces control plane', 'https://faces-control.pdaboracay.com/runs'],
    ['retired faces control plane (testing)', 'https://faces-control.test.pdaboracay.com/runs'],
    ['unknown env marker', 'https://valet-api.staging.boracaya.com/x'],
    ['service on the wrong apex', 'https://valet-api.pdaboracay.com/x'],
    ['nested subdomain', 'https://a.valet-api.boracaya.com/x'],
    ['plain http', 'http://valet-api.boracaya.com/x'],
    ['relative url', '/events'],
    ['garbage', 'not a url'],
  ])('refuses a %s', (_label, url) => {
    expect(isPlatformApiUrl(url)).toBe(false);
  });
});

describe('isOrganizerApiUrl', () => {
  it.each([
    'https://valet-api.boracaya.com/events',
    'https://valet-api.test.boracaya.com/events',
    'https://reservations-api.boracaya.com/x',
    'https://share-api.boracaya.com/x',
    'https://moments-api.test.boracaya.com/x',
    'https://faces-api.boracaya.com/x',
  ])('takes the organizer token: %s', (url) => {
    expect(isOrganizerApiUrl(url)).toBe(true);
  });

  it.each([
    'https://public-api.boracaya.com/events/e1/about',
    'https://public-api.test.boracaya.com/events/e1/config',
    'https://PUBLIC-API.boracaya.com/events/e1/pulse',
    'https://public-api.boracaya.com/discover',
    'https://public-api.boracaya.com/telemetry/errors',
    // Everything isPlatformApiUrl refuses stays refused.
    'https://example.com/x',
    'https://valet-api.boracaya.com.evil.com/x',
    'http://valet-api.boracaya.com/x',
    '/events',
  ])('never takes it: %s', (url) => {
    expect(isOrganizerApiUrl(url)).toBe(false);
  });
});

describe('getJson / sendJson attach the token only to API hosts', () => {
  const TOKEN = 'h.e30.s';
  let fetchMock: ReturnType<typeof vi.fn>;

  const sentAuth = (): string | undefined =>
    (fetchMock.mock.calls[0][1] as RequestInit & { headers: Record<string, string> }).headers.Authorization;

  const load = async () => {
    vi.resetModules();
    vi.doMock('./authToken', () => ({ authHeaders: () => ({ Authorization: `Bearer ${TOKEN}` }) }));
    return import('./data');
  };

  beforeEach(() => {
    fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.doUnmock('./authToken');
    vi.unstubAllGlobals();
  });

  it('getJson sends the token to an API host', async () => {
    const { getJson } = await load();
    await getJson('https://valet-api.boracaya.com/events');
    expect(sentAuth()).toBe(`Bearer ${TOKEN}`);
  });

  it('getJson does not send the token to any other host', async () => {
    const { getJson } = await load();
    await getJson('https://example.com/steal');
    expect(sentAuth()).toBeUndefined();
  });

  it('sendJson sends the token to an API host', async () => {
    const { sendJson } = await load();
    await sendJson('https://valet-api.test.boracaya.com/events', { method: 'POST', body: {} });
    expect(sentAuth()).toBe(`Bearer ${TOKEN}`);
  });

  it('sendJson does not send the token to a look-alike host', async () => {
    const { sendJson } = await load();
    await sendJson('https://valet-api.boracaya.com.evil.com/x', { method: 'POST', body: {} });
    expect(sentAuth()).toBeUndefined();
  });

  it('a caller-supplied Authorization header still wins', async () => {
    const { getJson } = await load();
    await getJson('https://valet-api.boracaya.com/events', { headers: { Authorization: 'Bearer explicit' } });
    expect(sentAuth()).toBe('Bearer explicit');
  });

  // public-api's routes are anonymous or take a guest session the caller passes itself, so the
  // organizer's token never rides to it, in either environment.
  it.each([
    'https://public-api.boracaya.com/events/e1/about',
    'https://public-api.boracaya.com/events/e1/config',
    'https://public-api.test.boracaya.com/events/e1/pulse',
    'https://public-api.test.boracaya.com/discover',
  ])('getJson does not send the token to public-api: %s', async (url) => {
    const { getJson } = await load();
    await getJson(url);
    expect(sentAuth()).toBeUndefined();
  });

  it('sendJson does not send the token to public-api', async () => {
    const { sendJson } = await load();
    await sendJson('https://public-api.boracaya.com/events/e1/survey', { method: 'PUT', body: {} });
    expect(sentAuth()).toBeUndefined();
  });

  it('a guest session the caller passes to public-api still goes', async () => {
    const { getJson } = await load();
    await getJson('https://public-api.boracaya.com/events/e1/pulse/mine', { headers: { Authorization: 'Bearer guest' } });
    expect(sentAuth()).toBe('Bearer guest');
  });
});

const BUILDERS = ['ApiConstants', 'AdminEventApi', 'AccountApi', 'FacesApi',
  'OrganizerInviteApi', 'PublicApi', 'GuestEventApi'] as const;
type Builder = typeof BUILDERS[number];

/** Every url the named endpoint builders produce, for the env the page hostname picks. */
const builtUrls = async (pageHost: string, names: readonly Builder[] = BUILDERS): Promise<string[]> => {
  vi.resetModules();
  vi.stubGlobal('window', { location: { hostname: pageHost } });
  const api = await import('./api');
  const urls: string[] = [];
  const walk = (value: unknown): void => {
    if (typeof value === 'string') urls.push(value);
    else if (typeof value === 'function') walk(value('e1', 'x', 'y'));
    else if (value && typeof value === 'object') {
      for (const key of Object.keys(value)) walk((value as Record<string, unknown>)[key]);
    }
  };
  for (const name of names) walk(api[name]);
  return urls;
};

// The allowlist must stay in lockstep with the hosts the builders actually use:
// a host missing here ships tokenless requests that 401.
describe.each([
  ['prod', 'valet.boracaya.com'],
  ['testing', 'valet.test.boracaya.com'],
])('every %s endpoint host is on the allowlist', (env, pageHost) => {
  afterEach(() => vi.unstubAllGlobals());

  it('allows every built API url', async () => {
    const urls = await builtUrls(pageHost);
    expect(urls.length).toBeGreaterThan(40);
    // The page host really picked the environment under test.
    expect(urls.every((url) => new URL(url).hostname.includes('.test.'))).toBe(env === 'testing');
    expect(urls.filter((url) => !isPlatformApiUrl(url))).toEqual([]);
    // shared#203: no builder names a pdaboracay.com host any more.
    expect(urls.filter((url) => new URL(url).hostname.endsWith('pdaboracay.com'))).toEqual([]);
  });
});

// The organizer token follows the builders, pinned as literal outcomes rather than
// restated from the predicate: a builder whose every url takes the token (or none does) is
// one entry; a builder that mixes hosts lists each member. A route moved between hosts, a
// new member, or a change to which services take the token fails here.
const ORGANIZER_TOKEN_BY_BUILDER: Readonly<Partial<Record<Builder, boolean>>> = {
  AdminEventApi: true,
  AccountApi: true,
  FacesApi: true,
  OrganizerInviteApi: true,
  PublicApi: false,
};
const ORGANIZER_TOKEN_BY_MEMBER: Readonly<Record<string, boolean>> = {
  'ApiConstants.ADMIN_EVENTS': true,
  'ApiConstants.EVENTS': false,
  'ApiConstants.DISCOVER': false,
  'ApiConstants.GUEST_LOGIN': false,
  'GuestEventApi.openRsvp': false,
  'GuestEventApi.exchange': false,
  'GuestEventApi.guestToken': false,
  'GuestEventApi.claim': false,
  'GuestEventApi.unlink': false,
  'GuestEventApi.refresh': false,
  'GuestEventApi.invite': false,
  'GuestEventApi.momentsPublic': false,
  'GuestEventApi.wishes': false,
  'GuestEventApi.pulse': false,
  'GuestEventApi.pulseMine': false,
  'GuestEventApi.pulsePosts': false,
  'GuestEventApi.pulseVotes': false,
  'GuestEventApi.pulseReactions': false,
  'GuestEventApi.survey': false,
  'GuestEventApi.rsvp': true,
  'GuestEventApi.stage': true,
  'GuestEventApi.initiateUpload': true,
  'GuestEventApi.completeUpload': true,
};

/** Every url each builder produces, keyed `Builder.member[.member...]`. */
const builtMembers = async (pageHost: string): Promise<Array<[string, string]>> => {
  vi.resetModules();
  vi.stubGlobal('window', { location: { hostname: pageHost } });
  const api = await import('./api');
  const out: Array<[string, string]> = [];
  const walk = (value: unknown, path: string): void => {
    if (typeof value === 'string') out.push([path, value]);
    else if (typeof value === 'function') walk(value('e1', 'x', 'y'), path);
    else if (value && typeof value === 'object') {
      for (const key of Object.keys(value)) walk((value as Record<string, unknown>)[key], `${path}.${key}`);
    }
  };
  for (const name of BUILDERS) walk(api[name], name);
  return out;
};

describe.each([
  ['prod', 'valet.boracaya.com'],
  ['testing', 'valet.test.boracaya.com'],
])('the organizer token and the %s endpoint builders', (_env, pageHost) => {
  afterEach(() => vi.unstubAllGlobals());

  it('every builder and mixed-host member has a pinned outcome, and nothing pinned is gone', async () => {
    const members = await builtMembers(pageHost);
    expect(members.length).toBeGreaterThan(80);
    for (const name of BUILDERS) {
      const mixed = Object.keys(ORGANIZER_TOKEN_BY_MEMBER).some((key) => key.startsWith(`${name}.`));
      expect(mixed !== (name in ORGANIZER_TOKEN_BY_BUILDER), name).toBe(true);
    }
    const built = new Set(members.map(([path]) => path));
    expect(Object.keys(ORGANIZER_TOKEN_BY_MEMBER).filter((key) => !built.has(key))).toEqual([]);
  });

  it('each url takes the organizer token exactly as pinned', async () => {
    const wrong = (await builtMembers(pageHost))
      .map(([path, url]) => {
        const builder = path.split('.')[0] as Builder;
        const expected = ORGANIZER_TOKEN_BY_BUILDER[builder] ?? ORGANIZER_TOKEN_BY_MEMBER[path];
        return { path, url, expected, actual: isOrganizerApiUrl(url) };
      })
      .filter(({ expected, actual }) => expected !== actual);
    expect(wrong).toEqual([]);
  });
});
