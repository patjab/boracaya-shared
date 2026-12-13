import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  exchangeInvitationToken, exchangeLegacyInvite, loginNoEvent, refreshGuestSession,
} from './guestAuth';
import { claimIdentity, unlinkIdentity } from './identityLink';

/**
 * Every guest-session call reads the body of each response it answers from,
 * the ones it answers from the status alone included. Chromium keeps a fetch
 * whose response carries `Cache-Control: no-store` (as every platform API
 * answer does) open until its body is read, so a page-load idle wait never
 * ends. Each case also pins the result, which does not depend on the body.
 */

const store = new Map<string, string>();

beforeEach(() => {
  store.clear();
  vi.unstubAllGlobals();
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    get length() { return store.size; },
    key: (i: number) => [...store.keys()][i] ?? null,
  });
});

const b64url = (s: string) =>
  btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const jwt = (claims: Record<string, unknown>) =>
  `${b64url('{"alg":"HS256"}')}.${b64url(JSON.stringify(claims))}.${b64url('sig')}`;

/** A cached session for `u1` on `evt-9`, as a mint leaves it. */
const session = () => {
  const token = jwt({ sub: 'u1', evt: 'evt-9' });
  store.set('pdab_guest_token:evt-9', JSON.stringify({
    token, exp: 9999999999, userId: 'u1', eventId: 'evt-9', linkedEmail: 'guest@example.com',
  }));
};

/** A no-store answer with a small JSON body; `bodyUsed` says whether the client read it. */
function answer(status: number, body = '{"message":"nope"}') {
  const res = new Response(body, {
    status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
  vi.stubGlobal('fetch', vi.fn(async () => res));
  return res;
}

describe('exchangeInvitationToken reads every answer it drops', () => {
  it.each([[400], [404], [429], [500], [502]])('%i', async (status) => {
    const res = answer(status);
    await expect(exchangeInvitationToken('evt-9', 'inv-token')).resolves.toEqual({ kind: 'error' });
    expect(res.bodyUsed).toBe(true);
  });
});

describe('exchangeLegacyInvite reads every answer it drops', () => {
  it.each([[400], [404], [429], [500], [502]])('%i', async (status) => {
    const res = answer(status);
    await expect(exchangeLegacyInvite('evt-9', 'u1')).resolves.toEqual({ kind: 'error' });
    expect(res.bodyUsed).toBe(true);
  });
});

describe('loginNoEvent reads every answer it drops', () => {
  it.each([
    [404, { kind: 'none' }],
    [401, { kind: 'invalid' }],
    [400, { kind: 'error' }],
    [500, { kind: 'error' }],
    [202, { kind: 'error' }],
  ])('%i', async (status, result) => {
    const res = answer(status);
    await expect(loginNoEvent('cred')).resolves.toEqual(result);
    expect(res.bodyUsed).toBe(true);
  });
});

describe('refreshGuestSession reads every answer it drops', () => {
  it.each([
    [401, { kind: 'unauthenticated' }],
    [404, { kind: 'error' }],
    [500, { kind: 'error' }],
    [202, { kind: 'error' }],
  ])('%i', async (status, result) => {
    session();
    const res = answer(status);
    await expect(refreshGuestSession('evt-9')).resolves.toEqual(result);
    expect(res.bodyUsed).toBe(true);
  });
});

describe('claimIdentity reads every answer it drops', () => {
  it.each([
    [404, { kind: 'none' }],
    [401, { kind: 'invalid' }],
    [500, { kind: 'error' }],
    [202, { kind: 'error' }],
  ])('%i', async (status, result) => {
    const res = answer(status);
    await expect(claimIdentity({ eventId: 'evt-9', credential: 'cred' })).resolves.toEqual(result);
    expect(res.bodyUsed).toBe(true);
  });
});

describe("claimIdentity's 2xx other than 200 is a plain error, whatever its body says", () => {
  it.each([[201], [202]])('%i', async (status) => {
    const res = answer(status, '{"code":"SOME_CODE","message":"nope"}');
    await expect(claimIdentity({ eventId: 'evt-9', credential: 'cred' })).resolves.toStrictEqual({ kind: 'error' });
    expect(res.bodyUsed).toBe(true);
  });
});

describe('unlinkIdentity reads every answer it drops', () => {
  it.each([
    [401, { kind: 'unauthenticated' }],
    [404, { kind: 'error' }],
    [500, { kind: 'error' }],
    [202, { kind: 'error' }],
  ])('%i', async (status, result) => {
    session();
    const res = answer(status);
    await expect(unlinkIdentity('evt-9')).resolves.toEqual(result);
    expect(res.bodyUsed).toBe(true);
  });
});

describe('an answer the client cannot read leaves the result unchanged', () => {
  it('a body read that fails', async () => {
    const res = answer(404);
    vi.spyOn(res, 'text').mockRejectedValue(new TypeError('connection reset'));
    await expect(loginNoEvent('cred')).resolves.toEqual({ kind: 'none' });
    expect(res.text).toHaveBeenCalledTimes(1);
  });

  it('a fetch adapter whose response has no text()', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ status: 401, ok: false }) as Response));
    await expect(loginNoEvent('cred')).resolves.toEqual({ kind: 'invalid' });
    session();
    await expect(unlinkIdentity('evt-9')).resolves.toEqual({ kind: 'unauthenticated' });
    await expect(refreshGuestSession('evt-9')).resolves.toEqual({ kind: 'unauthenticated' });
    await expect(claimIdentity({ eventId: 'evt-9', credential: 'cred' })).resolves.toEqual({ kind: 'invalid' });
  });
});
