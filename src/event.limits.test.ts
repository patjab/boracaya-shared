/** The event field limits the platform enforces on every event write, for the organizer forms. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  EVENT_FIELD_ERROR_CODES, EVENT_FIELD_MAX_BYTES, EVENT_FIELD_MAX_CHARS, MAX_HOTEL_AREA_OPTIONS,
  MAX_HOTEL_AREA_OPTION_BYTES, eventFieldBytes, eventFieldChars,
} from './event';
import * as domain from './entries/domain';
import fieldVectors from './eventFieldVectors.json';
import * as root from './index';

/** One case of the table: `bytes` by eventFieldBytes and, for a text value, `chars` by eventFieldChars. */
interface FieldVector {
  name: string;
  value: unknown;
  bytes: number;
  chars?: number;
}
const vectors = fieldVectors as FieldVector[];
const utf8Bytes = (text: string) => new TextEncoder().encode(text).length;

describe('event field limits', () => {
  it('pins every value the server enforces', () => {
    expect(EVENT_FIELD_MAX_CHARS).toEqual({
      eventDisplayName: 120,
      tagline: 500,
      theme: 100,
      heroImageUrl: 2048,
      finishedEventImageUrl: 2048,
      blockHotelName: 200,
      blockHotelArea: 200,
      extraAttendanceLabel: 200,
    });
    expect(EVENT_FIELD_MAX_BYTES).toEqual({ vocabulary: 16384, style: 16384, pulse: 32768 });
    expect(MAX_HOTEL_AREA_OPTIONS).toBe(50);
    expect(MAX_HOTEL_AREA_OPTION_BYTES).toBe(512);
    expect(EVENT_FIELD_ERROR_CODES).toEqual({
      notText: 'EVENT_FIELD_NOT_TEXT',
      tooLong: 'EVENT_FIELD_TOO_LONG',
      tooLarge: 'EVENT_FIELD_TOO_LARGE',
      controlCharacters: 'EVENT_FIELD_CONTROL_CHARACTERS',
    });
  });

  it('counts characters as code points: an emoji is one, whitespace counts', () => {
    expect(eventFieldChars('Ana & Ben')).toBe(9);
    expect(eventFieldChars('\u{1F389}'.repeat(120))).toBe(120);
    expect('\u{1F389}'.repeat(120).length).toBe(240);
    expect(eventFieldChars(' a ')).toBe(3);
    expect(eventFieldChars('')).toBe(0);
  });

  it('measures structured fields as the UTF-8 bytes of their compact JSON', () => {
    expect(eventFieldBytes({ a: 1 })).toBe(7);
    expect(eventFieldBytes({ a: 'é' })).toBe(10);
    expect(eventFieldBytes({ a: '中' })).toBe(11);
    expect(eventFieldBytes(['\u{1F389}'])).toBe(8);
    expect(eventFieldBytes({ rsvp: 'x'.repeat(16384 - 11) })).toBe(16384);
    expect(eventFieldBytes(undefined)).toBe(0);
  });

  it('counts a non-integer number as the server stores it: a quoted decimal string, 2 bytes more', () => {
    // The event writes parse floats as decimals and measure them serialized as strings,
    // so {"energy":0.5} is measured as {"energy":"0.5"}.
    expect(eventFieldBytes({ energy: 0.5 })).toBe(16);
    expect(eventFieldBytes([0.1, 0.2, 0.3])).toBe(19);
    expect(eventFieldBytes({ inputs: { energy: 0.5, x: 1.25 } })).toBe(38);
    // JSON writes 1e21 and up with an exponent, which the server also reads as a decimal.
    expect(eventFieldBytes({ big: 1e21 })).toBe(15);
    expect(eventFieldBytes({ small: 1e-7 })).toBe(16);
    // Integers stay integers; -0 is written 0.
    expect(eventFieldBytes({ a: 1, b: -2, c: -0, d: 1e20 })).toBe(46);
  });

  it('is importable from boracaya-shared/domain and the root', () => {
    for (const name of ['EVENT_FIELD_ERROR_CODES', 'EVENT_FIELD_MAX_BYTES', 'EVENT_FIELD_MAX_CHARS',
      'MAX_HOTEL_AREA_OPTIONS', 'MAX_HOTEL_AREA_OPTION_BYTES', 'eventFieldBytes', 'eventFieldChars']) {
      expect(domain).toHaveProperty(name);
      expect(root).toHaveProperty(name);
    }
  });
});

