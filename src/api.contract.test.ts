import { describe, it, expect, vi } from 'vitest';
import { ApiConstants } from './api';
import { SiteUrls } from './siteUrls';

/**
 * Contract tests — no network. They lock the *shape* of the endpoint config so a
 * refactor (notably the planned move from raw `*.execute-api…` URLs to stable
 * custom domains like api.pdaboracay.com) can't silently drop, rename, or
 * malform an endpoint.
 *
 * Why these survive the custom-domain switch: they assert the **resource path**
 * (e.g. `/login`), never the host or the `/production` stage prefix. Moving a
 * host or dropping the stage segment leaves the resource path unchanged, so
 * these stay green — but a typo'd or missing path goes red.
 */

// Resource path = pathname minus the API Gateway stage prefix and any query.
// `execute-api` URLs carry `/production/<path>`; custom domains (e.g. the
// already-migrated survey.pdaboracay.com) carry just `/<path>`. Both normalize
// to the same value.
function resourcePath(url: string): string {
    const { pathname } = new URL(url);
    return pathname.replace(/^\/production(?=\/|$)/, '') || '/';
}

// The agreed endpoint inventory (resource paths). Update this deliberately when
// adding/removing an endpoint — that's the point: it forces a conscious change.
const EXPECTED_PATHS: Record<keyof typeof ApiConstants, string> = {
    ADMIN_EVENTS: '/events',
    EVENTS: '/events',
    DISCOVER: '/discover',
    GUEST_LOGIN: '/auth/login',
};

const entries = Object.entries(ApiConstants) as [keyof typeof ApiConstants, string][];

describe('ApiConstants — endpoint contract', () => {
    it('has no endpoint without an expected resource path (and vice-versa)', () => {
        expect(Object.keys(ApiConstants).sort()).toEqual(Object.keys(EXPECTED_PATHS).sort());
    });

    it.each(entries)('%s is a valid https:// URL', (_key, url) => {
        const u = new URL(url); // throws if malformed
        expect(u.protocol).toBe('https:');
        expect(u.host).not.toBe('');
    });

    it.each(entries)('%s resolves to its agreed resource path (host-agnostic)', (key, url) => {
        expect(resourcePath(url)).toBe(EXPECTED_PATHS[key]);
    });
});

describe('SiteUrls — site/page links', () => {
    it.each(Object.entries(SiteUrls) as [string, string][])('%s is a valid https:// URL', (_key, url) => {
        const u = new URL(url);
        expect(u.protocol).toBe('https:');
        expect(u.host).not.toBe('');
    });
});

// ── SiteUrls.VALET — env-aware console link (pda-boracay#119) ─────────────────
// The env flag is computed at module load, so each case re-imports siteUrls with
// a stubbed window. Locks the rule a hand-rolled app copy broke: a page on
// EITHER test host links test Valet; everything else (incl. no-window) links prod.
describe('SiteUrls.VALET environment selection', () => {
    it('resolves prod Valet where window is absent (Node/SSR)', () => {
        expect(SiteUrls.VALET).toBe('https://valet.boracaya.com');
    });

    const valetFor = async (hostname: string): Promise<string> => {
        vi.resetModules();
        vi.stubGlobal('window', { location: { hostname } });
        try {
            return (await import('./siteUrls')).SiteUrls.VALET;
        } finally {
            vi.unstubAllGlobals();
        }
    };

    it.each(['test.pdaboracay.com', 'test.boracaya.com', 'www.test.boracaya.com'])(
        'a page on %s links test Valet', async (host) => {
            expect(await valetFor(host)).toBe('https://valet.test.boracaya.com');
        });

    it.each(['boracaya.com', 'pdaboracay.com', 'localhost'])(
        'a page on %s links prod Valet', async (host) => {
            expect(await valetFor(host)).toBe('https://valet.boracaya.com');
        });
});

