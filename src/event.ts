/**
 * The event-config document, as the UIs consume it (cdk#1116; founder call
 * 2026-07-19: UI-side contract only — the Lambdas adopt these declarations at a
 * later cdk repin, #1085). Both UIs previously hand-modeled projections of this
 * same server document (Valet's EventMetadata, Shore's DynamicAppContext
 * metadata) and drift was silent until a guest page misrendered what Valet
 * saved.
 *
 * Shape: a shared CORE (fields both the admin read `GET /events/{id}` and the
 * public read `GET /events/{id}/config` carry) plus per-lane variants — honest
 * about the real difference: the public read sanitizes (shell/style arrive
 * UNTRUSTED and the guest app re-validates), while the admin read carries
 * admin-only sections (the communicate lane and capacity).
 */
import type { HotelAreaOption } from './types';
import type { StageDefinition } from './stages';
import type { PulseConfig } from './pulse';
import type { ShellKey, StyleConfig } from './shells';
import type { EventCalendar } from './eventDate';

/** The guest pipeline preset (cdk#466/#574). Absent = 'exclusivus' — the
 *  platform-wide grandfather rule for pre-preset events. */
export type EventPreset = 'exclusivus' | 'inclusivus';
export type CapacityStatus = 'available' | 'full';

/** Hero image height presets (cdk#1055/#1056). */
export type HeroHeight = 'full' | 'standard' | 'compact';

/** A named moments album (cdk#790 A3 / #973): Candids is implicit — these are
 *  the host-created extras. kind: 'curated' = hosts only (absent default),
 *  'open' = guests may upload into it from the gallery. */
export interface EventAlbum {
  albumId: string;
  name: string;
  kind?: 'curated' | 'open';
}

/**
 * Fields BOTH lanes carry on the config document. Everything here is event
 * config, never code literals (cdk#390); all optional — a missing field
 * renders a neutral fallback (guest) or an empty editor (Valet).
 */
export interface EventConfigCore extends EventCalendar {
  /** Temporary read-compatibility field during migration. */
  eventDateISOString?: string;
  /** Optional (cdk#488): events minted before create-time seeding lack it.
   *  Absent must read as "reservations open" — never compare undefined. */
  daysBeforeEventLastDayToBook?: number;
  /** Legacy theme regime — superseded by `style` where present. */
  theme?: string;
  /** Canonical event display name (cdk#913). */
  eventDisplayName?: string;
  tagline?: string;
  heroImageUrl?: string;
  heroHeight?: HeroHeight;
  finishedEventImageUrl?: string;
  /** Guest groups (cdk#393/#824): labels ARE the stored post values;
   *  absent/empty hides the whole feature. */
  guestGroups?: string[];
  /** Room-block hotel (cdk#391): check-in defaults room-block guests to it
   *  only when BOTH fields are set. */
  blockHotelName?: string;
  blockHotelArea?: string;
  /** Optional per-event attendance question (cdk#392): presence enables it;
   *  the label is the only place its name lives. */
  extraAttendanceLabel?: string;
  /** Check-in area options (cdk#412): absent/empty → free-text area input. */
  hotelAreaOptions?: HotelAreaOption[];
  preset?: EventPreset;
  /** The event's custom stages (cdk#466/#513). ABSENT = pipeline not adopted
   *  (legacy pages config authoritative); EMPTY = no custom stages. */
  stages?: StageDefinition[];
  /** Pulse config (cdk#668/#671). Absent = the feature is off / not yet
   *  configured — the page row can land before the config does. */
  pulse?: PulseConfig;
  /** Named moments albums. The guest gallery reads this defensively. */
  albums?: EventAlbum[];
}

/**
 * The ADMIN lane's metadata (valet-api `GET /events/{id}` / the config PATCH
 * document): the core plus admin-typed identity/style and the communicate and
 * capacity sections. Valet's editor carries unknown fields through unchanged so a PATCH
 * never drops event settings it doesn't know about.
 */
export interface AdminEventMetadata extends EventConfigCore {
  shell?: ShellKey;
  style?: StyleConfig;
  /** Per-event guest-site copy (cdk#776 D26): sparse map — absent keys fall
   *  back to the guest engine's generic defaults. */
  vocabulary?: Record<string, string>;
  // Communicate lane — admin-only; never part of public event config.
  notificationsEmail?: string;
  replyToEmail?: string;
  /** Internal accepted-person counter and optional RSVP ceiling (#129).
   * These are admin-only; the public projection exposes CapacityStatus only. */
  maxAttendees?: number;
  attendeeCount: number;
  capacityVersion?: number;
  /**
   * An open event's switch for new sign-ups (cdk#2773): `true` pauses them,
   * so the public `POST /rsvp/open` refuses with `SIGNUPS_PAUSED`. Absent,
   * `false` and `null` mean sign-ups are taken. Written through the configure
   * PATCH (`EventConfigureFields`); the public config carries the same field.
   */
  openSignupsPaused?: boolean | null;
}