// The table ships in the package, there for the platform's event-write tests to read as well.
describe('event field vector table', () => {
  it.each(vectors.map((v) => [v.name, v] as const))('%s', (_name, v) => {
    expect(eventFieldBytes(v.value)).toBe(v.bytes);
    if (typeof v.value === 'string') expect(eventFieldChars(v.value)).toBe(v.chars);
    else expect(v.chars).toBeUndefined();
  });

  it('spells every value so that each reader parses the same one', () => {
    const raw = readFileSync(resolve(__dirname, 'eventFieldVectors.json'), 'utf8');
    // Every character past ASCII is a \u escape, so no editor or tool can compose,
    // decompose or fold one.
    expect(raw).toMatch(/^[\t\n\r\x20-\x7e]*$/);
    // Every number is written as JSON.stringify writes it: a client sends nothing else, and a
    // non-integer is measured by its text.
    const numbers = raw.replace(/"(?:[^"\\]|\\.)*"/g, '""').match(/-?\d[\d.eE+-]*/g) ?? [];
    expect(numbers.length).toBeGreaterThan(vectors.length);
    for (const text of numbers) expect(JSON.stringify(Number(text))).toBe(text);
  });

  it('covers each way two measures of one value can differ', () => {
    const names = vectors.map((v) => v.name);
    expect(new Set(names).size).toBe(names.length);
    const texts = vectors.flatMap((v) => (typeof v.value === 'string' ? [v.value] : []));
    const some = (test: (text: string) => boolean) => texts.some(test);
    expect(some((t) => /^[\x20-\x7e]+$/.test(t))).toBe(true);
    for (const width of [2, 3, 4]) expect(some((t) => [...t].some((c) => utf8Bytes(c) === width))).toBe(true);
    expect(some((t) => t.length !== eventFieldChars(t))).toBe(true); // surrogate pairs
    expect(some((t) => /\p{M}/u.test(t))).toBe(true); // combining marks
    expect(some((t) => t.normalize('NFC') !== t)).toBe(true); // not composed
    expect(some((t) => t.normalize('NFKC') !== t.normalize('NFC'))).toBe(true); // not folded
    expect(some((t) => t.trim() !== t)).toBe(true); // not trimmed
    expect(some((t) => JSON.stringify(t).length > t.length + 2)).toBe(true); // escaped
    // A non-integer: measured above its JSON.stringify text.
    expect(vectors.some((v) => v.bytes > utf8Bytes(JSON.stringify(v.value)))).toBe(true);
  });

  it('covers each kind of value the server measures', () => {
    // Every value in the table, nested ones included, and the ones inside another value.
    const inner = (value: unknown): unknown[] =>
      value !== null && typeof value === 'object' ? Object.values(value) : [];
    const walk = (value: unknown): unknown[] => [value, ...inner(value).flatMap(walk)];
    const all = vectors.flatMap((v) => walk(v.value));
    const nested = vectors.flatMap((v) => inner(v.value).flatMap(walk));
    const numbers = all.filter((x): x is number => typeof x === 'number');
    const codePoints = all.flatMap((x) => (typeof x === 'string' ? [...x] : [])).map((c) => c.codePointAt(0));
    // An integer counts as written. JSON writes 1e21 and up, and very small numbers, with an
    // exponent, and the server reads each of those as a decimal, a whole one included.
    expect(numbers.some((x) => Number.isInteger(x) && !/e/.test(JSON.stringify(x)))).toBe(true);
    expect(numbers.some((x) => Number.isInteger(x) && /e\+/.test(JSON.stringify(x)))).toBe(true);
    expect(numbers.some((x) => /e-/.test(JSON.stringify(x)))).toBe(true);
    // true, false and null, and a map and a list inside another value.
    for (const literal of [true, false, null]) expect(all).toContain(literal);
    expect(nested.some((x) => x !== null && typeof x === 'object' && !Array.isArray(x))).toBe(true);
    expect(nested.some((x) => Array.isArray(x))).toBe(true);
    // Characters JSON writes as they are: the line and paragraph separators, DEL and a C1
    // control. Escaped, each would count 6 bytes.
    for (const c of [0x2028, 0x2029, 0x7f]) expect(codePoints).toContain(c);
    expect(codePoints.some((c) => c !== undefined && c >= 0x80 && c <= 0x9f)).toBe(true);
  });
});
