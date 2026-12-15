import { dirname, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import * as client from './client';
import * as domain from './domain';
import * as identity from './identity';
import * as node from './node';
import * as root from '../index';
import * as eventDateAlias from '../eventDate';
import * as eventDayWindowModule from '../eventDayWindow';

/**
 * The 14.4 release contract the consumers repin against: each new name is
 * reachable from the entry the README promises (and the root where the README
 * says so), and the names that moved modules are still the same values from
 * every surface that had them.
 */
type Surface = Record<string, unknown>;

describe('14.4 runtime exports', () => {
  it.each([
    ['EVENT_FIELD_ERROR_CODES'], ['EVENT_FIELD_MAX_CHARS'], ['EVENT_FIELD_MAX_BYTES'], ['MAX_HOTEL_AREA_OPTIONS'],
    ['MAX_HOTEL_AREA_OPTION_BYTES'], ['eventFieldChars'], ['eventFieldBytes'],
  ])('%s is one value from domain, node and the root', (name) => {
    const values = [domain, node, root].map((surface) => (surface as Surface)[name]);
    expect(values[0]).toBeDefined();
    for (const value of values) expect(value).toBe(values[0]);
  });

  it('isOrganizerApiUrl comes from identity beside isPlatformApiUrl', () => {
    expect(typeof identity.isOrganizerApiUrl).toBe('function');
    expect(identity.isOrganizerApiUrl('https://valet-api.boracaya.com/events')).toBe(true);
    expect(identity.isOrganizerApiUrl('https://public-api.boracaya.com/events/e1/about')).toBe(false);
    expect(identity.isPlatformApiUrl('https://public-api.boracaya.com/events/e1/about')).toBe(true);
  });

  it('claimIdentity and unlinkIdentity, now in their own module, are one value from identity and the root', () => {
    for (const name of ['claimIdentity', 'unlinkIdentity']) {
      const value = (identity as Surface)[name];
      expect(typeof value).toBe('function');
      expect((root as Surface)[name]).toBe(value);
    }
  });

  it('eventDayWindow, now in its own module, is one value from domain, node and the root', () => {
    for (const surface of [node, root]) expect((surface as Surface).eventDayWindow).toBe(domain.eventDayWindow);
    expect(domain.eventDayWindow).toBe(eventDayWindowModule.eventDayWindow);
    // From 15.0 the eventDate module, which is also the dist/eventDate alias, does not re-export it.
    expect(eventDateAlias).not.toHaveProperty('eventDayWindow');
    expect(domain.eventDayWindow('2026-03-08', 'America/New_York')).toEqual({
      startsAtUTC: '2026-03-08T05:00:00.000Z',
      endsAtUTC: '2026-03-09T03:59:59.999Z',
    });
    for (const name of ['isEventDate', 'isEventTimeZone', 'formatEventDate']) {
      expect(typeof (eventDateAlias as Surface)[name]).toBe('function');
      expect((domain as Surface)[name]).toBe((eventDateAlias as Surface)[name]);
    }
  });

  it('scrub from client and the root is the same function', () => {
    expect(root.scrub).toBe(client.scrub);
  });

  it('no internal helper of the split modules is on a public surface', () => {
    for (const name of ['readStored', 'writeStored', 'received', 'displayNameField', 'cacheGenerationNow',
      'supersedeInFlightExchanges', 'noteUnlinked', 'partsOf', 'dateKeyAt', 'engineZoneId', 'canonicalTimeZones',
      'ENGINE_RENAMED_ZONES']) {
      for (const surface of [identity, domain, node, root, eventDateAlias]) {
        expect(surface as Surface, name).not.toHaveProperty(name);
      }
    }
  });
});

// Compiled, not run: each `Is<...>` line fails to compile when a type drifts.
const PROBE = `
import type { AttendanceRemoval, EventFieldErrorCode, RemovalNotificationSkip } from './domain';
import type { ClaimResult } from './identity';
import type * as Node from './node';
import type * as Root from '../index';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type Is<T extends true> = T;

export type Removal = [
    Is<Equal<RemovalNotificationSkip, 'send-cap' | 'send-budget'>>,
    Is<Equal<AttendanceRemoval['notificationSkipped'], RemovalNotificationSkip | undefined>>,
    Is<{} extends Pick<AttendanceRemoval, 'notificationSkipped'> ? true : false>,
    Is<Equal<Root.AttendanceRemoval, AttendanceRemoval>>,
    Is<Equal<Node.AttendanceRemoval, AttendanceRemoval>>,
    Is<Equal<Root.RemovalNotificationSkip, RemovalNotificationSkip>>,
];

export type ClaimError = [
    Is<Equal<Extract<ClaimResult, { kind: 'error' }>, { kind: 'error'; code?: string }>>,
    Is<Equal<Root.ClaimResult, ClaimResult>>,
];

export type FieldCodes = [
    Is<Equal<EventFieldErrorCode,
        'EVENT_FIELD_NOT_TEXT' | 'EVENT_FIELD_TOO_LONG' | 'EVENT_FIELD_TOO_LARGE' | 'EVENT_FIELD_CONTROL_CHARACTERS'>>,
    Is<Equal<Root.EventFieldErrorCode, EventFieldErrorCode>>,
];
`;

/** Type-check PROBE as if it were a file in this directory, with the package's compiler options. */
const probeDiagnostics = (): string[] => {
  const configPath = resolve(__dirname, '../../tsconfig.json');
  const { config } = ts.readConfigFile(configPath, ts.sys.readFile);
  const { options } = ts.parseJsonConfigFileContent(config, ts.sys, dirname(configPath));
  const compilerOptions = { ...options, noEmit: true, declaration: false };
  const probePath = resolve(__dirname, '__entries14_4.probe.ts');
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

describe('14.4 types', () => {
  it('the removal notice skip, the claim error code and the event field codes type-check from their entries and the root', () => {
    expect(probeDiagnostics()).toEqual([]);
  }, 60_000);
});
