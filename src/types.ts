export interface Companion {
    name: string;
    allergies: string;
}

/**
 * One entry of the OPTIONAL `hotelAreaOptions` event-metadata list (cdk#528):
 * the room-block (PRECHECKIN) stage's area picker choices. Most events carry
 * no list at all — hotels are a per-event opt-in, not a platform assumption;
 * this only types an entry when the organizer configured the feature.
 */
export interface HotelAreaOption {
    id: string;
    displayName: string;
}

/**
 * The guest's own RSVP record (the reservations-api rsvp lane) — THE canonical
 * contract (shared#97, cdk#1115; the guest app previously declared its own copy
 * and inlined Companion's shape). Valet's roster types are PROJECTIONS of this
 * plus identity — related on purpose, not duplicates.
 */
export interface RSVPRecord {
    name: string;
    // First/last captured from the invitation + RSVP form (#53). `name` is kept
    // as the combined "First Last" for existing consumers.
    firstName?: string;
    lastName?: string;
    email: string;
    isAttending: boolean;
    hasFoodRestrictions: boolean;
    foodRestrictionsText?: string;
    companions?: Companion[];
}

export type RemovalNotificationStatus = 'queued' | 'sent' | 'failed';

/**
 * The bound that held a removal's notice back, beside `notificationStatus: 'failed'`:
 * `'send-cap'` is the notifier's per-event or per-recipient send window, `'send-budget'`
 * the organizer's daily recipient budget (the removal was still applied). Either way no
 * notice went out, so the organizer can tell the guest another way.
 */
export type RemovalNotificationSkip = 'send-cap' | 'send-budget';

/** Latest organizer attendance-removal marker exposed on the admin roster. */
export interface AttendanceRemoval {
    removalId: string;
    removedAt: string;
    removedByAccountId: string;
    reason?: string;
    removedPartySize: number;
    removedCompanions?: string[];
    notificationStatus: RemovalNotificationStatus;
    /**
     * Why no notice was sent, when a bound held it back (always with `notificationStatus:
     * 'failed'`). Absent otherwise, and from a server that does not record it.
     */
    notificationSkipped?: RemovalNotificationSkip;
    /** True when this removal also barred the guest from replying yes again (cdk#2773). */
    block?: boolean;
}

export interface AttendanceRemovalRequest {
    userId: string;
    scope: 'party' | 'companions';
    companionNames?: string[];
    reason?: string;
    idempotencyKey: string;
    /**
     * cdk#2773: also bar the guest from replying yes again until the host lifts it.
     * Only with `scope: 'party'` (400 BLOCK_REQUIRES_PARTY_SCOPE otherwise; a non-boolean
     * is 400 INVALID_REMOVAL_BLOCK). Lift with the admin RSVP PATCH
     * `{userId, attendanceBlocked: false}`; `attendanceBlocked: true` there sets it.
     */
    block?: boolean;
}

/**
 * A host's bar on a guest replying yes again (cdk#2773), on the admin roster entry as
 * `attendanceBlocked`. `removalId` is present when a removal set it, absent when the
 * host set it through the RSVP PATCH. A decline or a detail edit still saves.
 */
export interface AttendanceBlock {
    at: string;
    by: string;
    removalId?: string;
}

/**
 * One page of the admin roster, `GET /events/{eventId}/roster` (cdk#2772). Pages are
 * bounded by size; follow `nextCursor` (AdminEventApi.rosterPage) until it is null.
 * Items are sorted by name within a page. `Item` is the consumer's own entry type.
 */
export interface RosterPage<Item = Record<string, unknown>> {
    preset: string;
    capacity: AttendanceCapacity;
    items: Item[];
    nextCursor: string | null;
}

/**
 * The roster read without `?page=1` or `?cursor=` answers the whole roster when it fits one
 * page; a larger one is refused with 413 and this code (body `{code, message}`). Read it with
 * AdminEventApi.rosterPage instead.
 */
export const ROSTER_TOO_LARGE_CODE = 'ROSTER_TOO_LARGE' as const;

/**
 * Stable codes on guest-lane refusals (each body also carries a `message`):
 * - attendanceRequired (403): on an open event, only a guest whose reply is yes may post,
 *   vote, react, upload or add a wish (cdk#2801).
 * - attendanceBlocked: the host barred this guest from replying yes again (cdk#2773). A 422 on
 *   the RSVP save and RSVP-step lanes, a 403 on the wall, vote, upload and wish lanes.
 * - signupsPaused (403): the open event is not taking new sign-ups right now (cdk#2773).
 * - answerRequired / answerInvalid (400, with `field`): a yes reply left a required RSVP
 *   question unanswered, or answered one outside its options or type (cdk#2826).
 * - answerNotStorable (400, with `field`): an answer too long or too large to store.
 * - repliesClosed (422): replies for this event are closed.
 * - nameIsEventName (400): the name given on a reply is the event's own name (compared ignoring
 *   case, spacing and character width); reply under another name (cdk#2803).
 */
export const GUEST_REPLY_REFUSAL_CODES = {
    attendanceRequired: 'ATTENDANCE_REQUIRED',
    attendanceBlocked: 'ATTENDANCE_BLOCKED',
    signupsPaused: 'SIGNUPS_PAUSED',
    answerRequired: 'ANSWER_REQUIRED',
    answerInvalid: 'ANSWER_INVALID',
    answerNotStorable: 'ANSWER_NOT_STORABLE',
    repliesClosed: 'RSVP_CLOSED',
    nameIsEventName: 'NAME_IS_EVENT_NAME',
} as const;

export type GuestReplyRefusalCode =
    typeof GUEST_REPLY_REFUSAL_CODES[keyof typeof GUEST_REPLY_REFUSAL_CODES];

/** Admin roster capacity snapshot. Version changes on every RSVP delta or limit edit. */
export interface AttendanceCapacity {
    attendeeCount: number;
    maxAttendees?: number;
    capacityVersion: number;
}
