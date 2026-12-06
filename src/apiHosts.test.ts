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

// The organizer token follows the builders: every organizer builder's url takes it, so a
// route moved onto public-api fails here instead of going out tokenless; nothing on
// public-api takes it.
describe.each([
  ['prod', 'valet.boracaya.com'],
  ['testing', 'valet.test.boracaya.com'],
])('the organizer token and the %s endpoint builders', (_env, pageHost) => {
  afterEach(() => vi.unstubAllGlobals());

  const onPublicApi = (url: string) => new URL(url).hostname.split('.')[0] === 'public-api';

  it('every organizer builder url takes it', async () => {
    const urls = await builtUrls(pageHost, ['AdminEventApi', 'AccountApi', 'FacesApi', 'OrganizerInviteApi']);
    expect(urls.length).toBeGreaterThan(50);
    expect(urls.filter((url) => !isOrganizerApiUrl(url))).toEqual([]);
  });

  it('no PublicApi url takes it', async () => {
    const urls = await builtUrls(pageHost, ['PublicApi']);
    expect(urls.length).toBeGreaterThan(3);
    expect(urls.filter((url) => isOrganizerApiUrl(url))).toEqual([]);
  });

  it('across every builder, a url takes it exactly when it is not on public-api', async () => {
    const urls = await builtUrls(pageHost);
    expect(urls.some(onPublicApi)).toBe(true);
    expect(urls.filter((url) => isOrganizerApiUrl(url) === onPublicApi(url))).toEqual([]);
  });
});