// ── Event-scoped admin lanes (cdk#396 / admin#101) ────────────────────────────
// Lock each builder's resource path (host-independent, like the blocks above) and
// the URI-encoding of caller-supplied segments — the URL names the target event,
// so a raw '/' or '?' in an id must never restructure the path.
import { AdminEventApi } from './api';

describe('AdminEventApi contract', () => {
    const EXPECTED_EVENT_PATHS: Record<string, string> = {
        config: '/events/e-1',
        purge: '/events/e-1/purge',
        branding: '/events/e-1/branding',
        design: '/events/e-1/design',
        configure: '/events/e-1/configure',
        pulseConfig: '/events/e-1/pulse-config',
        albums: '/events/e-1/albums',
        emailSettings: '/events/e-1/email-settings',
        about: '/events/e-1/about',
        groups: '/events/e-1/groups',
        capacity: '/events/e-1/capacity',
        rsvps: '/events/e-1/rsvp',
        attendanceRemovals: '/events/e-1/attendance/removals',
        roster: '/events/e-1/roster',
        organizerInvites: '/events/e-1/invites',
        members: '/events/e-1/members',
        scramble: '/events/e-1/scramble',
        scrambleIncrement: '/events/e-1/scramble/increment',
        scrambleSend: '/events/e-1/scramble/send',
        stages: '/events/e-1/stages',
        assets: '/events/e-1/assets',
        image: '/events/e-1/image',
        moments: '/events/e-1/moments',
        momentsPublic: '/events/e-1/moments/public',
        momentsUpload: '/events/e-1/moments/upload',
        momentsConfirm: '/events/e-1/moments/confirm',
        templates: '/events/e-1/templates',
        emailTemplate: '/events/e-1/email-template',
        templatesTest: '/events/e-1/templates/test',
        draftMessage: '/events/e-1/draft-message',
        surveys: '/events/e-1/surveys',
        plan: '/events/e-1/plan',
    };

    it('covers every single-argument builder', () => {
        const singleArg = Object.keys(AdminEventApi).filter(
            (k) => !['template', 'stage', 'stageImage', 'stageResponses', 'stageResponse', 'organizerInvite', 'member', 'inviteLink', 'rosterPage', 'pulseModeration', 'pulsePost'].includes(k));
        expect(singleArg.sort()).toEqual(Object.keys(EXPECTED_EVENT_PATHS).sort());
    });

    it.each(Object.entries(EXPECTED_EVENT_PATHS))('%s -> %s', (key, path) => {
        const url = (AdminEventApi as Record<string, (id: string) => string>)[key]('e-1');
        expect(resourcePath(url)).toBe(path);
        expect(new URL(url).hostname).toMatch(/^valet-api\./);
    });

    it('multi-argument builders place every encoded segment', () => {
        expect(resourcePath(AdminEventApi.template('e-1', 't 1'))).toBe('/events/e-1/templates/t%201');
        expect(resourcePath(AdminEventApi.stage('e-1', 'PRE CHECK')))
            .toBe('/events/e-1/stages/PRE%20CHECK');
        expect(resourcePath(AdminEventApi.stageImage('e-1', 'PRE CHECK')))
            .toBe('/events/e-1/stages/PRE%20CHECK/image');
        expect(resourcePath(AdminEventApi.stageResponses('e-1', 'PRECHECKIN')))
            .toBe('/events/e-1/stages/PRECHECKIN/responses');
        expect(resourcePath(AdminEventApi.stageResponse('e-1', 'PRECHECKIN', 'u/1')))
            .toBe('/events/e-1/stages/PRECHECKIN/responses/u%2F1');
        expect(resourcePath(AdminEventApi.organizerInvite('e-1', 't/1')))
            .toBe('/events/e-1/invites/t%2F1');
        expect(resourcePath(AdminEventApi.member('e-1', 'a@b.co')))
            .toBe('/events/e-1/members/a%40b.co');
        // cdk#1644: the userId is a path segment, so a hostile one must not
        // restructure the route into a different resource.
        expect(resourcePath(AdminEventApi.inviteLink('e-1', 'u/1?x')))
            .toBe('/events/e-1/invite/u%2F1%3Fx/link');
    });

    it('URI-encodes hostile eventIds instead of restructuring the path', () => {
        expect(resourcePath(AdminEventApi.rsvps('a/b?c'))).toBe('/events/a%2Fb%3Fc/rsvp');
    });
});

