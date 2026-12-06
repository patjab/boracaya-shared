import { claimIdentity, unlinkIdentity } from 'boracaya-shared/identity';
import { eventDayWindow } from 'boracaya-shared/domain';

/** The lazy route behind `shore-guest-session.ts`: the Google link and the event day's window. */
export const linkRoute = { claimIdentity, unlinkIdentity, eventDayWindow };
