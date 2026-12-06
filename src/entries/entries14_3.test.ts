import { dirname, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import * as api from './api';
import * as bootstrap from './bootstrap';
import * as client from './client';
import * as domain from './domain';
import * as forms from './forms';
import * as identity from './identity';
import * as node from './node';
import * as ui from './ui';
import * as root from '../index';
import vectors from '../scrubVectors.json';

/**
 * The 14.3 release contract the consumers repin against: each new name is
 * reachable from the entry the README promises and from the root, which keeps
 * the compatibility surface. Runtime names are checked here; the types are
 * checked by compiling a probe against the entries (tests are outside the
 * package's tsc program, so the probe is how a type change fails a test).
 */
type Surface = Record<string, unknown>;

describe('14.3 runtime exports', () => {
    it.each([
        ['GUEST_REPLY_REFUSAL_CODES'], ['ROSTER_TOO_LARGE_CODE'], ['PULSE_MODERATION_REFUSAL_CODES'],
    ])('%s is one value from domain, node and the root', (name) => {
        const values = [domain, node, root].map((surface) => (surface as Surface)[name]);
        expect(values[0]).toBeDefined();
        for (const value of values) expect(value).toBe(values[0]);
    });

    it('the reply, roster and moderation codes keep their wire values', () => {
        expect(domain.ROSTER_TOO_LARGE_CODE).toBe('ROSTER_TOO_LARGE');
        expect(domain.GUEST_REPLY_REFUSAL_CODES).toEqual({
            attendanceRequired: 'ATTENDANCE_REQUIRED',
            attendanceBlocked: 'ATTENDANCE_BLOCKED',
            signupsPaused: 'SIGNUPS_PAUSED',
            answerRequired: 'ANSWER_REQUIRED',
            answerInvalid: 'ANSWER_INVALID',
            answerNotStorable: 'ANSWER_NOT_STORABLE',
            repliesClosed: 'RSVP_CLOSED',
            nameIsEventName: 'NAME_IS_EVENT_NAME',
        });
        expect(domain.PULSE_MODERATION_REFUSAL_CODES).toEqual({
            postNotFound: 'POST_NOT_FOUND',
            invalidHidden: 'INVALID_HIDDEN',
            roleRequired: 'ROLE_REQUIRED',
        });
    });

    it.each([['rosterPage'], ['pulseModeration'], ['pulsePost']])(
        'AdminEventApi.%s comes from api, node and the root', (name) => {
            for (const surface of [api, node, root]) {
                expect(surface.AdminEventApi).toBe(api.AdminEventApi);
                expect(typeof (surface.AdminEventApi as Surface)[name]).toBe('function');
            }
        },
    );

    it('the roster page and moderation URLs keep their shapes', () => {
        const { AdminEventApi } = api;
        expect(AdminEventApi.rosterPage('e-1')).toMatch(/\/events\/e-1\/roster\?page=1$/);
        expect(AdminEventApi.rosterPage('e-1', 'c/1')).toMatch(/\/events\/e-1\/roster\?cursor=c%2F1$/);
        expect(AdminEventApi.pulseModeration('e-1')).toMatch(/\/events\/e-1\/pulse\/moderation$/);
        expect(AdminEventApi.pulseModeration('e-1', 'c')).toMatch(/\/events\/e-1\/pulse\/moderation\?cursor=c$/);
        expect(AdminEventApi.pulsePost('e-1', 'p 1')).toMatch(/\/events\/e-1\/pulse\/posts\/p%201$/);
    });

    it('ApiRoutes from api, node and the root names both wall moderation routes', () => {
        for (const surface of [api, node, root]) {
            expect(surface.ApiRoutes).toEqual(expect.arrayContaining([
                { label: 'admin', method: 'GET', path: '/events/{eventId}/pulse/moderation' },
                { label: 'admin', method: 'PATCH', path: '/events/{eventId}/pulse/posts/{postId}' },
            ]));
        }
    });

    it('ApiError from client, bootstrap and the root carries field beside code', () => {
        for (const surface of [client, bootstrap, root]) {
            expect(surface.ApiError).toBe(client.ApiError);
            const err = new surface.ApiError('save', 'refused', 400, undefined, 'ANSWER_REQUIRED', 'q1');
            expect(err.code).toBe('ANSWER_REQUIRED');
            expect(err.field).toBe('q1');
        }
        expect(new client.ApiError('save', 'refused', 400).field).toBeUndefined();
    });

    it('initAuth, claimIdentity and unlinkIdentity come from identity and the root', () => {
        for (const name of ['initAuth', 'claimIdentity', 'unlinkIdentity']) {
            const value = (identity as Surface)[name];
            expect(typeof value).toBe('function');
            expect((root as Surface)[name]).toBe(value);
        }
    });

    it('GoogleSignInButton comes from ui and the root; StageFormRenderer from forms and the root', () => {
        expect(root.GoogleSignInButton).toBe(ui.GoogleSignInButton);
        expect(root.StageFormRenderer).toBe(forms.StageFormRenderer);
    });

    it('scrub from client and the root applies the shared redaction table', () => {
        expect(root.scrub).toBe(client.scrub);
        for (const vector of vectors as Array<{ name: string; in: string; out: string }>) {
            expect(client.scrub(vector.in), vector.name).toBe(vector.out);
        }
    });
});

// Compiled, not run. Each `Is<...>` line fails to compile when a type drifts;
// the @ts-expect-error lines fail when a wrong value stops being refused.
const PROBE = `
import type { GoogleSignInButton } from './ui';
import type {
    AdminEventMetadata, AttendanceBlock, AttendanceRemoval, AttendanceRemovalRequest,
    EventConfigureFields, GuestReplyRefusalCode, PublicEventMetadata, PulseAuthorRow,
    PulseModerationPage, PulseModerationPost, PulseModerationRefusalCode, PulsePost,
    PulsePostModerationRequest, RosterPage,
} from './domain';
import type { PublicEventMetadata as BootstrapPublicEventMetadata } from './bootstrap';
import type { ApiError } from './client';
import type { StageFormRendererProps } from './forms';
import type {
    AuthApp, ClaimResult, UnlinkCredentialProblem, UnlinkResult, claimIdentity, initAuth, unlinkIdentity,
} from './identity';
import type * as Node from './node';
import type * as Root from '../index';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type Is<T extends true> = T;

type Paused = boolean | null | undefined;
export type OpenSignups = [
    Is<Equal<PublicEventMetadata['openSignupsPaused'], Paused>>,
    Is<Equal<BootstrapPublicEventMetadata['openSignupsPaused'], Paused>>,
    Is<Equal<AdminEventMetadata['openSignupsPaused'], Paused>>,
    Is<Equal<EventConfigureFields['openSignupsPaused'], Paused>>,
    Is<Equal<Root.PublicEventMetadata['openSignupsPaused'], Paused>>,
    Is<Equal<Root.AdminEventMetadata['openSignupsPaused'], Paused>>,
    Is<Equal<Root.EventConfigureFields['openSignupsPaused'], Paused>>,
];
export const configure: EventConfigureFields = { openSignupsPaused: true };
// @ts-expect-error a string is not the switch
export const configureWrong: EventConfigureFields = { openSignupsPaused: 'yes' };

type FieldErrors = Readonly<Record<string, string>> | undefined;
export type FieldErrorTypes = [
    Is<Equal<StageFormRendererProps['fieldErrors'], FieldErrors>>,
    Is<Equal<Root.StageFormRendererProps['fieldErrors'], FieldErrors>>,
    Is<Equal<ApiError['field'], string | undefined>>,
    Is<Equal<InstanceType<typeof Root.ApiError>['field'], string | undefined>>,
];

type Apps = 'checkin' | 'admin' | 'operator';
export type GoogleClientByApp = [
    Is<Equal<AuthApp, Apps>>,
    Is<Equal<Root.AuthApp, Apps>>,
    Is<Equal<Parameters<typeof initAuth>, [app?: AuthApp]>>,
    Is<Equal<Parameters<typeof GoogleSignInButton>[0]['app'], AuthApp | undefined>>,
];

export type IdentityCredentials = [
    Is<Equal<UnlinkCredentialProblem, 'required' | 'invalid' | 'mismatch'>>,
    Is<Equal<Root.UnlinkCredentialProblem, UnlinkCredentialProblem>>,
    Is<Equal<Extract<UnlinkResult, { kind: 'error' }>, { kind: 'error'; credential?: UnlinkCredentialProblem }>>,
    Is<Equal<Extract<ClaimResult, { kind: 'previousAccountRequired' }>,
        { kind: 'previousAccountRequired'; invalid?: true; mismatch?: true }>>,
    Is<Equal<Extract<Root.ClaimResult, { kind: 'previousAccountRequired' }>,
        Extract<ClaimResult, { kind: 'previousAccountRequired' }>>>,
    Is<Equal<Parameters<typeof claimIdentity>[0]['previousCredential'], string | undefined>>,
    Is<Equal<Parameters<typeof unlinkIdentity>, [eventId: string, credential?: string]>>,
];

type Codes = 'ATTENDANCE_REQUIRED' | 'ATTENDANCE_BLOCKED' | 'SIGNUPS_PAUSED' | 'ANSWER_REQUIRED'
    | 'ANSWER_INVALID' | 'ANSWER_NOT_STORABLE' | 'RSVP_CLOSED' | 'NAME_IS_EVENT_NAME';
export type RosterAndReplies = [
    Is<Equal<RosterPage['nextCursor'], string | null>>,
    Is<Equal<RosterPage['items'], Record<string, unknown>[]>>,
    Is<Equal<RosterPage<{ id: string }>['items'], { id: string }[]>>,
    Is<Equal<Root.RosterPage, RosterPage>>,
    Is<Equal<Node.RosterPage, RosterPage>>,
    Is<Equal<AttendanceBlock, { at: string; by: string; removalId?: string }>>,
    Is<Equal<Root.AttendanceBlock, AttendanceBlock>>,
    Is<Equal<AttendanceRemovalRequest['block'], boolean | undefined>>,
    Is<Equal<AttendanceRemoval['block'], boolean | undefined>>,
    Is<Equal<GuestReplyRefusalCode, Codes>>,
    Is<Equal<Root.GuestReplyRefusalCode, Codes>>,
];

export type WallModeration = [
    Is<Equal<PulseModerationPage, { posts: PulseModerationPost[]; nextCursor: string | null }>>,
    Is<Equal<Omit<PulseModerationPost, 'hidden' | 'hiddenAt' | 'hiddenBy' | 'authorRow'>, Omit<PulsePost, never>>>,
    Is<Equal<PulseModerationPost['hidden'], boolean>>,
    Is<Equal<PulseModerationPost['authorRow'], PulseAuthorRow | null>>,
    Is<Equal<PulsePostModerationRequest, { hidden: boolean }>>,
    Is<Equal<PulseModerationRefusalCode, 'POST_NOT_FOUND' | 'INVALID_HIDDEN' | 'ROLE_REQUIRED'>>,
    Is<Equal<Root.PulseModerationPage, PulseModerationPage>>,
    Is<Equal<Root.PulseModerationPost, PulseModerationPost>>,
    Is<Equal<Root.PulsePost, PulsePost>>,
    Is<Equal<Root.PulseAuthorRow, PulseAuthorRow>>,
    Is<Equal<Root.PulsePostModerationRequest, PulsePostModerationRequest>>,
    Is<Equal<Root.PulseModerationRefusalCode, PulseModerationRefusalCode>>,
    Is<Equal<Node.PulseModerationPage, PulseModerationPage>>,
];
`;

/** Type-check PROBE as if it were a file in this directory, with the package's compiler options. */
const probeDiagnostics = (): string[] => {
    const configPath = resolve(__dirname, '../../tsconfig.json');
    const { config } = ts.readConfigFile(configPath, ts.sys.readFile);
    const { options } = ts.parseJsonConfigFileContent(config, ts.sys, dirname(configPath));
    const compilerOptions = { ...options, noEmit: true, declaration: false };
    const probePath = resolve(__dirname, '__entries14_3.probe.ts');
    const host = ts.createCompilerHost(compilerOptions);
    const getSourceFile = host.getSourceFile.bind(host);
    const fileExists = host.fileExists.bind(host);
    host.getSourceFile = (fileName, languageVersion, ...rest) => (resolve(fileName) === probePath
        ? ts.createSourceFile(fileName, PROBE, languageVersion, true)
        : getSourceFile(fileName, languageVersion, ...rest));
    host.fileExists = (fileName) => resolve(fileName) === probePath || fileExists(fileName);
    const program = ts.createProgram([probePath], compilerOptions, host);
    return ts.getPreEmitDiagnostics(program, program.getSourceFile(probePath))
        .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
};

describe('14.3 types', () => {
    it('openSignupsPaused, fieldErrors, ApiError.field, AuthApp, the identity credentials, roster pages and wall moderation type-check from their entries and the root', () => {
        expect(probeDiagnostics()).toEqual([]);
    }, 60_000);
});