/**
 * Typed write ownership for the flat event document (shared#133).
 *
 * Each request type is intentionally a Pick<> over AdminEventMetadata: a Valet
 * writer cannot add a field owned by another lane without a compile failure.
 * Dedicated stage/group/page/image/platform routes stay outside these types.
 */
export type EventBrandingFields = Pick<AdminEventMetadata,
  'eventDisplayName' | 'tagline' | 'eventDate' | 'eventTimeZone' | 'eventDateISOString' |
  'heroImageUrl' | 'heroHeight' | 'finishedEventImageUrl' |
  'vocabulary'>;

export type EventDesignFields = Pick<AdminEventMetadata, 'shell' | 'style'>;

export type EventConfigureFields = Pick<AdminEventMetadata,
  'daysBeforeEventLastDayToBook' | 'theme' | 'blockHotelName' |
  'blockHotelArea' | 'extraAttendanceLabel' | 'hotelAreaOptions' | 'openSignupsPaused'>;

/**
 * The pulse lane's WRITE shape (boracaya-valet#599, decision valet#612,
 * cdk#1458): an explicit `null` is the off switch — the server issues a
 * DynamoDB REMOVE of `metadata.pulse`, so the key is ABSENT afterwards
 * (what every reader already treats as "off"; a stored null never exists).
 * The READ shape (`AdminEventMetadata.pulse`) stays `PulseConfig | undefined`.
 * Idempotent: a second null is a no-op 200. `{}` is a SET, not the off switch.
 */
export type EventPulseFields = { pulse?: PulseConfig | null };
export type EventAlbumsFields = Pick<AdminEventMetadata, 'albums'>;
export type EventEmailSettingsFields = Pick<AdminEventMetadata,
  'notificationsEmail' | 'replyToEmail'>;

export interface EventMetadataPatch<T> {
  metadata: T;
}

export type EventBrandingPatch = EventMetadataPatch<EventBrandingFields>;
export type EventDesignPatch = EventMetadataPatch<EventDesignFields>;
export type EventConfigurePatch = EventMetadataPatch<EventConfigureFields>;
export type EventPulsePatch = EventMetadataPatch<EventPulseFields>;
export type EventAlbumsPatch = EventMetadataPatch<EventAlbumsFields>;
export type EventEmailSettingsPatch = EventMetadataPatch<EventEmailSettingsFields>;

/** Stable backend codes for field-ownership refusals. */
export const EVENT_CONFIG_WRITE_ERROR_CODES = {
  unknownField: 'UNKNOWN_EVENT_FIELD',
  mixedOwners: 'MIXED_EVENT_FIELD_OWNERS',
  protectedField: 'PROTECTED_EVENT_FIELD',
} as const;

export type EventConfigWriteErrorCode =
  typeof EVENT_CONFIG_WRITE_ERROR_CODES[keyof typeof EVENT_CONFIG_WRITE_ERROR_CODES];

/**
 * Stable backend codes for an event field whose VALUE breaks its rule: a 400
 * from `POST /events` and every PATCH lane, before anything is written. The
 * message names the field; the limits below are the rules.
 */
export const EVENT_FIELD_ERROR_CODES = {
  notText: 'EVENT_FIELD_NOT_TEXT',
  tooLong: 'EVENT_FIELD_TOO_LONG',
  tooLarge: 'EVENT_FIELD_TOO_LARGE',
  controlCharacters: 'EVENT_FIELD_CONTROL_CHARACTERS',
} as const;

export type EventFieldErrorCode = typeof EVENT_FIELD_ERROR_CODES[keyof typeof EVENT_FIELD_ERROR_CODES];

/**
 * The most characters each text field of the event may hold, counted as stored
 * (whitespace included) in Unicode code points: measure with
 * {@link eventFieldChars}, not `.length`, which counts an emoji twice. Over it
 * the write answers `EVENT_FIELD_TOO_LONG`. `eventDisplayName` must also be one
 * line: a control character anywhere in it (a line break, a tab) answers
 * `EVENT_FIELD_CONTROL_CHARACTERS`. `null` clears a field and is always allowed.
 */
export const EVENT_FIELD_MAX_CHARS = {
  eventDisplayName: 120,
  tagline: 500,
  theme: 100,
  heroImageUrl: 2048,
  finishedEventImageUrl: 2048,
  blockHotelName: 200,
  blockHotelArea: 200,
  extraAttendanceLabel: 200,
} as const;

/**
 * The largest each structured field of the event may be, in UTF-8 bytes of its
 * compact JSON as the server stores it (a non-integer number as a quoted
 * decimal): measure with {@link eventFieldBytes}. Over it the write answers
 * `EVENT_FIELD_TOO_LARGE`.
 */
export const EVENT_FIELD_MAX_BYTES = {
  vocabulary: 16 * 1024,
  style: 16 * 1024,
  pulse: 32 * 1024,
} as const;

