"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.dateKeyAt = exports.partsOf = exports.isEventTimeZone = exports.engineZoneId = exports.ENGINE_RENAMED_ZONES = exports.canonicalTimeZones = exports.isEventDate = void 0;
// The event-date checks and calendar arithmetic that both eventDate.ts and
// eventDayWindow.ts use (shared#219). An internal module: eventDate.ts re-exports
// the public names (isEventDate, isEventTimeZone), and no entry exports the rest.
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const isEventDate = (value) => {
    if (typeof value !== 'string')
        return false;
    const match = DATE_PATTERN.exec(value);
    if (!match)
        return false;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const utc = new Date(Date.UTC(year, month - 1, day));
    return utc.getUTCFullYear() === year
        && utc.getUTCMonth() === month - 1
        && utc.getUTCDate() === day;
};
exports.isEventDate = isEventDate;
const canonicalTimeZones = () => {
    const supportedValuesOf = Intl.supportedValuesOf;
    return supportedValuesOf ? supportedValuesOf('timeZone') : null;
};
exports.canonicalTimeZones = canonicalTimeZones;
/**
 * zone.tab names that V8 (Chrome, Edge, Android WebView, Node) reports under
 * ICU's legacy ids: `Intl.supportedValuesOf('timeZone')` lists only the legacy
 * spelling (Asia/Calcutta) and `resolvedOptions().timeZone` echoes it back.
 * The backend accepts only zone.tab names, so without this list a stored
 * `Asia/Kolkata` failed `isEventTimeZone` in Chromium and the event silently
 * ran on UTC days (shore#506). The legacy ids are not listed: each engine says
 * which spelling it uses, so the reverse map is read from it.
 */
exports.ENGINE_RENAMED_ZONES = [
    'Africa/Asmara',
    'America/Argentina/Buenos_Aires',
    'America/Argentina/Catamarca',
    'America/Argentina/Cordoba',
    'America/Argentina/Jujuy',
    'America/Argentina/Mendoza',
    'America/Atikokan',
    'America/Indiana/Indianapolis',
    'America/Kentucky/Louisville',
    'America/Nuuk',
    'Asia/Ho_Chi_Minh',
    'Asia/Kathmandu',
    'Asia/Kolkata',
    'Asia/Yangon',
    'Atlantic/Faroe',
    'Europe/Kyiv',
    'Pacific/Chuuk',
    'Pacific/Kanton',
    'Pacific/Pohnpei',
];
/** The engine's own spelling of a zone, or null when it cannot format it. */
const engineZoneId = (timeZone) => {
    try {
        return new Intl.DateTimeFormat('en-US', { timeZone }).resolvedOptions().timeZone;
    }
    catch (_a) {
        return null;
    }
};
exports.engineZoneId = engineZoneId;
/** Canonical IANA region identifier, with UTC as the explicit safe fallback. */
const isEventTimeZone = (value) => {
    if (typeof value !== 'string' || !value || value !== value.trim())
        return false;
    if (value === 'UTC')
        return true;
    if (!value.includes('/') || /^Etc\/GMT[+-]/.test(value))
        return false;
    // A zone.tab name the engine lists under a legacy id is still canonical.
    if (exports.ENGINE_RENAMED_ZONES.includes(value))
        return (0, exports.engineZoneId)(value) !== null;
    const supported = (0, exports.canonicalTimeZones)();
    if (supported)
        return supported.includes(value);
    return (0, exports.engineZoneId)(value) === value;
};
exports.isEventTimeZone = isEventTimeZone;
const partsOf = (date) => {
    const match = DATE_PATTERN.exec(date);
    if (!match || !(0, exports.isEventDate)(date))
        throw new RangeError(`Invalid event date: ${date}`);
    return [Number(match[1]), Number(match[2]), Number(match[3])];
};
exports.partsOf = partsOf;
const dateKeyAt = (instantMs, timeZone) => {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts(new Date(instantMs));
    const value = (type) => { var _a, _b; return (_b = (_a = parts.find((part) => part.type === type)) === null || _a === void 0 ? void 0 : _a.value) !== null && _b !== void 0 ? _b : ''; };
    return `${value('year')}-${value('month')}-${value('day')}`;
};
exports.dateKeyAt = dateKeyAt;
