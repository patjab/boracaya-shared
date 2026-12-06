"use strict";
// The Pulse wall's per-event config (cdk#668, decisions cdk#671): lives on
// metadata.pulse. THE canonical contract (shared#97, cdk#1115) — Valet's editor
// writes this document, the guest wall renders it; both UIs previously declared
// their own copies. Polls and the time capsule were cut after founder review
// (cdk#685); a backend payload still carrying those keys is harmless (unknown
// keys are ignored).
Object.defineProperty(exports, "__esModule", { value: true });
exports.PULSE_MODERATION_REFUSAL_CODES = void 0;
/** The moderation lane's refusal codes (cdk#2774), beside the fleet's 403 for a non-member. */
exports.PULSE_MODERATION_REFUSAL_CODES = {
    /** 404: no such post in this event. */
    postNotFound: 'POST_NOT_FOUND',
    /** 400: `hidden` is not a boolean. */
    invalidHidden: 'INVALID_HIDDEN',
    /** 403: the caller's role on the event is below EDITOR. */
    roleRequired: 'ROLE_REQUIRED',
};