/**
 * `hotelAreaOptions`: at most this many entries, each at most
 * {@link MAX_HOTEL_AREA_OPTION_BYTES} by {@link eventFieldBytes}; over either,
 * `EVENT_FIELD_TOO_LARGE`.
 */
export const MAX_HOTEL_AREA_OPTIONS = 50;
export const MAX_HOTEL_AREA_OPTION_BYTES = 512;

/**
 * A text field's length as the event field rules count it: Unicode code points
 * of the text as sent. Nothing is trimmed or normalized, so a combining mark is a
 * character of its own and an emoji past U+FFFF is one. `src/eventFieldVectors.json`
 * pins this count against the platform's (see {@link eventFieldBytes}).
 */
export const eventFieldChars = (text: string): number => {
  let n = 0;
  for (const _ of text) n += 1;
  return n;
};

/**
 * A structured field's size as the event field rules measure it: the UTF-8
 * bytes of its compact JSON as the server stores it. The event writes read a
 * non-integer number (one JSON writes with `.`, `e` or `E`: 0.5, 1e+21) as a
 * decimal and measure it as a quoted string, so each such number counts 2 bytes
 * more than in `JSON.stringify`'s text; integers count as written.
 *
 * `src/eventFieldVectors.json`, which ships in the package, is the table this
 * package is tested against, there for the platform's event-write tests to read
 * as well: a list of `{ name, value, bytes, chars? }`, where `bytes` is this
 * measure of `value` and `chars`, on a text value only, is its
 * {@link eventFieldChars} count. A reader parses a non-integer in it as a
 * decimal, as the event writes do. Like `src/scrubVectors.json` it has no
 * `exports` entry, so it is read by path: `src/eventFieldVectors.json` in the
 * folder of `require.resolve('boracaya-shared/package.json')`.
 */
export const eventFieldBytes = (value: unknown): number => {
  let quotedNumbers = 0;
  const json = JSON.stringify(value, (_key, v: unknown) => {
    if (typeof v === 'number' && Number.isFinite(v) && /[.eE]/.test(String(v))) quotedNumbers += 1;
    return v;
  }) ?? '';
  let n = 2 * quotedNumbers;
  for (const ch of json) {
    const c = ch.codePointAt(0) ?? 0;
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
};

/**
 * The PUBLIC lane's metadata (public `GET /events/{id}/config`): the core with
 * the guest invariants (the tenant id always rides the payload) and the
 * sanitized-but-UNTRUSTED presentation fields — the guest app re-validates
 * shell (isShellKey fallback to classic) and style/vocabulary on its own and
 * never relies on server sanitization (cdk#742).
 */
export interface PublicEventMetadata extends EventConfigCore {
  eventId: string;
  /** Absent on cached/pre-#129 config and interpreted as available. */
  capacityStatus?: CapacityStatus;
  shell?: string;
  style?: unknown;
  vocabulary?: unknown;
  /**
   * An open event that is not taking new sign-ups right now (cdk#2773): the
   * public `POST /rsvp/open` then refuses with `SIGNUPS_PAUSED`, so a guest app
   * may hide its quick sign-up form ahead of time. Only `true` means paused;
   * absent (an older server or config), `false` and `null` mean sign-ups are
   * taken. Like the other presentation fields it is untrusted: a reader checks
   * `=== true` rather than truthiness.
   */
  openSignupsPaused?: boolean | null;
}

/** One sub-tab leaf of a page's stored sub-navigation. */
export interface EventPageSubLeaf {
  key: string;
  title: string;
  isActive: boolean;
}

export interface EventPageSubGroup {
  key: string;
  title: string;
  isActive: boolean;
  leaves: EventPageSubLeaf[];
}

/**
 * One row of the event's page catalog (the guest site's menu; cdk#967/#970
 * re-keyed pages to (eventId, pageEnum)). Both lanes carry the same rows; the
 * public read additionally stamps eventId on each (see Shore's DynamicPage).
 */
export interface EventPage {
  pageEnum: string;
  type: string;
  displayName: string;
  pageOrder: number;
  isActive: boolean;
  subTabs?: EventPageSubGroup[];
}

/**
 * One event the signed-in organizer administers, as admin `GET /events`
 * returns it (cdk#396: the caller's memberships). A fresh event without a
 * config row arrives id-only, so every display field is optional.
 */
export interface AdminEvent {
  eventId: string;
  eventDate?: string;
  eventTimeZone?: string;
  eventDisplayName?: string;
  eventDateISOString?: string;
  tagline?: string;
  extraAttendanceLabel?: string;
  preset?: EventPreset;
  maxAttendees?: number;
  attendeeCount?: number;
  /** The caller's role (cdk#429, D2 cdk#522): gates owner-only surfaces.
   *  Absent = OWNER, the API's grandfather rule for role-less edges. */
  myRole?: string;
  /** Soft-archive bookkeeping (cdk#424/#442 D1): 'ARCHIVED' = offline for
   *  guests and filtered from the owner session at the parse seam (cdk#533). */
  status?: string;
}
