/**
 * Stage schema + prefill-source registry (cdk#962, cdk#976).
 *
 * This module is the TS source of truth for stage definitions: Valet (editor)
 * and Shore (guest app) import these types instead of declaring their own
 * mirrors. The Python validation in the stages Lambda remains the enforcement
 * boundary — shapes here mirror it, they don't replace it.
 *
 * A custom-stage question may declare `defaultFrom` — where its value starts
 * from on a fresh guest form. Sources are DATA, not code: the resolvers
 * (flattening functions with full access to the guest row) live server-side in
 * the stages Lambda; PREFILL_SOURCES is the {id, label} MENU the Valet picker
 * renders, so hosts choose from human labels and never type an identifier. The
 * Lambda validates a saved `defaultFrom` against these ids (bare un-namespaced
 * ids remain valid too — they name event-config keys, the original cdk#953
 * lane). Display blocks (cdk#976) resolve their `source` through the SAME
 * registry.
 *
 * Registry rules (decision log on cdk#962):
 *  - ids are namespaced (`rsvp.*`); flattenings must be SELF-CONTAINED —
 *    meaningful without the structure they came from (names yes; a bare
 *    allergies list never).
 *  - flattened values are SEEDS, not schemas: guests edit them freely and
 *    nothing downstream may parse them back.
 *  - stage-to-stage sources are deliberately absent (star, not chain) — adding
 *    one later is a registry entry, not a new mechanism.
 */

import type { EventPreset } from './event';

// --- Stage element schema (cdk#976) -----------------------------------------

export type StageFieldType =
    'text' | 'multiline' | 'number' | 'boolean' | 'select' | 'date' | 'list'
    | 'repeatingGroup';

/** cdk#1011: one sub-field of a repeating group — the simple question shape
 *  with the group-level machinery removed. Sub-fields may NOT nest (no
 *  repeatingGroup inside repeatingGroup — decided up front to kill the
 *  rabbit hole), and carry no sameRow/adminOnly/defaultFrom: those belong to
 *  top-level questions only. */
export interface StageSubField {
    key: string;
    label: string;
    type: 'text' | 'multiline' | 'number' | 'boolean' | 'select' | 'date';
    required?: boolean;
    options?: string[];
    maxLength?: number;
    placeholder?: string;
}

/** cdk#1011: one entry of a repeating-group answer. */
export type RepeatingGroupEntry = Record<string, string | number | boolean>;

// --- The fixed core stage (cdk#1012, decisions cdk#1009 A8-A11) -------------

/** The reserved id of the core stage — RSVP itself, riding the engine. Fixed
 *  so every reader uses a static path (stages.RSVP...); pre-reserved in the
 *  lambda's stage-id denylist since long before this work. */
export const CORE_STAGE_ID = 'RSVP';

/** The core question's fixed key: the platform's knowledge of who's coming.
 *  Its key and boolean semantics are machine-fixed (undeletable, A11); its
 *  wording is the host's. */
export const ATTENDANCE_KEY = 'isAttending';

/** The canonical initial core-stage definition (epic #1008 bootstrap): the
 *  attendance gate, dietary needs, and companions as a repeating group.
 *  Name/email are IDENTITY, owned by the shell (A6) — deliberately not here.
 *  The server carries the same literal (its copy is authoritative; both sides
 *  pin the shape in tests) and serves it VIRTUALLY until a host edits, at
 *  which point it materializes copy-on-write. */
export const DEFAULT_CORE_STAGE = {
    stageId: CORE_STAGE_ID,
    title: 'RSVP',
    core: true,
    settings: { presentation: 'stepped', confirmation: 'generic' },
    elements: [
        { kind: 'question', key: ATTENDANCE_KEY, label: 'Will you attend?',
            type: 'boolean', required: true, core: true },
        { kind: 'question', key: 'hasFoodRestrictions',
            label: 'Any food restrictions or allergies?', type: 'boolean' },
        // cdk#1171: an ANSWER that had no home in the engine — stored in the
        // legacy rsvp map, read by the notifier, editable in valet, but never
        // a question. A guest could flag restrictions with no way to describe
        // them, and #1174's attribute drop would have lost the stored text.
        // Only asked when the guest actually flagged restrictions above — a
        // follow-up, not a standalone question (cdk#1204). Shown unconditionally
        // it asked "What should we know?" of guests who had just said "none".
        { kind: 'question', key: 'foodRestrictionsText',
            label: 'What should we know?', type: 'text', maxLength: 500,
            revealWhen: { key: 'hasFoodRestrictions', equals: true } },
        { kind: 'question', key: 'companions', label: 'Who is coming with you?',
            type: 'repeatingGroup', addLabel: 'Add another guest',
            subFields: [
                { key: 'name', label: 'Name', type: 'text', required: true },
                { key: 'allergies', label: 'Allergies', type: 'text' },
            ] },
    ],
} as const;

