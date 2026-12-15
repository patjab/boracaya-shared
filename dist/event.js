"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.eventFieldBytes = exports.eventFieldChars = exports.MAX_HOTEL_AREA_OPTION_BYTES = exports.MAX_HOTEL_AREA_OPTIONS = exports.EVENT_FIELD_MAX_BYTES = exports.EVENT_FIELD_MAX_CHARS = exports.EVENT_FIELD_ERROR_CODES = exports.EVENT_CONFIG_WRITE_ERROR_CODES = void 0;
/** Stable backend codes for field-ownership refusals. */
exports.EVENT_CONFIG_WRITE_ERROR_CODES = {
    unknownField: 'UNKNOWN_EVENT_FIELD',
    mixedOwners: 'MIXED_EVENT_FIELD_OWNERS',
    protectedField: 'PROTECTED_EVENT_FIELD',
};
/**
 * Stable backend codes for an event field whose VALUE breaks its rule: a 400
 * from `POST /events` and every PATCH lane, before anything is written. The
 * message names the field; the limits below are the rules.
 */
exports.EVENT_FIELD_ERROR_CODES = {
    notText: 'EVENT_FIELD_NOT_TEXT',
    tooLong: 'EVENT_FIELD_TOO_LONG',
    tooLarge: 'EVENT_FIELD_TOO_LARGE',
    controlCharacters: 'EVENT_FIELD_CONTROL_CHARACTERS',
};
/**
 * The most characters each text field of the event may hold, counted as stored
 * (whitespace included) in Unicode code points: measure with
 * {@link eventFieldChars}, not `.length`, which counts an emoji twice. Over it
 * the write answers `EVENT_FIELD_TOO_LONG`. `eventDisplayName` must also be one
 * line: a control character anywhere in it (a line break, a tab) answers
 * `EVENT_FIELD_CONTROL_CHARACTERS`. `null` clears a field and is always allowed.
 */
exports.EVENT_FIELD_MAX_CHARS = {
    eventDisplayName: 120,
    tagline: 500,
    theme: 100,
    heroImageUrl: 2048,
    finishedEventImageUrl: 2048,
    blockHotelName: 200,
    blockHotelArea: 200,
    extraAttendanceLabel: 200,
};
/**
 * The largest each structured field of the event may be, in UTF-8 bytes of its
 * compact JSON as the server stores it (a non-integer number as a quoted
 * decimal): measure with {@link eventFieldBytes}. Over it the write answers
 * `EVENT_FIELD_TOO_LARGE`.
 */
exports.EVENT_FIELD_MAX_BYTES = {
    vocabulary: 16 * 1024,
    style: 16 * 1024,
    pulse: 32 * 1024,
};
/**
 * `hotelAreaOptions`: at most this many entries, each at most
 * {@link MAX_HOTEL_AREA_OPTION_BYTES} by {@link eventFieldBytes}; over either,
 * `EVENT_FIELD_TOO_LARGE`.
 */
exports.MAX_HOTEL_AREA_OPTIONS = 50;
exports.MAX_HOTEL_AREA_OPTION_BYTES = 512;
/**
 * A text field's length as the event field rules count it: Unicode code points
 * of the text as sent. Nothing is trimmed or normalized, so a combining mark is a
 * character of its own and an emoji past U+FFFF is one. `src/eventFieldVectors.json`
 * pins this count against the platform's (see {@link eventFieldBytes}).
 */
const eventFieldChars = (text) => {
    let n = 0;
    for (const _ of text)
        n += 1;
    return n;
};
exports.eventFieldChars = eventFieldChars;
/**
 * A structured field's size as the event field rules measure it: the UTF-8
 * bytes of its compact JSON as the server stores it. The event writes read a
 * non-integer number (one JSON writes with `.`, `e` or `E`: 0.5, 1e+21) as a
 * decimal and measure it as a quoted string, so each such number counts 2 bytes
 * more than in `JSON.stringify`'s text; integers count as written.
 *
 * `src/eventFieldVectors.json`, which ships in the package, is the table this
 * package is tested against, there for the platform's event-write tests to read
 * as well: a list of `{ name, value, bytes, chars? }`, where `bytes` is this
 * measure of `value` and `chars`, on a text value only, is its
 * {@link eventFieldChars} count. A reader parses a non-integer in it as a
 * decimal, as the event writes do. Like `src/scrubVectors.json` it has no
 * `exports` entry, so it is read by path: `src/eventFieldVectors.json` in the
 * folder of `require.resolve('boracaya-shared/package.json')`.
 */
const eventFieldBytes = (value) => {
    var _a, _b;
    let quotedNumbers = 0;
    const json = (_a = JSON.stringify(value, (_key, v) => {
        if (typeof v === 'number' && Number.isFinite(v) && /[.eE]/.test(String(v)))
            quotedNumbers += 1;
        return v;
    })) !== null && _a !== void 0 ? _a : '';
    let n = 2 * quotedNumbers;
    for (const ch of json) {
        const c = (_b = ch.codePointAt(0)) !== null && _b !== void 0 ? _b : 0;
        n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
    }
    return n;
};
exports.eventFieldBytes = eventFieldBytes;