// ── The host's personal-link lane (cdk#1644) ──────────────────────────────────
// The builder test above pins only the URL string. This pins the ROUTE
// REGISTRATIONS themselves — both methods, on the admin lane, and nothing else
// on that path — so deleting one, changing its method or moving it off the
// admin label fails here rather than in cdk's topology drift check alone
// (Codex r2 on shared#177).
import { ApiRoutes } from './routes';

describe('ApiRoutes — /events/{eventId}/invite/{userId}/link (cdk#1644)', () => {
    const LINK_PATH = '/events/{eventId}/invite/{userId}/link';

    it('registers exactly POST (mint) and DELETE (revoke), both on the admin lane', () => {
        const registrations = ApiRoutes
            .filter((r) => r.path === LINK_PATH)
            .map((r) => `${r.label} ${r.method}`)
            .sort();
        expect(registrations).toEqual(['admin DELETE', 'admin POST']);
    });

    it('is the only route under the singular guest-invite path besides the legacy GET/PATCH /invite', () => {
        const underInvite = ApiRoutes
            .filter((r) => r.path.startsWith('/events/{eventId}/invite/'))
            .map((r) => `${r.label} ${r.method} ${r.path}`)
            .sort();
        expect(underInvite).toEqual([`admin DELETE ${LINK_PATH}`, `admin POST ${LINK_PATH}`]);
    });
});


// ── Deleting data for real (cdk#1693) ─────────────────────────────────────────
// The purge behind the archive and the account delete are destructive routes:
// pin the registrations themselves (method, lane, path), so a drift fails here
// before it reaches cdk's topology check.
describe('ApiRoutes — the purge and account-delete routes (cdk#1693)', () => {
    const keyOf = (r: { label: string; method: string; path: string }) => `${r.label} ${r.method} ${r.path}`;

    it('registers POST /events/{eventId}/purge on the admin lane, beside the archive', () => {
        const onEvent = ApiRoutes
            .filter((r) => r.path === '/events/{eventId}' || r.path === '/events/{eventId}/purge')
            .filter((r) => r.method !== 'GET' && r.method !== 'PATCH')
            .map(keyOf)
            .sort();
        expect(onEvent).toEqual([
            'admin DELETE /events/{eventId}',
            'admin POST /events/{eventId}/purge',
        ]);
    });

    it('registers exactly GET and DELETE on /accounts/me, both on the admin lane', () => {
        const me = ApiRoutes.filter((r) => r.path === '/accounts/me').map(keyOf).sort();
        expect(me).toEqual(['admin DELETE /accounts/me', 'admin GET /accounts/me']);
    });
});

