import { dateKeyAt, isEventTimeZone, partsOf } from './eventDateParts.js';
const addCalendarDays = (date, days) => {
    const [year, month, day] = partsOf(date);
    const next = new Date(Date.UTC(year, month - 1, day + days));
    return [
        String(next.getUTCFullYear()).padStart(4, '0'),
        String(next.getUTCMonth() + 1).padStart(2, '0'),
        String(next.getUTCDate()).padStart(2, '0'),
    ].join('-');
};
/**
 * Earliest actual instant whose local calendar date is `eventDate`. Binary
 * search avoids assuming a fixed offset, a 24-hour day, or even that local
 * midnight exists on a timezone-transition date.
 */
const startOfEventDateMs = (eventDate, eventTimeZone) => {
    if (!isEventTimeZone(eventTimeZone)) {
        throw new RangeError(`Invalid event timezone: ${eventTimeZone}`);
    }
    const [year, month, day] = partsOf(eventDate);
    let low = Date.UTC(year, month - 1, day) - 36 * 60 * 60 * 1000;
    let high = Date.UTC(year, month - 1, day) + 36 * 60 * 60 * 1000;
    while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (dateKeyAt(middle, eventTimeZone) < eventDate)
            low = middle + 1;
        else
            high = middle;
    }
    if (dateKeyAt(low, eventTimeZone) !== eventDate) {
        throw new RangeError(`Event date does not exist in timezone: ${eventDate} ${eventTimeZone}`);
    }
    return low;
};
export const eventDayWindow = (eventDate, eventTimeZone) => {
    const startsAt = startOfEventDateMs(eventDate, eventTimeZone);
    const nextStartsAt = startOfEventDateMs(addCalendarDays(eventDate, 1), eventTimeZone);
    return {
        startsAtUTC: new Date(startsAt).toISOString(),
        endsAtUTC: new Date(nextStartsAt - 1).toISOString(),
    };
};
