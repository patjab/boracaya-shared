"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.GUEST_REPLY_REFUSAL_CODES = exports.ROSTER_TOO_LARGE_CODE = void 0;
/**
 * The roster read without `?page=1` or `?cursor=` answers the whole roster when it fits one
 * page; a larger one is refused with 413 and this code (body `{code, message}`). Read it with
 * AdminEventApi.rosterPage instead.
 */
exports.ROSTER_TOO_LARGE_CODE = 'ROSTER_TOO_LARGE';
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
exports.GUEST_REPLY_REFUSAL_CODES = {
    attendanceRequired: 'ATTENDANCE_REQUIRED',
    attendanceBlocked: 'ATTENDANCE_BLOCKED',
    signupsPaused: 'SIGNUPS_PAUSED',
    answerRequired: 'ANSWER_REQUIRED',
    answerInvalid: 'ANSWER_INVALID',
    answerNotStorable: 'ANSWER_NOT_STORABLE',
    repliesClosed: 'RSVP_CLOSED',
    nameIsEventName: 'NAME_IS_EVENT_NAME',
};
