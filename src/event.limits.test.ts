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
    expect(eventFieldBytes(['\u{1F389}'])).toBe(8);
    expect(eventFieldBytes({ rsvp: 'x'.repeat(16384 - 11) })).toBe(16384);
    expect(eventFieldBytes(undefined)).toBe(0);
  });

  it('is importable from boracaya-shared/domain and the root', () => {
    for (const name of ['EVENT_FIELD_ERROR_CODES', 'EVENT_FIELD_MAX_BYTES', 'EVENT_FIELD_MAX_CHARS',
      'MAX_HOTEL_AREA_OPTIONS', 'MAX_HOTEL_AREA_OPTION_BYTES', 'eventFieldBytes', 'eventFieldChars']) {
      expect(domain).toHaveProperty(name);
      expect(root).toHaveProperty(name);
    }
  });
});