// ── The event's plan change (cdk#1740, epic cdk#1738) ────────────────────────
// Pin the registration itself (lane, method, path) and that the account lane
// carries no plan route any more: a row that drifts to another verb, another
// lane or another path, or a resurrected /accounts/me/plan, fails here before
// it reaches cdk's topology check; AdminEventApi.plan must build exactly the
// registered path.
describe('ApiRoutes — the per-event plan change (cdk#1740)', () => {
    const keyOf = (r: { label: string; method: string; path: string }) => `${r.label} ${r.method} ${r.path}`;

    it('registers exactly one POST /events/{eventId}/plan, on the admin lane', () => {
        const plan = ApiRoutes.filter((r) => r.path === '/events/{eventId}/plan').map(keyOf);
        expect(plan).toEqual(['admin POST /events/{eventId}/plan']);
    });

    it('leaves the account lane with GET and DELETE on /accounts/me only (no account-wide plan)', () => {
        const underMe = ApiRoutes.filter((r) => r.path.startsWith('/accounts/me')).map(keyOf).sort();
        expect(underMe).toEqual([
            'admin DELETE /accounts/me',
            'admin GET /accounts/me',
        ]);
        expect(ApiRoutes.some((r) => r.path.endsWith('/plan') && !r.path.startsWith('/events/'))).toBe(false);
    });

    it('is what AdminEventApi.plan builds', () => {
        const registered = ApiRoutes.find((r) => r.method === 'POST' && r.path === '/events/{eventId}/plan');
        expect(registered).toBeDefined();
        expect(resourcePath(AdminEventApi.plan('e-1'))).toBe(registered!.path.replace('{eventId}', 'e-1'));
    });
});

// ── A host deletes a guest's photo (cdk#1692, MEDIA-LIFECYCLE D4) ─────────────
// Destructive, and it shares its resource with the gallery reads and the PATCH
// lane: pin the verb set on /events/{eventId}/moments, so the delete can't slip
// off the admin lane or onto the guest-readable /moments/public form.
describe('ApiRoutes — the host photo delete (cdk#1692)', () => {
    const keyOf = (r: { label: string; method: string; path: string }) => `${r.label} ${r.method} ${r.path}`;

    it('serves GET, PATCH and DELETE on /events/{eventId}/moments, all on the admin lane', () => {
        const moments = ApiRoutes.filter((r) => r.path === '/events/{eventId}/moments').map(keyOf).sort();
        expect(moments).toEqual([
            'admin DELETE /events/{eventId}/moments',
            'admin GET /events/{eventId}/moments',
            'admin PATCH /events/{eventId}/moments',
        ]);
    });

    it('registers no DELETE on any other moments path', () => {
        const deletes = ApiRoutes
            .filter((r) => r.method === 'DELETE' && r.path.includes('/moments'))
            .map(keyOf);
        expect(deletes).toEqual(['admin DELETE /events/{eventId}/moments']);
    });
});

// ── Guest-session renewal (shore#395) ─────────────────────────────────────────
// cdk's check-route-contract compares `${label} ${method} ${path}` against its
// topology.json, where the route sits on the public API beside the other guest-token
// lanes (exchange / claim / unlink / guest-token). One POST, nothing else on the path.
describe('ApiRoutes — the guest-session refresh (shore#395)', () => {
    it('registers exactly public POST /events/{eventId}/auth/refresh', () => {
        const refresh = ApiRoutes
            .filter((r) => r.path === '/events/{eventId}/auth/refresh')
            .map((r) => `${r.label} ${r.method} ${r.path}`);
        expect(refresh).toEqual(['public POST /events/{eventId}/auth/refresh']);
    });
});

// Same contract style: lock each builder's resource path and its target API host,
// and the URI-encoding of the caller-supplied eventId.
import { GuestEventApi } from './api';

