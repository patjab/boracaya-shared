"use strict";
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.coreStageFallback = exports.stageDriftKeys = exports.resolvePrefillSource = exports.guestDisplayName = exports.STAGE_RESPONSE_META_KEYS = exports.PREFILL_SOURCES = exports.stageQuestions = exports.stageElements = exports.stageImageUrl = exports.MAX_STAGE_IMAGE_URL = exports.isDisplayBlock = exports.stagePresentation = exports.DEFAULT_CORE_STAGE = exports.ATTENDANCE_KEY = exports.CORE_STAGE_ID = void 0;
// --- The fixed core stage (cdk#1012, decisions cdk#1009 A8-A11) -------------
/** The reserved id of the core stage — RSVP itself, riding the engine. Fixed
 *  so every reader uses a static path (stages.RSVP...); pre-reserved in the
 *  lambda's stage-id denylist since long before this work. */
exports.CORE_STAGE_ID = 'RSVP';
/** The core question's fixed key: the platform's knowledge of who's coming.
 *  Its key and boolean semantics are machine-fixed (undeletable, A11); its
 *  wording is the host's. */
exports.ATTENDANCE_KEY = 'isAttending';
/** The canonical initial core-stage definition (epic #1008 bootstrap): the
 *  attendance gate, dietary needs, and companions as a repeating group.
 *  Name/email are IDENTITY, owned by the shell (A6) — deliberately not here.
 *  The server carries the same literal (its copy is authoritative; both sides
 *  pin the shape in tests) and serves it VIRTUALLY until a host edits, at
 *  which point it materializes copy-on-write. */
