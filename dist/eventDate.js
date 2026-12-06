"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.daysUntilEventDate = exports.compareEventDates = exports.eventDateInTimeZone = exports.eventCalendarWithLegacyFallback = exports.eventDateFromLegacyISO = exports.formatEventDate = exports.supportedEventTimeZones = exports.canonicalEventTimeZone = exports.eventDayWindow = exports.isEventTimeZone = exports.isEventDate = void 0;
const eventDateParts_1 = require("./eventDateParts");
var eventDateParts_2 = require("./eventDateParts");
Object.defineProperty(exports, "isEventDate", { enumerable: true, get: function () { return eventDateParts_2.isEventDate; } });
Object.defineProperty(exports, "isEventTimeZone", { enumerable: true, get: function () { return eventDateParts_2.isEventTimeZone; } });
var eventDayWindow_1 = require("./eventDayWindow");
Object.defineProperty(exports, "eventDayWindow", { enumerable: true, get: function () { return eventDayWindow_1.eventDayWindow; } });
let legacyZoneIds;
/**
 * The zone.tab spelling of a zone the engine reports under ICU's legacy id
 * (Chromium's `Asia/Calcutta` -> `Asia/Kolkata`); any other value unchanged.
 * Use it on a detected browser zone before offering or saving it.
 */
const canonicalEventTimeZone = (value) => {
    var _a;
    if (!legacyZoneIds) {
        legacyZoneIds = new Map();
        for (const zone of eventDateParts_1.ENGINE_RENAMED_ZONES) {
            const id = (0, eventDateParts_1.engineZoneId)(zone);
            if (id && id !== zone)
                legacyZoneIds.set(id, zone);
        }
    }
    return (_a = legacyZoneIds.get(value)) !== null && _a !== void 0 ? _a : value;
};
exports.canonicalEventTimeZone = canonicalEventTimeZone;
/** UTC first, then the engine's zones in their zone.tab spelling, sorted. */
const supportedEventTimeZones = () => {
    var _a;
    return [
        'UTC',
        ...[...new Set(((_a = (0, eventDateParts_1.canonicalTimeZones)()) !== null && _a !== void 0 ? _a : []).map(exports.canonicalEventTimeZone))].sort(),
    ];
};
exports.supportedEventTimeZones = supportedEventTimeZones;
const formatEventDate = (eventDate, options = {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
}, locale = 'en-US') => {
    if (!(0, eventDateParts_1.isEventDate)(eventDate))
        return null;
    const [year, month, day] = (0, eventDateParts_1.partsOf)(eventDate);
    return new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' })
        .format(new Date(Date.UTC(year, month - 1, day, 12)));
};
exports.formatEventDate = formatEventDate;
const eventDateFromLegacyISO = (legacy) => {
    const candidate = legacy === null || legacy === void 0 ? void 0 : legacy.slice(0, 10);
    return (0, eventDateParts_1.isEventDate)(candidate) ? candidate : null;
};
exports.eventDateFromLegacyISO = eventDateFromLegacyISO;
const eventCalendarWithLegacyFallback = (value) => {
    const eventDate = (0, eventDateParts_1.isEventDate)(value.eventDate)
        ? value.eventDate
        : (0, exports.eventDateFromLegacyISO)(value.eventDateISOString);
    if (!eventDate)
        return null;
    return {
        eventDate,
        eventTimeZone: (0, eventDateParts_1.isEventTimeZone)(value.eventTimeZone) ? value.eventTimeZone : 'UTC',
    };
};
exports.eventCalendarWithLegacyFallback = eventCalendarWithLegacyFallback;
const eventDateInTimeZone = (instant, timeZone) => {
    if (!(0, eventDateParts_1.isEventTimeZone)(timeZone))
        throw new RangeError(`Invalid event timezone: ${timeZone}`);
    return (0, eventDateParts_1.dateKeyAt)(instant.getTime(), timeZone);
};
exports.eventDateInTimeZone = eventDateInTimeZone;
const compareEventDates = (left, right) => {
    if (!(0, eventDateParts_1.isEventDate)(left) || !(0, eventDateParts_1.isEventDate)(right))
        throw new RangeError('Invalid event date');
    return left === right ? 0 : left < right ? -1 : 1;
};
exports.compareEventDates = compareEventDates;
const daysUntilEventDate = (eventDate, eventTimeZone, now = new Date()) => {
    const today = (0, exports.eventDateInTimeZone)(now, eventTimeZone);
    const [eventYear, eventMonth, eventDay] = (0, eventDateParts_1.partsOf)(eventDate);
    const [todayYear, todayMonth, todayDay] = (0, eventDateParts_1.partsOf)(today);
    return Math.round((Date.UTC(eventYear, eventMonth - 1, eventDay)
        - Date.UTC(todayYear, todayMonth - 1, todayDay)) / 86400000);
};
exports.daysUntilEventDate = daysUntilEventDate;