describe('GuestEventApi contract', () => {
    // builder -> [resource path for eventId 'e-1', expected host prefix]
    const EXPECTED: Record<keyof typeof GuestEventApi, [string, RegExp]> = {
        exchange: ['/events/e-1/auth/exchange', /^public-api\./],
        // cdk#1566: the invitation-token lane that replaces userId-as-invitation.
        guestToken: ['/events/e-1/guest-token', /^public-api\./],
        openRsvp: ['/events/e-1/rsvp/open', /^public-api\./],
        claim: ['/events/e-1/auth/claim', /^public-api\./],
        unlink: ['/events/e-1/auth/unlink', /^public-api\./],
        refresh: ['/events/e-1/auth/refresh', /^public-api\./],
        invite: ['/events/e-1/invite', /^public-api\./],
        momentsPublic: ['/events/e-1/moments/public', /^public-api\./],
        wishes: ['/events/e-1/wishes', /^public-api\./],
        pulse: ['/events/e-1/pulse', /^public-api\./],
        pulseMine: ['/events/e-1/pulse/mine', /^public-api\./],
        pulsePosts: ['/events/e-1/pulse/posts', /^public-api\./],
        pulseVotes: ['/events/e-1/pulse/votes', /^public-api\./],
        pulseReactions: ['/events/e-1/pulse/reactions', /^public-api\./],
        survey: ['/events/e-1/survey', /^public-api\./],
        rsvp: ['/events/e-1/rsvp', /^reservations-api\./],
        // Node (no window) resolves the prod host: share-api fronts the moments lambda.
        initiateUpload: ['/events/e-1/initiate', /^share-api\./],
        completeUpload: ['/events/e-1/complete', /^share-api\./],
    };

    it('covers every builder', () => {
        expect(Object.keys(GuestEventApi).sort())
            .toEqual([...Object.keys(EXPECTED), 'stage'].sort());
    });

    it.each(Object.entries(EXPECTED))('%s -> %s', (key, [path, hostRe]) => {
        const url = (GuestEventApi as Record<string, (id: string) => string>)[key]('e-1');
        expect(resourcePath(url)).toBe(path);
        expect(new URL(url).hostname).toMatch(hostRe);
    });

    it('URI-encodes hostile eventIds instead of restructuring the path', () => {
        expect(resourcePath(GuestEventApi.rsvp('a/b?c'))).toBe('/events/a%2Fb%3Fc/rsvp');
    });

    it('stage submission builder places both encoded segments (cdk#513)', () => {
        const url = GuestEventApi.stage('e-1', 'PRE CHECK');
        expect(resourcePath(url)).toBe('/events/e-1/stages/PRE%20CHECK');
        expect(new URL(url).hostname).toMatch(/^reservations-api\./);
    });
});

// ── Account/registration lane (cdk#387, decision cdk#464) ─────────────────────
// Identity-level admin-api endpoints (no eventId): lock the resource paths and
// the admin-api host, same style as the blocks above.
import { AccountApi } from './api';

describe('AccountApi contract', () => {
    const EXPECTED: Record<keyof typeof AccountApi, string> = {
        me: '/accounts/me',
        register: '/accounts',
    };

    it('covers every endpoint', () => {
        expect(Object.keys(AccountApi).sort()).toEqual(Object.keys(EXPECTED).sort());
    });

    it.each(Object.entries(EXPECTED))('%s -> %s', (key, path) => {
        const url = AccountApi[key as keyof typeof AccountApi];
        expect(resourcePath(url)).toBe(path);
        expect(new URL(url).hostname).toMatch(/^valet-api\./);
    });
});

// -- Organizer-invitation token lanes (cdk#544) --------------------------------
import { OrganizerInviteApi } from './api';

describe('OrganizerInviteApi contract', () => {
    const EXPECTED: Record<keyof typeof OrganizerInviteApi, string> = {
        metadata: '/invites/t-1',
        accept: '/invites/t-1/accept',
        decline: '/invites/t-1/decline',
    };

    it('covers every builder', () => {
        expect(Object.keys(OrganizerInviteApi).sort()).toEqual(Object.keys(EXPECTED).sort());
    });

    it.each(Object.entries(EXPECTED))('%s -> %s', (key, path) => {
        const url = OrganizerInviteApi[key as keyof typeof OrganizerInviteApi]('t-1');
        expect(resourcePath(url)).toBe(path);
        expect(new URL(url).hostname).toMatch(/^valet-api\./);
    });

    it('URI-encodes hostile tokens instead of restructuring the path', () => {
        expect(resourcePath(OrganizerInviteApi.accept('a/b?c'))).toBe('/invites/a%2Fb%3Fc/accept');
    });
});

