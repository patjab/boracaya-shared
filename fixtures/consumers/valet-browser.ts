import { AdminEventApi } from 'boracaya-shared/api';
import { ApiError, invalidateCache, sendJson } from 'boracaya-shared/client';
import {
  EVENT_FIELD_MAX_CHARS, STYLE_TIERS, eventFieldChars, type AttendanceRemoval,
} from 'boracaya-shared/domain';

/** The input a refusal is about (14.3): ApiError.field, beside its code. */
const refusedField = (error: unknown): string | undefined =>
  error instanceof ApiError ? error.field : undefined;

/** The event name fits the platform's cap (14.4), counted as the server counts it. */
const nameFits = (name: string): boolean => eventFieldChars(name) <= EVENT_FIELD_MAX_CHARS.eventDisplayName;

/** A removal whose notice a send bound held back (14.4): the organizer tells the guest another way. */
const noticeHeldBack = (removal: Pick<AttendanceRemoval, 'notificationStatus' | 'notificationSkipped'>): boolean =>
  removal.notificationStatus === 'failed' && removal.notificationSkipped !== undefined;

export const valetBrowser = {
  eventConfig: AdminEventApi.config('fixture-event'),
  save: sendJson,
  refusedField,
  nameFits,
  noticeHeldBack,
  invalidateCache,
  styleTiers: STYLE_TIERS,
};