export interface StageQuestion {
    /** Absent on pre-#976 configs; absent and 'question' mean the same. */
    kind?: 'question';
    key: string;
    label: string;
    type: StageFieldType;
    required?: boolean;
    options?: string[];
    maxLength?: number;
    adminOnly?: boolean;
    defaultFrom?: string;
    /** Render beside the previous question on wide screens (cdk#976). */
    sameRow?: boolean;
    /** Input hint shown while empty, e.g. "e.g., 5J 108" (cdk#976). */
    placeholder?: string;
    /** cdk#1011: repeatingGroup only — the shape of each entry. */
    subFields?: StageSubField[];
    /** cdk#1011: repeatingGroup only — hard cap on entries (server-enforced
     *  too); absent = the server default. */
    maxEntries?: number;
    /** cdk#1011: repeatingGroup only — the add button's label, host-worded
     *  ("Add another guest"); absent = "Add another". */
    addLabel?: string;
    /** cdk#1012: the core stage's attendance question — key and semantics
     *  machine-fixed, wording host-editable, undeletable (A11). */
    core?: boolean;
    /** cdk#1204: show this question only while another question's answer equals
     *  a value — a follow-up field (e.g. the food-restriction detail) that is
     *  meaningless until its trigger is answered. Hidden questions are not steps
     *  and never render; their value is cleared so a stale answer can't submit. */
    revealWhen?: { key: string; equals: string | number | boolean };
}

export type DisplayPresentation = 'line' | 'roster' | 'note';

/**
 * Shown, not asked (cdk#976): read-only content on a stage screen. Sourced
 * blocks resolve through the prefill registry server-side on every guest GET
 * (always live, no drift — nothing is ever saved); text blocks are host-written
 * and need no resolution. Blocks never appear in answers: the Lambda's
 * submission validation only knows question keys, so a block id in a PATCH
 * body is rejected as unknown.
 */
export interface StageDisplayBlock {
    kind: 'display';
    /** Identity for value transport (guest GET `defaults[id]`) and stable
     * rendering — never a writable answer key. Shares the key namespace with
     * questions so uniqueness is validated across both. */
    id: string;
    label?: string;
    /** Prefill-registry id (`rsvp.*`, later `event.*`) — exactly one of
     * source | text. */
    source?: string;
    /** Host-written static content — exactly one of source | text. */
    text?: string;
    /** Defaults: 'line' for sourced blocks, 'note' for text blocks. */
    presentation?: DisplayPresentation;
}

export type StageElement = StageQuestion | StageDisplayBlock;

/** cdk#1010: how a stage's form is presented to the guest. Rides the
 *  definition's existing bounded `settings` map (settings.presentation =
 *  'stepped'); anything else — absent, 'flat', junk — is flat, so the value
 *  can never break an older renderer. */
export type StagePresentation = 'flat' | 'stepped';

export const stagePresentation = (def: {
    settings?: Partial<Record<string, string>>;
}): StagePresentation => (def.settings?.presentation === 'stepped' ? 'stepped' : 'flat');

/** A stage's questions, aliased where consumers speak "fields" (both UIs did). */
export type StageField = StageQuestion;

/**
 * The stage definition document (cdk#466/#513) — THE canonical shape (shared#97,
 * cdk#1115): both UIs declared near-identical copies of this and they had
 * already drifted on `settings` strictness. Valet writes it, the guest app
 * renders it; the config handler owns validation.
 */
