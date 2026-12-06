/** The event field limits the platform enforces on every event write, for the organizer forms. */
import { describe, expect, it } from 'vitest';

import {
  EVENT_FIELD_ERROR_CODES, EVENT_FIELD_MAX_BYTES, EVENT_FIELD_MAX_CHARS, MAX_HOTEL_AREA_OPTIONS,
  MAX_HOTEL_AREA_OPTION_BYTES, eventFieldBytes, eventFieldChars,
} from './event';
import * as domain from './entries/domain';
import * as root from './index';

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
