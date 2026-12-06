import { ENGINE_RENAMED_ZONES, canonicalTimeZones, dateKeyAt, engineZoneId, isEventDate, isEventTimeZone, partsOf, } from './eventDateParts.js';
export { isEventDate, isEventTimeZone } from './eventDateParts.js';
export { eventDayWindow } from './eventDayWindow.js';
let legacyZoneIds;
/**
 * The zone.tab spelling of a zone the engine reports under ICU's legacy id
 * (Chromium's `Asia/Calcutta` -> `Asia/Kolkata`); any other value unchanged.
 * Use it on a detected browser zone before offering or saving it.
 */
export const canonicalEventTimeZone = (value) => {
    var _a;
    if (!legacyZoneIds) {
        legacyZoneIds = new Map();
        for (const zone of ENGINE_RENAMED_ZONES) {
            const id = engineZoneId(zone);
            if (id && id !== zone)
                legacyZoneIds.set(id, zone);
        }
    }
    return (_a = legacyZoneIds.get(value)) !== null && _a !== void 0 ? _a : value;
};
/** UTC first, then the engine's zones in their zone.tab spelling, sorted. */
export const supportedEventTimeZones = () => {
    var _a;
    return [
        'UTC',
        ...[...new Set(((_a = canonicalTimeZones()) !== null && _a !== void 0 ? _a : []).map(canonicalEventTimeZone))].sort(),
    ];
};
export const formatEventDate = (eventDate, options = {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
}, locale = 'en-US') => {
    if (!isEventDate(eventDate))
        return null;
    const [year, month, day] = partsOf(eventDate);
    return new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' })
        .format(new Date(Date.UTC(year, month - 1, day, 12)));
};
export const eventDateFromLegacyISO = (legacy) => {
    const candidate = legacy === null || legacy === void 0 ? void 0 : legacy.slice(0, 10);
    return isEventDate(candidate) ? candidate : null;
};
export const eventCalendarWithLegacyFallback = (value) => {
    const eventDate = isEventDate(value.eventDate)
        ? value.eventDate
        : eventDateFromLegacyISO(value.eventDateISOString);
    if (!eventDate)
        return null;
    return {
        eventDate,
        eventTimeZone: isEventTimeZone(value.eventTimeZone) ? value.eventTimeZone : 'UTC',
    };
};
export const eventDateInTimeZone = (instant, timeZone) => {
    if (!isEventTimeZone(timeZone))
        throw new RangeError(`Invalid event timezone: ${timeZone}`);
    return dateKeyAt(instant.getTime(), timeZone);
};
export const compareEventDates = (left, right) => {
    if (!isEventDate(left) || !isEventDate(right))
        throw new RangeError('Invalid event date');
    return left === right ? 0 : left < right ? -1 : 1;
};
export const daysUntilEventDate = (eventDate, eventTimeZone, now = new Date()) => {
    const today = eventDateInTimeZone(now, eventTimeZone);
    const [eventYear, eventMonth, eventDay] = partsOf(eventDate);
    const [todayYear, todayMonth, todayDay] = partsOf(today);
    return Math.round((Date.UTC(eventYear, eventMonth - 1, eventDay)
        - Date.UTC(todayYear, todayMonth - 1, todayDay)) / 86400000);
};
