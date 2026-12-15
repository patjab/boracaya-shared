// The UTC instants an event's local calendar day spans (shared#219). Its own module, so a
// page that formats event dates but never asks for the day's window does not ship the
// zone search. The domain entry and the root export it from here; eventDate.ts does not
// re-export it, so the eventDate module (which the `dist/eventDate` alias is) has no import
// of this one. With that re-export, Rolldown stopped merging the common chunks of an app
// that formats dates up front and calls this only from a lazy route into the app's entry.
import type { EventDayWindow } from './eventDate';
import { dateKeyAt, isEventTimeZone, partsOf } from './eventDateParts';

const addCalendarDays = (date: string, days: number): string => {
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
const startOfEventDateMs = (eventDate: string, eventTimeZone: string): number => {
  if (!isEventTimeZone(eventTimeZone)) {
    throw new RangeError(`Invalid event timezone: ${eventTimeZone}`);
  }
  const [year, month, day] = partsOf(eventDate);
  let low = Date.UTC(year, month - 1, day) - 36 * 60 * 60 * 1000;
  let high = Date.UTC(year, month - 1, day) + 36 * 60 * 60 * 1000;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (dateKeyAt(middle, eventTimeZone) < eventDate) low = middle + 1;
    else high = middle;
  }
  if (dateKeyAt(low, eventTimeZone) !== eventDate) {
    throw new RangeError(`Event date does not exist in timezone: ${eventDate} ${eventTimeZone}`);
  }
  return low;
};

export const eventDayWindow = (
  eventDate: string,
  eventTimeZone: string,
): EventDayWindow => {
  const startsAt = startOfEventDateMs(eventDate, eventTimeZone);
  const nextStartsAt = startOfEventDateMs(addCalendarDays(eventDate, 1), eventTimeZone);
  return {
    startsAtUTC: new Date(startsAt).toISOString(),
    endsAtUTC: new Date(nextStartsAt - 1).toISOString(),
  };
};