// -- The faces builders (cdk#796; box-era ones removed by shared#203) ----------
import { FacesApi } from './api';

describe('FacesApi after the box (shared#203)', () => {
    it('keeps exactly the serverless builders, all on the faces-api host', () => {
        expect(Object.keys(FacesApi).sort()).toEqual([
            'base', 'enable', 'list', 'merge', 'people', 'person', 'removeFaces', 'run', 'runCancel', 'runs', 'split',
        ]);
        for (const build of Object.values(FacesApi)) {
            expect(new URL(build('e-1', 'p-1')).hostname).toMatch(/^faces-api\./);
        }
    });

    it('pins every kept builder to its route, ids encoded', () => {
        const paths: Record<keyof typeof FacesApi, string> = {
            base: '/events/e%2F1/faces',
            list: '/events/e%2F1/faces',
            merge: '/events/e%2F1/faces/merge',
            split: '/events/e%2F1/faces/split',
            person: '/events/e%2F1/faces/persons/p%3F1',
            removeFaces: '/events/e%2F1/faces/persons/p%3F1/remove-faces',
            people: '/events/e%2F1/faces/people',
            enable: '/events/e%2F1/faces/enable',
            run: '/events/e%2F1/faces/run',
            runCancel: '/events/e%2F1/faces/run/cancel',
            runs: '/events/e%2F1/faces/runs',
        };
        for (const [name, build] of Object.entries(FacesApi) as [keyof typeof FacesApi, (e: string, p: string) => string][]) {
            expect([name, resourcePath(build('e/1', 'p?1'))]).toEqual([name, paths[name]]);
        }
    });
});

describe('FacesApi consent switch contract (cdk#2423)', () => {
    it('enable sits beside the run lane under /faces, with the eventId encoded', () => {
        expect(resourcePath(FacesApi.enable('e-1'))).toBe('/events/e-1/faces/enable');
        expect(new URL(FacesApi.enable('e-1')).hostname).toMatch(/^faces-api\./);     // the faces host, never valet's
        expect(resourcePath(FacesApi.enable('a/b?c'))).toBe('/events/a%2Fb%3Fc/faces/enable');
        expect(resourcePath(FacesApi.enable('e-1')).startsWith(resourcePath(FacesApi.base('e-1')) + '/')).toBe(true);
    });
});

// ── The step-photo unlink ─────────────────────────────────────────────────────
// A destructive route: it deletes the photo's stored object. Pin the
// registration itself (lane, method, path) and that it is the only route on
// that path, so deleting the row, changing its verb or moving it off the admin
// lane fails here before it reaches cdk's topology check. The builder must
// produce exactly the registered path.
describe('ApiRoutes — the step-photo unlink', () => {
    const IMAGE_PATH = '/events/{eventId}/stages/{stageId}/image';
    const keyOf = (r: { label: string; method: string; path: string }) => `${r.label} ${r.method} ${r.path}`;

    it('registers exactly DELETE on the admin lane, and nothing else on that path', () => {
        expect(ApiRoutes.filter((r) => r.path === IMAGE_PATH).map(keyOf))
            .toEqual([`admin DELETE ${IMAGE_PATH}`]);
    });

    it('no guest or public lane carries a stage-image route', () => {
        const stageImage = ApiRoutes.filter((r) => /\/stages\/.*\/image$/.test(r.path));
        expect(stageImage.map((r) => r.label)).toEqual(['admin']);
    });

    it('AdminEventApi.stageImage builds the registered path', () => {
        const built = resourcePath(AdminEventApi.stageImage('e-1', 'RSVP'));
        expect(built).toBe(IMAGE_PATH.replace('{eventId}', 'e-1').replace('{stageId}', 'RSVP'));
    });
});

// ── Roster paging (cdk#2772) ──────────────────────────────────────────────────
import { GUEST_REPLY_REFUSAL_CODES, PULSE_MODERATION_REFUSAL_CODES, ROSTER_TOO_LARGE_CODE } from './index';

