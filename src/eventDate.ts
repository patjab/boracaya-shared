/** A local event calendar fact. It is not an instant and has no start time. */
export interface EventCalendar {
  eventDate: string;
  eventTimeZone: string;
}

export interface EventDayWindow {
  startsAtUTC: string;
  endsAtUTC: string;
}

import {
  ENGINE_RENAMED_ZONES, canonicalTimeZones, dateKeyAt, engineZoneId, isEventDate, isEventTimeZone, partsOf,
} from './eventDateParts';

export { isEventDate, isEventTimeZone } from './eventDateParts';
export { eventDayWindow } from './eventDayWindow';

let legacyZoneIds: Map<string, string> | undefined;

/**
 * The zone.tab spelling of a zone the engine reports under ICU's legacy id
 * (Chromium's `Asia/Calcutta` -> `Asia/Kolkata`); any other value unchanged.
 * Use it on a detected browser zone before offering or saving it.
 */
export const canonicalEventTimeZone = (value: string): string => {
  if (!legacyZoneIds) {
    legacyZoneIds = new Map();
    for (const zone of ENGINE_RENAMED_ZONES) {
      const id = engineZoneId(zone);
      if (id && id !== zone) legacyZoneIds.set(id, zone);
    }
  }
  return legacyZoneIds.get(value) ?? value;
};

/** UTC first, then the engine's zones in their zone.tab spelling, sorted. */
export const supportedEventTimeZones = (): string[] => [
  'UTC',
  ...[...new Set((canonicalTimeZones() ?? []).map(canonicalEventTimeZone))].sort(),
];

export const formatEventDate = (
  eventDate: string,
  options: Intl.DateTimeFormatOptions = {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  },
  locale: string | undefined = 'en-US',
): string | null => {
  if (!isEventDate(eventDate)) return null;
  const [year, month, day] = partsOf(eventDate);
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' })
    .format(new Date(Date.UTC(year, month - 1, day, 12)));
};

export const eventDateFromLegacyISO = (legacy?: string): string | null => {
  const candidate = legacy?.slice(0, 10);
  return isEventDate(candidate) ? candidate : null;
};

export const eventCalendarWithLegacyFallback = (
  value: Partial<EventCalendar> & { eventDateISOString?: string },
): EventCalendar | null => {
  const eventDate = isEventDate(value.eventDate)
    ? value.eventDate
    : eventDateFromLegacyISO(value.eventDateISOString);
  if (!eventDate) return null;
  return {
    eventDate,
    eventTimeZone: isEventTimeZone(value.eventTimeZone) ? value.eventTimeZone : 'UTC',
  };
};

export const eventDateInTimeZone = (instant: Date, timeZone: string): string => {
  if (!isEventTimeZone(timeZone)) throw new RangeError(`Invalid event timezone: ${timeZone}`);
  return dateKeyAt(instant.getTime(), timeZone);
};

export const compareEventDates = (left: string, right: string): -1 | 0 | 1 => {
  if (!isEventDate(left) || !isEventDate(right)) throw new RangeError('Invalid event date');
  return left === right ? 0 : left < right ? -1 : 1;
};

export const daysUntilEventDate = (
  eventDate: string,
  eventTimeZone: string,
  now: Date = new Date(),
): number => {
  const today = eventDateInTimeZone(now, eventTimeZone);
  const [eventYear, eventMonth, eventDay] = partsOf(eventDate);
  const [todayYear, todayMonth, todayDay] = partsOf(today);
  return Math.round((
    Date.UTC(eventYear, eventMonth - 1, eventDay)
    - Date.UTC(todayYear, todayMonth - 1, todayDay)
  ) / 86_400_000);
};