exports.DEFAULT_CORE_STAGE = {
    stageId: exports.CORE_STAGE_ID,
    title: 'RSVP',
    core: true,
    settings: { presentation: 'stepped', confirmation: 'generic' },
    elements: [
        { kind: 'question', key: exports.ATTENDANCE_KEY, label: 'Will you attend?',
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
};
const stagePresentation = (def) => { var _a; return (((_a = def.settings) === null || _a === void 0 ? void 0 : _a.presentation) === 'stepped' ? 'stepped' : 'flat'); };
exports.stagePresentation = stagePresentation;
const isDisplayBlock = (el) => el.kind === 'display';
exports.isDisplayBlock = isDisplayBlock;
/** The longest step-photo URL a definition may carry. Mirrors the stages
 *  Lambda's MAX_IMAGE_URL — the Lambda is the enforcement boundary. */
exports.MAX_STAGE_IMAGE_URL = 2048;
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
const stageImageUrl = (def) => {
    const raw = def === null || def === void 0 ? void 0 : def.imageUrl;
    if (typeof raw !== 'string')
        return undefined;
    const url = raw.trim();
    if (url.length === 0 || url.length > exports.MAX_STAGE_IMAGE_URL)
        return undefined;
    if (!/^https:\/\/[^\s/]/.test(url) || /\s/.test(url))
        return undefined;
    return url;
};
exports.stageImageUrl = stageImageUrl;
/** A definition's ordered element list (cdk#976). The legacy `fields` list
 * is no longer read (cdk#2132). */
const stageElements = (def) => { var _a; return (_a = def.elements) !== null && _a !== void 0 ? _a : []; };
exports.stageElements = stageElements;
/** The askable subset, in order — what submissions, seeds, and response
 * columns are built from. */
const stageQuestions = (elements) => elements.filter((el) => !(0, exports.isDisplayBlock)(el));
exports.stageQuestions = stageQuestions;
exports.PREFILL_SOURCES = [
    { id: 'rsvp.companionNames', label: "Companion names — from their RSVP" },
    { id: 'rsvp.companionsWithAllergies', label: "Companions with allergies — from their RSVP" },
    { id: 'rsvp.partyNames', label: "Party names — the guest plus companions, from their RSVP" },
];
/** Reserved top-level keys on stage-lane responses (cdk#962): the guest GET
 * body is flat (field keys at top level), so these ride beside the answers and
 * a field key may never claim them. Mirrors the Lambda's RESERVED_FIELD_KEYS. */
exports.STAGE_RESPONSE_META_KEYS = ['defaults', 'drift'];
/** cdk#1016 (mirror of the Lambda): companions come from the core-stage
 *  response (stages.RSVP.companions); an ARRAY there is an answer, []
 *  included. The legacy rsvp-map fallback is gone (cdk#2132). */
const companionList = (guest) => {
    const stages = guest === null || guest === void 0 ? void 0 : guest.stages;
    const core = stages && typeof stages === 'object'
        ? stages.RSVP : undefined;
    return core && typeof core === 'object'
        ? core.companions : undefined;
};
const companionEntries = (guest) => {
    const companions = companionList(guest);
    if (!Array.isArray(companions))
        return [];
    const entries = [];
    for (const c of companions) {
        if (typeof c !== 'object' || c === null)
            continue;
        const name = c.name;
        if (typeof name !== 'string' || !name.trim())
            continue;
        const allergies = c.allergies;
        entries.push({ name: name.trim(),
            allergies: typeof allergies === 'string' ? allergies.trim() : '' });
    }
    return entries;
};
const str = (v) => (typeof v === 'string' ? v.trim() : '');
/** Mirror of the Lambda's guest_display_name: row names first, then the
 * top-level preferredName (cdk#1169), empty string when nothing is known. The
 * legacy rsvp-map candidates are gone (cdk#2132). */
const guestDisplayName = (guest) => {
    const fromRow = [str(guest === null || guest === void 0 ? void 0 : guest.firstName), str(guest === null || guest === void 0 ? void 0 : guest.lastName)].filter(Boolean).join(' ');
    if (fromRow)
        return fromRow;
    return str(guest === null || guest === void 0 ? void 0 : guest.preferredName);
};
exports.guestDisplayName = guestDisplayName;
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
const listSafe = (item) => item.replace(/,/g, ';');
const RESOLVERS = Object.assign(Object.create(null), {
    'rsvp.companionNames': (g) => companionEntries(g)
        .map((e) => listSafe(e.name)),
    'rsvp.companionsWithAllergies': (g) => companionEntries(g)
        .map((e) => listSafe(e.allergies ? `${e.name} (${e.allergies})` : e.name)),
    'rsvp.partyNames': (g) => {
        const name = (0, exports.guestDisplayName)(g);
        const companions = companionEntries(g).map((e) => listSafe(e.name));
        return name ? [listSafe(name), ...companions] : companions;
    },
});
/** One registry source's current value from the guest's own row, or undefined
 * when the id is unknown/bare or resolves to nothing. */
const resolvePrefillSource = (id, guest) => {
    var _a;
    const resolved = (_a = RESOLVERS[id]) === null || _a === void 0 ? void 0 : _a.call(RESOLVERS, guest);
    return resolved && resolved.length > 0 ? resolved : undefined;
};
exports.resolvePrefillSource = resolvePrefillSource;
/** Content compare, not representation (mirrors prefill._normalized): lists as
 * stripped multisets — reordering companions is not drift — strings stripped.
 * List items pass through the same separator rule as the seeds (cdk#2635), so
 * an untouched answer saved before that rule ("Ana Cruz (nuts, shellfish)")
 * still matches today's seed ("Ana Cruz (nuts; shellfish)"). */
const normalized = (value) => {
    if (Array.isArray(value)) {
        return JSON.stringify([...value].map((v) => listSafe(String(v).trim())).sort());
    }
    if (typeof value === 'string')
        return value.trim();
    return value;
};
/** Question keys whose SAVED stage answer differs from its declared registry
 * source (#965 allowance): declared edges only, direction-agnostic. Mirrors
 * the Lambda's drift_keys — the responses grid uses the server's flag; the
 * guest drawer computes the same thing from the roster row it already holds.
 * Display blocks never drift (nothing saved) and are skipped by construction:
 * they carry no `key`. */
const stageDriftKeys = (fields, guest, stagePayload) => {
    const saved = stagePayload !== null && stagePayload !== void 0 ? stagePayload : {};
    const out = [];
    for (const f of fields) {
        if (!f.defaultFrom || !(f.defaultFrom in RESOLVERS))
            continue;
        if (!(f.key in saved))
            continue;
        const current = (0, exports.resolvePrefillSource)(f.defaultFrom, guest);
        if (current === undefined)
            continue;
        if (normalized(saved[f.key]) !== normalized(current))
            out.push(f.key);
    }
    return out;
};
exports.stageDriftKeys = stageDriftKeys;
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
const cloneCoreElement = (element, companionsLimit) => {
    if ('subFields' in element) {
        const { subFields, ...rest } = element;
        const copy = {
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
const coreStageFallback = (preset) => {
    const companionsLimit = preset === 'inclusivus' ? OPEN_EVENT_COMPANIONS_DEFAULT : undefined;
    return {
        ...exports.DEFAULT_CORE_STAGE,
        settings: { ...exports.DEFAULT_CORE_STAGE.settings },
        elements: exports.DEFAULT_CORE_STAGE.elements.map((element) => cloneCoreElement(element, companionsLimit)),
    };
};
exports.coreStageFallback = coreStageFallback;
