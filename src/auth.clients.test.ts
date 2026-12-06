/**
 * Google client per app (cdk#2779): `initAuth(app)` initializes GIS with the client of the app
 * that asks. The guest site and the organizer console ('checkin', 'admin') share their
 * environment's client; the operator console ('operator') has a slot of its own per environment,
 * which falls back to the shared client until its id is filled in.
 *
 * Hermetic, like auth.test.ts: window/document are stubbed and each case re-imports the module.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';

interface StubScript { onload?: () => void; onerror?: () => void }
type Cfg = { client_id: string };

const PROD_SHARED = '129809912902-gudslqiduqd2opdk7n1rat829msgtias.apps.googleusercontent.com';
const TEST_SHARED = '129809912902-chmba2sh0uhjh8pasm2t2bc8houb2u32.apps.googleusercontent.com';
const OPERATOR_EXAMPLE = '100000000000-operatorconsoleexample.apps.googleusercontent.com';

const load = async (hostname: string) => {
  vi.resetModules();
  const scripts: StubScript[] = [];
  const seen: Cfg[] = [];
  const win: Record<string, unknown> = { location: { hostname }, dispatchEvent: () => true };
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', {
    createElement: () => { const s: StubScript = {}; scripts.push(s); return s; },
    head: { appendChild: () => undefined },
  });
  const mod = await import('./auth');
  const gsiLoaded = () => {
    win.google = { accounts: { id: { initialize: (cfg: Cfg) => { seen.push(cfg); } } } };
  };
  return { mod, scripts, seen, gsiLoaded };
};

afterEach(() => vi.unstubAllGlobals());

describe('Google client per app (cdk#2779)', () => {
  it('no one client id serves every app: the operator console has a slot of its own', async () => {
    const { mod } = await load('helm.test.boracaya.com');
    const apps = Object.keys(mod.GOOGLE_CLIENT_ID_BY_APP).sort();
    expect(apps).toEqual(['admin', 'checkin', 'operator']);
    expect(mod.GOOGLE_CLIENT_ID_BY_APP.operator).not.toBe(mod.GOOGLE_CLIENT_ID_BY_APP.admin);
    expect(mod.GOOGLE_CLIENT_ID_BY_APP.checkin).toEqual({ PROD: PROD_SHARED, TEST: TEST_SHARED });
    expect(mod.GOOGLE_CLIENT_ID_BY_APP.admin).toEqual({ PROD: PROD_SHARED, TEST: TEST_SHARED });
  });

  // The operator client is created outside this repository. Until an environment's id is filled
  // in, the operator console keeps that environment's shared client; this pins which are waiting.
  it('the environments whose operator client is still the shared one are exactly these', async () => {
    const { mod } = await load('helm.test.boracaya.com');
    const op = mod.GOOGLE_CLIENT_ID_BY_APP.operator;
    expect(op).toEqual({ PROD: PROD_SHARED, TEST: TEST_SHARED });
  });

  it.each([
    ['helm.boracaya.com', 'PROD'],
    ['helm.test.boracaya.com', 'TEST'],
  ] as const)('initAuth(\'operator\') on %s initializes GIS with the operator slot', async (hostname, env) => {
    const { mod, scripts, seen, gsiLoaded } = await load(hostname);
    mod.GOOGLE_CLIENT_ID_BY_APP.operator[env] = OPERATOR_EXAMPLE;
    const p = mod.initAuth('operator');
    gsiLoaded();
    scripts[0].onload!();
    await p;
    expect(seen.map((c) => c.client_id)).toEqual([OPERATOR_EXAMPLE]);
  });

  it.each([
    ['valet.test.boracaya.com', 'admin', TEST_SHARED],
    ['test.boracaya.com', 'checkin', TEST_SHARED],
    ['test.boracaya.com', undefined, TEST_SHARED],
    ['valet.boracaya.com', 'admin', PROD_SHARED],
  ] as const)('on %s, initAuth(%j) keeps the shared client while the operator slot is set', async (hostname, app, expected) => {
    const { mod, scripts, seen, gsiLoaded } = await load(hostname);
    mod.GOOGLE_CLIENT_ID_BY_APP.operator.PROD = OPERATOR_EXAMPLE;
    mod.GOOGLE_CLIENT_ID_BY_APP.operator.TEST = OPERATOR_EXAMPLE;
    const p = mod.initAuth(app);
    gsiLoaded();
    scripts[0].onload!();
    await p;
    expect(seen.map((c) => c.client_id)).toEqual([expected]);
  });

  it('a call without an app reuses the client already initialized (the sign-in button after the app)', async () => {
    const { mod, scripts, seen, gsiLoaded } = await load('helm.test.boracaya.com');
    mod.GOOGLE_CLIENT_ID_BY_APP.operator.TEST = OPERATOR_EXAMPLE;
    const p = mod.initAuth('operator');
    gsiLoaded();
    scripts[0].onload!();
    await p;
    expect(mod.initAuth()).toBe(p);
    expect(scripts).toHaveLength(1);
    expect(seen.map((c) => c.client_id)).toEqual([OPERATOR_EXAMPLE]);
  });

  it('after a failed load, a call without an app retries with the client last asked for', async () => {
    const { mod, scripts, seen, gsiLoaded } = await load('helm.test.boracaya.com');
    mod.GOOGLE_CLIENT_ID_BY_APP.operator.TEST = OPERATOR_EXAMPLE;
    const failed = mod.initAuth('operator');
    scripts[0].onerror!();
    await expect(failed).rejects.toThrow('Failed to load Google Identity Services');
    const retry = mod.initAuth(); // e.g. the sign-in button's own retry, which names no app
    expect(retry).not.toBe(failed);
    gsiLoaded();
    scripts[1].onload!();
    await retry;
    expect(seen.map((c) => c.client_id)).toEqual([OPERATOR_EXAMPLE]);
  });

  it('a later call naming another client re-initializes GIS with it, without a second script', async () => {
    const { mod, scripts, seen, gsiLoaded } = await load('helm.test.boracaya.com');
    mod.GOOGLE_CLIENT_ID_BY_APP.operator.TEST = OPERATOR_EXAMPLE;
    const first = mod.initAuth(); // e.g. a sign-in button mounted before the app's own call
    const second = mod.initAuth('operator'); // while the script is still loading
    expect(second).not.toBe(first);
    gsiLoaded();
    scripts[0].onload!();
    await Promise.all([first, second]);
    expect(scripts).toHaveLength(1);
    expect(seen.map((c) => c.client_id)).toEqual([TEST_SHARED, OPERATOR_EXAMPLE]);
    expect(mod.initAuth('operator')).toBe(second);
  });

  it('a call naming another client that queued behind a load which then failed makes its own attempt', async () => {
    const { mod, scripts, seen, gsiLoaded } = await load('helm.test.boracaya.com');
    mod.GOOGLE_CLIENT_ID_BY_APP.operator.TEST = OPERATOR_EXAMPLE;
    const first = mod.initAuth(); // e.g. a sign-in button mounted before the app's own call
    const second = mod.initAuth('operator'); // queued while the script is still loading
    scripts[0].onerror!();
    await expect(first).rejects.toThrow('Failed to load Google Identity Services');
    await vi.waitFor(() => expect(scripts).toHaveLength(2)); // a fresh script of its own
    gsiLoaded();
    scripts[1].onload!();
    await second;
    expect(seen.map((c) => c.client_id)).toEqual([OPERATOR_EXAMPLE]);
  });

  it('while the operator slot holds the shared client, the operator call reuses the memo', async () => {
    const { mod, scripts, seen, gsiLoaded } = await load('helm.test.boracaya.com');
    const p = mod.initAuth('admin');
    gsiLoaded();
    scripts[0].onload!();
    await p;
    expect(mod.initAuth('operator')).toBe(p);
    expect(seen.map((c) => c.client_id)).toEqual([TEST_SHARED]);
  });
});
