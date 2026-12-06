// The event-date checks and calendar arithmetic that both eventDate.ts and
// eventDayWindow.ts use (shared#219). An internal module: eventDate.ts re-exports
// the public names (isEventDate, isEventTimeZone), and no entry exports the rest.
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
export const isEventDate = (value) => {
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
export const canonicalTimeZones = () => {
    const supportedValuesOf = Intl.supportedValuesOf;
    return supportedValuesOf ? supportedValuesOf('timeZone') : null;
};
/**
 * zone.tab names that V8 (Chrome, Edge, Android WebView, Node) reports under
 * ICU's legacy ids: `Intl.supportedValuesOf('timeZone')` lists only the legacy
 * spelling (Asia/Calcutta) and `resolvedOptions().timeZone` echoes it back.
 * The backend accepts only zone.tab names, so without this list a stored
 * `Asia/Kolkata` failed `isEventTimeZone` in Chromium and the event silently
 * ran on UTC days (shore#506). The legacy ids are not listed: each engine says
 * which spelling it uses, so the reverse map is read from it.
 */
export const ENGINE_RENAMED_ZONES = [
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
export const engineZoneId = (timeZone) => {
    try {
        return new Intl.DateTimeFormat('en-US', { timeZone }).resolvedOptions().timeZone;
    }
    catch (_a) {
        return null;
    }
};
/** Canonical IANA region identifier, with UTC as the explicit safe fallback. */
export const isEventTimeZone = (value) => {
    if (typeof value !== 'string' || !value || value !== value.trim())
        return false;
    if (value === 'UTC')
        return true;
    if (!value.includes('/') || /^Etc\/GMT[+-]/.test(value))
        return false;
    // A zone.tab name the engine lists under a legacy id is still canonical.
    if (ENGINE_RENAMED_ZONES.includes(value))
        return engineZoneId(value) !== null;
    const supported = canonicalTimeZones();
    if (supported)
        return supported.includes(value);
    return engineZoneId(value) === value;
};
export const partsOf = (date) => {
    const match = DATE_PATTERN.exec(date);
    if (!match || !isEventDate(date))
        throw new RangeError(`Invalid event date: ${date}`);
    return [Number(match[1]), Number(match[2]), Number(match[3])];
};
export const dateKeyAt = (instantMs, timeZone) => {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts(new Date(instantMs));
    const value = (type) => { var _a, _b; return (_b = (_a = parts.find((part) => part.type === type)) === null || _a === void 0 ? void 0 : _a.value) !== null && _b !== void 0 ? _b : ''; };
    return `${value('year')}-${value('month')}-${value('day')}`;
};