describe('AdminEventApi.rosterPage', () => {
    it('asks for the first page without a cursor', () => {
        expect(new URL(AdminEventApi.rosterPage('e-1')).pathname).toBe('/events/e-1/roster');
        expect(new URL(AdminEventApi.rosterPage('e-1')).search).toBe('?page=1');
        expect(new URL(AdminEventApi.rosterPage('e-1', null)).search).toBe('?page=1');
        // The admin lane's host, like every other AdminEventApi builder: the roster
        // is an organizer read and must never go to the guest or public API.
        expect(new URL(AdminEventApi.rosterPage('e-1')).hostname).toMatch(/^valet-api\./);
    });

    it('follows an encoded cursor', () => {
        const url = new URL(AdminEventApi.rosterPage('e/1', 'ab+c/=='));
        expect(url.pathname).toBe('/events/e%2F1/roster');
        expect(url.searchParams.get('cursor')).toBe('ab+c/==');
        expect(url.searchParams.has('page')).toBe(false);
        expect(url.hostname).toMatch(/^valet-api\./);
    });
});

describe('ROSTER_TOO_LARGE_CODE', () => {
    it('pins the server code for the unpaged roster past one page', () => {
        expect(ROSTER_TOO_LARGE_CODE).toBe('ROSTER_TOO_LARGE');
    });
});

describe('GUEST_REPLY_REFUSAL_CODES', () => {
    it('pins the server codes', () => {
        expect(GUEST_REPLY_REFUSAL_CODES).toEqual({
            attendanceRequired: 'ATTENDANCE_REQUIRED',
            attendanceBlocked: 'ATTENDANCE_BLOCKED',
            signupsPaused: 'SIGNUPS_PAUSED',
            answerRequired: 'ANSWER_REQUIRED',
            answerInvalid: 'ANSWER_INVALID',
            answerNotStorable: 'ANSWER_NOT_STORABLE',
            repliesClosed: 'RSVP_CLOSED',
            nameIsEventName: 'NAME_IS_EVENT_NAME',
        });
    });
});

describe('wall moderation builders (cdk#2774)', () => {
    it('pages the moderation read by cursor', () => {
        expect(new URL(AdminEventApi.pulseModeration('e-1')).pathname).toBe('/events/e-1/pulse/moderation');
        expect(new URL(AdminEventApi.pulseModeration('e-1')).search).toBe('');
        expect(new URL(AdminEventApi.pulseModeration('e-1', null)).search).toBe('');
        const url = new URL(AdminEventApi.pulseModeration('e/1', 'ab+c/=='));
        expect(resourcePath(url.toString())).toBe('/events/e%2F1/pulse/moderation');
        expect(url.searchParams.get('cursor')).toBe('ab+c/==');
        expect(url.hostname).toMatch(/^valet-api\./);
    });

    it('places an encoded post id as one path segment', () => {
        expect(resourcePath(AdminEventApi.pulsePost('e-1', 'p/1?x')))
            .toBe('/events/e-1/pulse/posts/p%2F1%3Fx');
        expect(new URL(AdminEventApi.pulsePost('e-1', 'p-1')).hostname).toMatch(/^valet-api\./);
    });

    it('registers both routes on the admin lane', () => {
        const keys = ApiRoutes.map((r) => `${r.label} ${r.method} ${r.path}`);
        expect(keys).toContain('admin GET /events/{eventId}/pulse/moderation');
        expect(keys).toContain('admin PATCH /events/{eventId}/pulse/posts/{postId}');
    });

    it('names the refusal codes', () => {
        expect(PULSE_MODERATION_REFUSAL_CODES).toEqual({
            postNotFound: 'POST_NOT_FOUND', invalidHidden: 'INVALID_HIDDEN', roleRequired: 'ROLE_REQUIRED',
        });
    });
});