export interface StageDefinition {
    stageId: string;
    title: string;
    description?: string;
    // Optional per-stage tab icon (cdk#618): an emoji or a curated icon-name
    // (Valet's ContentIconPicker). The guest Attend tab strip renders EMOJI
    // only; a curated icon-name is dropped there rather than shown as raw text.
    icon?: string;
    /** Optional step photo: one host-uploaded image shown with the step's
     * form — beside it on wide screens, above it on phones. It belongs to the
     * STEP, so the core RSVP step and every extra step carry it the same way.
     * Stored as an https URL (the stages Lambda refuses anything else); read
     * it through stageImageUrl(), never directly — config is untrusted. */
    imageUrl?: string;
    /** cdk#976: the ordered mix of questions + display blocks — read via
     * stageElements(). The pre-#976 questions-only `fields` list is retired
     * (cdk#2132): the server refuses it on writes and no stored definition
     * carries it. */
    elements?: StageElement[];
    // Per-stage behavior knobs (cdk#528), e.g. PRECHECKIN's blockHotelName /
    // blockHotelArea — config, not guest-writable fields. Partial: an absent
    // key means the knob is OFF, so lookups type as string | undefined.
    settings?: Partial<Record<string, string>>;
    /** Server stamps (valet-api writes them; absent on drafts). */
    createdAt?: string;
    updatedAt?: string;
}

export const isDisplayBlock = (el: StageElement): el is StageDisplayBlock =>
    (el as StageDisplayBlock).kind === 'display';

/** The longest step-photo URL a definition may carry. Mirrors the stages
 *  Lambda's MAX_IMAGE_URL — the Lambda is the enforcement boundary. */
export const MAX_STAGE_IMAGE_URL = 2048;

/**
 * A step's photo URL, or undefined when it has none worth rendering.
 *
 * The one reader both apps use: a definition arrives from config, which is
 * untrusted, so the value is honored only when it is a string that — once
 * trimmed — is an absolute `https://` URL (lowercase scheme, no whitespace)
 * within the length the Lambda stores: the same rule the Lambda writes by.
 * Anything else (absent, a non-string, http:, javascript:, data:, a
 * protocol-relative `//host`, an over-long value) reads as "no photo", so a
 * bad value can never reach an `<img src>`.
 */
export const stageImageUrl = (def: { imageUrl?: unknown } | null | undefined): string | undefined => {
    const raw = def?.imageUrl;
    if (typeof raw !== 'string') return undefined;
    const url = raw.trim();
    if (url.length === 0 || url.length > MAX_STAGE_IMAGE_URL) return undefined;
    if (!/^https:\/\/[^\s/]/.test(url) || /\s/.test(url)) return undefined;
    return url;
};

/** A definition's ordered element list (cdk#976). The legacy `fields` list
 * is no longer read (cdk#2132). */
export const stageElements = (def: {
    elements?: ReadonlyArray<StageElement>;
}): ReadonlyArray<StageElement> => def.elements ?? [];

/** The askable subset, in order — what submissions, seeds, and response
 * columns are built from. */
export const stageQuestions = (
    elements: ReadonlyArray<StageElement>,
): StageQuestion[] => elements.filter((el): el is StageQuestion => !isDisplayBlock(el));

// --- Prefill-source registry menu (cdk#962) ---------------------------------

export interface PrefillSource {
    /** Namespaced registry id stored in a field's `defaultFrom` / a display
     * block's `source`. */
    id: string;
    /** Host-facing label shown in the Valet "Starts as…" / "Shows…" pickers. */
    label: string;
}

export const PREFILL_SOURCES: readonly PrefillSource[] = [
    { id: 'rsvp.companionNames', label: "Companion names — from their RSVP" },
    { id: 'rsvp.companionsWithAllergies', label: "Companions with allergies — from their RSVP" },
    { id: 'rsvp.partyNames', label: "Party names — the guest plus companions, from their RSVP" },
];

/** Reserved top-level keys on stage-lane responses (cdk#962): the guest GET
 * body is flat (field keys at top level), so these ride beside the answers and
 * a field key may never claim them. Mirrors the Lambda's RESERVED_FIELD_KEYS. */
export const STAGE_RESPONSE_META_KEYS = ['defaults', 'drift'] as const;

