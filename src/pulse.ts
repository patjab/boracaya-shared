// The Pulse wall's per-event config (cdk#668, decisions cdk#671): lives on
// metadata.pulse. THE canonical contract (shared#97, cdk#1115) — Valet's editor
// writes this document, the guest wall renders it; both UIs previously declared
// their own copies. Polls and the time capsule were cut after founder review
// (cdk#685); a backend payload still carrying those keys is harmless (unknown
// keys are ignored).

export interface PulsePrompt {
    /** Stable id — posts reference it via promptId. */
    id: string;
    /** The prompt question shown on the card / compose chip. */
    label: string;
    /** Placeholder text for the compose field while this prompt is selected. */
    ghost: string;
}

// Asks (cdk#688): guests propose answers (posts carrying askId) and upvote
// each other's (upvotes = the reactions lane keyed by the proposal post id).
export interface PulseAsk {
    id: string;
    question: string;
    /** ISO timestamp; in the past → upvoting disabled and proposing hidden. */
    closesAt?: string;
}

// Challenges (cdk#688): organizer missions guests mark done. A done-mark is a
// reaction on the synthetic target `chal:{challengeId}`.
export interface PulseChallenge {
    id: string;
    title: string;
}

/** Organizer pinned notices, rendered above the feed. */
export interface PulsePin {
    id: string;
    text: string;
}

export interface PulseConfig {
    /** Host close switch (cdk#1050/#1051): JSON `true` = the whole guest write
     *  surface is closed server-side (posts, votes, reactions) and the wall is
     *  view-only. Absent/anything-else = open (the server checks `is True`). */
    responsesClosed?: boolean;
    /** Guest-facing title (the tab label stays the page config's displayName). */
    title: string;
    /** Compose submit label, e.g. "Post" / "Add to the wall". */
    postVerb: string;
    /** Reaction glyph for post chips; null hides reactions entirely. */
    reactionEmoji: string | null;
    prompts: PulsePrompt[];
    pins: PulsePin[];
    /** Propose-and-upvote asks (cdk#688). Absent = the module is off. */
    asks?: PulseAsk[];
    /** One-tap missions (cdk#688). Absent = the module is off. */
    challenges?: PulseChallenge[];
}

/** One post on the wall as GET /events/{eventId}/pulse and /wishes serve it. */
export interface PulsePost {
    id: string;
    /** The name the post is published under (server-stamped from the guest's row). */
    author: string;
    /** An opaque per-guest key, stable within the event (a tint, never an identity). */
    authorHandle: string;
    content: string;
    timestamp: string;
    group: string | null;
    promptId?: string;
    askId?: string;
    reactionCount?: number;
    /** The author signed themselves up on an open event: their name is unverified. Absent on
     *  posts by invited guests (cdk#2803). Show a neutral label, never host styling. */
    selfRegistered?: true;
}

/** Who wrote a post, on the organizer's moderation read only (cdk#2774). */
export interface PulseAuthorRow {
    userId: string;
    /** False when the guest row is gone (removed or merged away). */
    onRoster: boolean;
    /** The host-set "First Last", or null when the row has none (an open-event sign-up). */
    rosterName: string | null;
    /** The name the guest chose, or null. */
    preferredName: string | null;
}

/** A post as the organizer's moderation read and the hide write answer it (cdk#2774). */
export interface PulseModerationPost extends PulsePost {
    hidden: boolean;
    hiddenAt: string | null;
    /** The organizer's account key (`ACCT#<email>`) who hid it. */
    hiddenBy: string | null;
    /** Null for a legacy row that names no author. */
    authorRow: PulseAuthorRow | null;
}

/** GET AdminEventApi.pulseModeration: newest first, hidden posts included. */
export interface PulseModerationPage {
    posts: PulseModerationPost[];
    nextCursor: string | null;
}

/** PATCH AdminEventApi.pulsePost body. */
export interface PulsePostModerationRequest {
    hidden: boolean;
}

/** The moderation lane's refusal codes (cdk#2774), beside the fleet's 403 for a non-member. */
export const PULSE_MODERATION_REFUSAL_CODES = {
    /** 404: no such post in this event. */
    postNotFound: 'POST_NOT_FOUND',
    /** 400: `hidden` is not a boolean. */
    invalidHidden: 'INVALID_HIDDEN',
    /** 403: the caller's role on the event is below EDITOR. */
    roleRequired: 'ROLE_REQUIRED',
} as const;

export type PulseModerationRefusalCode =
    typeof PULSE_MODERATION_REFUSAL_CODES[keyof typeof PULSE_MODERATION_REFUSAL_CODES];