/**
 * Client-side mirror of the Lambda's resolvers (prefill.py) — SAME semantics,
 * kept in shared so every consumer compares drift one way. The server remains
 * the authority on the guest lanes (GET defaults / responses drift); this
 * mirror serves surfaces that already hold the guest's row client-side (the
 * Valet guest drawer reads the roster row, which carries names + rsvp +
 * stages). Resolvers take the guest ROW (not just rsvp) since cdk#976 —
 * matching prefill.py, whose resolvers always took the row.
 */
export interface GuestRowLike {
    firstName?: unknown;
    lastName?: unknown;
    /** cdk#1169: identity promoted to the row's top level, where it outlives
     *  any one stage. The legacy `rsvp` map is gone (cdk#1174/#2132). */
    preferredName?: unknown;
    /** cdk#1016: the core-stage responses map (stages.RSVP...), the sole home
     *  of the companions list. */
    stages?: Record<string, unknown>;
}

type CompanionEntry = { name: string; allergies: string };

/** cdk#1016 (mirror of the Lambda): companions come from the core-stage
 *  response (stages.RSVP.companions); an ARRAY there is an answer, []
 *  included. The legacy rsvp-map fallback is gone (cdk#2132). */
const companionList = (guest: GuestRowLike | undefined): unknown => {
    const stages = guest?.stages;
    const core = stages && typeof stages === 'object'
        ? (stages as Record<string, unknown>).RSVP : undefined;
    return core && typeof core === 'object'
        ? (core as Record<string, unknown>).companions : undefined;
};

const companionEntries = (guest: GuestRowLike | undefined): CompanionEntry[] => {
    const companions = companionList(guest);
    if (!Array.isArray(companions)) return [];
    const entries: CompanionEntry[] = [];
    for (const c of companions) {
        if (typeof c !== 'object' || c === null) continue;
        const name = (c as Record<string, unknown>).name;
        if (typeof name !== 'string' || !name.trim()) continue;
        const allergies = (c as Record<string, unknown>).allergies;
        entries.push({ name: name.trim(),
                       allergies: typeof allergies === 'string' ? allergies.trim() : '' });
    }
    return entries;
};

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Mirror of the Lambda's guest_display_name: row names first, then the
 * top-level preferredName (cdk#1169), empty string when nothing is known. The
 * legacy rsvp-map candidates are gone (cdk#2132). */
export const guestDisplayName = (guest: GuestRowLike | undefined): string => {
    const fromRow = [str(guest?.firstName), str(guest?.lastName)].filter(Boolean).join(' ');
    if (fromRow) return fromRow;
    return str(guest?.preferredName);
};

// Prototype-less registry (cdk#1285): resolver ids are organizer-supplied
// (`defaultFrom` may name any string the server allows), so a plain object
// literal would make `'toString' in RESOLVERS` true and `RESOLVERS['toString']`
// return an inherited FUNCTION — resolvePrefillSource would then hand back the
// string "[object Object]" typed as string[]. Object.create(null) removes the
// prototype, fixing the `in` guard and the indexed lookup at their one source.
// cdk#2635: a flattened item must never carry the list separator. The list
// input splits on commas (shore#475), so a seed like "Ana Cruz (nuts,
// shellfish)" or "Smith, Jr." became two items the moment the guest edited the
// box, while the box still showed the original text. Every item a resolver
// emits passes through here; prefill.py applies the same rule.
const listSafe = (item: string): string => item.replace(/,/g, ';');

const RESOLVERS: Record<string, (guest: GuestRowLike | undefined) => string[]> = Object.assign(
    Object.create(null) as Record<string, (guest: GuestRowLike | undefined) => string[]>,
    {
        'rsvp.companionNames': (g: GuestRowLike | undefined) => companionEntries(g)
            .map((e) => listSafe(e.name)),
        'rsvp.companionsWithAllergies': (g: GuestRowLike | undefined) => companionEntries(g)
            .map((e) => listSafe(e.allergies ? `${e.name} (${e.allergies})` : e.name)),
        'rsvp.partyNames': (g: GuestRowLike | undefined) => {
            const name = guestDisplayName(g);
            const companions = companionEntries(g).map((e) => listSafe(e.name));
            return name ? [listSafe(name), ...companions] : companions;
        },
    },
);

/** One registry source's current value from the guest's own row, or undefined
 * when the id is unknown/bare or resolves to nothing. */
export const resolvePrefillSource = (
    id: string, guest: GuestRowLike | undefined,
): string[] | undefined => {
    const resolved = RESOLVERS[id]?.(guest);
    return resolved && resolved.length > 0 ? resolved : undefined;
};

/** Content compare, not representation (mirrors prefill._normalized): lists as
 * stripped multisets — reordering companions is not drift — strings stripped.
 * List items pass through the same separator rule as the seeds (cdk#2635), so
 * an untouched answer saved before that rule ("Ana Cruz (nuts, shellfish)")
 * still matches today's seed ("Ana Cruz (nuts; shellfish)"). */
const normalized = (value: unknown): unknown => {
    if (Array.isArray(value)) {
        return JSON.stringify([...value].map((v) => listSafe(String(v).trim())).sort());
    }
    if (typeof value === 'string') return value.trim();
    return value;
};

/** Question keys whose SAVED stage answer differs from its declared registry
 * source (#965 allowance): declared edges only, direction-agnostic. Mirrors
 * the Lambda's drift_keys — the responses grid uses the server's flag; the
 * guest drawer computes the same thing from the roster row it already holds.
 * Display blocks never drift (nothing saved) and are skipped by construction:
 * they carry no `key`. */
export const stageDriftKeys = (
    fields: ReadonlyArray<{ key: string; defaultFrom?: string }>,
    guest: GuestRowLike | undefined,
    stagePayload: Record<string, unknown> | undefined,
): string[] => {
    const saved = stagePayload ?? {};
    const out: string[] = [];
    for (const f of fields) {
        if (!f.defaultFrom || !(f.defaultFrom in RESOLVERS)) continue;
        if (!(f.key in saved)) continue;
        const current = resolvePrefillSource(f.defaultFrom, guest);
        if (current === undefined) continue;
        if (normalized(saved[f.key]) !== normalized(current)) out.push(f.key);
    }
    return out;
};

/**
 * The canonical core stage as a mutable StageDefinition (cdk#1201). The shared
 * constant is `as const`, so every array on it is readonly and it is NOT
 * assignable to the mutable StageDefinition — the reason it used to travel
 * through `as unknown as` in both apps. A structural copy makes the two types
 * genuinely related instead: the annotation below is checked, so a drift in the
 * literal now fails the build rather than being waved through.
 *
 * Returns a FRESH copy each call so a caller can memoize/mutate its own without
 * touching the shared literal. A host-edited core stage is materialized into the
 * event config (cdk#1012); until then this serves virtually — the same fallback
 * the guest app shows and Valet's editor shows.
 *
 * cdk#2802: pass the event's preset to get the step the server serves for it.
 * An open (`'inclusivus'`) event's unedited step caps companions at
 * OPEN_EVENT_COMPANIONS_DEFAULT; every other preset, and no preset, gets the
 * canonical step unchanged. A host who stores the step sets their own cap.
 */
const cloneCoreElement = (
    element: (typeof DEFAULT_CORE_STAGE)['elements'][number],
    companionsLimit?: number,
): StageElement => {
    if ('subFields' in element) {
        const { subFields, ...rest } = element;
        const copy: StageQuestion = {
            ...rest, subFields: subFields.map((subField) => ({ ...subField })),
        };
        if (companionsLimit !== undefined && copy.key === 'companions') {
            copy.maxEntries = companionsLimit;
        }
        return copy;
    }
    return { ...element };
};

/** Mirrors the server's guest_core.OPEN_EVENT_COMPANIONS_DEFAULT (cdk#2802):
 *  the companions cap on an open event's unedited core step. The lambda copy
 *  is authoritative; both sides pin the value in tests. */
const OPEN_EVENT_COMPANIONS_DEFAULT = 4;

/** The canonical core step, fresh each call; with `'inclusivus'`, the open-event
 *  step whose companions question carries `maxEntries: 4` (cdk#2802). */
export const coreStageFallback = (preset?: EventPreset | null): StageDefinition => {
    const companionsLimit = preset === 'inclusivus' ? OPEN_EVENT_COMPANIONS_DEFAULT : undefined;
    return {
        ...DEFAULT_CORE_STAGE,
        settings: { ...DEFAULT_CORE_STAGE.settings },
        elements: DEFAULT_CORE_STAGE.elements.map(
            (element) => cloneCoreElement(element, companionsLimit)),
    };
};
