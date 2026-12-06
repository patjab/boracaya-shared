import { describe, expect, it } from 'vitest';
import {
    PREFILL_SOURCES, STAGE_RESPONSE_META_KEYS,
    guestDisplayName, isDisplayBlock, resolvePrefillSource, stageDriftKeys,
    stageElements, stageQuestions,
} from './stages';
import type {
    GuestRowLike, StageDefinition, StageDisplayBlock, StageElement, StageQuestion,
} from './stages';

// Contract tests (cdk#962): the registry menu is consumed by the Valet picker
// and validated by the stages Lambda — its shape is a cross-repo contract.
describe('PREFILL_SOURCES', () => {
    it('every source has a namespaced id and a human label', () => {
        for (const s of PREFILL_SOURCES) {
            // Namespaced = contains a dot; bare ids are event-config keys and
            // never appear in this menu.
            expect(s.id).toMatch(/^[a-z][a-zA-Z0-9]*\.[a-z][a-zA-Z0-9]*$/);
            expect(s.label.trim().length).toBeGreaterThan(0);
        }
    });

    it('ids are unique', () => {
        const ids = PREFILL_SOURCES.map((s) => s.id);
        expect(new Set(ids).size).toBe(ids.length);
    });

    it('carries the RSVP sources: companions ×2 (cdk#962) + partyNames (cdk#976)', () => {
        const ids = PREFILL_SOURCES.map((s) => s.id);
        expect(ids).toContain('rsvp.companionNames');
        expect(ids).toContain('rsvp.companionsWithAllergies');
        expect(ids).toContain('rsvp.partyNames');
    });
});

describe('STAGE_RESPONSE_META_KEYS', () => {
    it('reserves the flat-body meta keys', () => {
        expect(STAGE_RESPONSE_META_KEYS).toEqual(['defaults', 'drift']);
    });
});

// --- element schema helpers (cdk#976) ---------------------------------------

const Q = (key: string, extra?: Partial<StageQuestion>): StageQuestion =>
    ({ key, label: key, type: 'text', ...extra });
const D = (id: string, extra?: Partial<StageDisplayBlock>): StageDisplayBlock =>
    ({ kind: 'display', id, ...extra });

describe('stage element helpers', () => {
    const mixed: StageElement[] = [D('party', { source: 'rsvp.partyNames' }), Q('hotelName'), Q('hotelArea')];

    it('isDisplayBlock discriminates on kind, treating kindless as question', () => {
        expect(isDisplayBlock(D('x'))).toBe(true);
        expect(isDisplayBlock(Q('x'))).toBe(false);
        expect(isDisplayBlock(Q('x', { kind: 'question' }))).toBe(false);
    });

    it('stageElements reads elements only, then empty (cdk#2132)', () => {
        expect(stageElements({ elements: mixed })).toBe(mixed);
        // A stray legacy `fields` list is not read (cast: it is not on the type).
        expect(stageElements({ fields: [Q('a')] } as unknown as { elements?: typeof mixed }))
            .toEqual([]);
        expect(stageElements({})).toEqual([]);
    });

    it('stageQuestions keeps only the askable subset, in order', () => {
        expect(stageQuestions(mixed).map((q) => q.key)).toEqual(['hotelName', 'hotelArea']);
    });
});

// These fixtures MIRROR tests/lambdas/test_pda_boracay_stages.py in boracaya-cdk
// (the prefill.py resolvers) — same inputs, same outputs, one drift semantics.
// Resolvers take the guest ROW since cdk#976, matching prefill.py.
const RSVP = {
    companions: [
        { name: ' Jordan ', allergies: 'peanuts' },
        { name: 'Riley', allergies: '' },
        'not-a-dict', { name: 7 }, { name: '  ' }, { name: 'Ash', allergies: 3 },
    ],
};
// Companions live in the core-stage response (stages.RSVP), their sole home
// since cdk#1016/#2132.
const core = (c: Record<string, unknown>) => ({ stages: { RSVP: c } });
const ROW = { firstName: 'Sam', lastName: 'Reyes', ...core(RSVP) };
// A row as it looked before cdk#1174: the legacy `rsvp` map, which the
// resolvers no longer read. Cast because the field is gone from GuestRowLike.
const legacy = (rsvp: Record<string, unknown>, rest: Record<string, unknown> = {}) =>
    ({ ...rest, rsvp }) as GuestRowLike;

describe('guestDisplayName (mirror of the Lambda guest_display_name)', () => {
    it('row names first, then the top-level preferredName, empty when nothing known', () => {
        expect(guestDisplayName(ROW)).toBe('Sam Reyes');
        expect(guestDisplayName({ firstName: ' Sam ' })).toBe('Sam');
        expect(guestDisplayName({ preferredName: ' Sammy ' })).toBe('Sammy');
        expect(guestDisplayName({ firstName: 7, preferredName: 7 })).toBe('');
        expect(guestDisplayName(undefined)).toBe('');
        // Invited names outrank it: an organizer's roster reads the invitation first.
        expect(guestDisplayName({ firstName: 'Sam', lastName: 'Reyes',
                                  preferredName: 'Promoted' })).toBe('Sam Reyes');
    });

    // cdk#2132: the legacy `rsvp` map candidates are gone.
    it('never reads the legacy rsvp map', () => {
        expect(guestDisplayName(legacy({ preferredName: 'Sammy', name: 'Samuel' }))).toBe('');
        expect(guestDisplayName(legacy({ name: 'Samuel' }, { preferredName: 'Promoted' })))
            .toBe('Promoted');
    });
});

describe('resolvePrefillSource (mirror of the Lambda resolvers)', () => {
    it('flattens companion names, guarding every malformed shape', () => {
        expect(resolvePrefillSource('rsvp.companionNames', ROW))
            .toEqual(['Jordan', 'Riley', 'Ash']);
    });

    it('flattens companions with allergies as self-contained strings', () => {
        expect(resolvePrefillSource('rsvp.companionsWithAllergies', ROW))
            .toEqual(['Jordan (peanuts)', 'Riley', 'Ash']);
    });

    it('partyNames = display name + companions; companions alone when nameless', () => {
        expect(resolvePrefillSource('rsvp.partyNames', ROW))
            .toEqual(['Sam Reyes', 'Jordan', 'Riley', 'Ash']);
        expect(resolvePrefillSource('rsvp.partyNames', core(RSVP)))
            .toEqual(['Jordan', 'Riley', 'Ash']);
        expect(resolvePrefillSource('rsvp.partyNames', { firstName: 'Solo', ...core({}) }))
            .toEqual(['Solo']);
    });

    it('returns undefined for bare ids, unknown ids, and empty resolutions', () => {
        expect(resolvePrefillSource('blockHotelName', ROW)).toBeUndefined();
        expect(resolvePrefillSource('rsvp.companons', ROW)).toBeUndefined();
        expect(resolvePrefillSource('rsvp.companionNames', core({ companions: [] }))).toBeUndefined();
        expect(resolvePrefillSource('rsvp.partyNames', core({}))).toBeUndefined();
        expect(resolvePrefillSource('rsvp.companionNames', undefined)).toBeUndefined();
    });

    it('Object.prototype members are not resolvers (cdk#1285) — never a bare string as string[]', () => {
        expect(resolvePrefillSource('toString', ROW)).toBeUndefined();
        expect(resolvePrefillSource('hasOwnProperty', ROW)).toBeUndefined();
        expect(resolvePrefillSource('constructor', ROW)).toBeUndefined();
    });
});

// cdk#2635: the list input splits on commas (shore#475), so a seed item that
// carries one ("Ana Cruz (nuts, shellfish)", "Smith, Jr.") split into two the
// moment the guest edited the box. Every flattened item is separator-safe:
// each comma becomes ";". The fixture is the one cdk's prefill.py test uses,
// so both runtimes pin the same outputs.
describe('separator-safe flattenings (cdk#2635, parity with prefill.py)', () => {
    const PARITY_ROW = {
        firstName: 'Lee,', lastName: 'Ann',
        ...core({ companions: [
            { name: 'Ana Cruz', allergies: 'nuts, shellfish' },
            { name: 'Smith, Jr.' },
        ] }),
    };
    const COMPANIONS = 2;

    it.each(['rsvp.companionNames', 'rsvp.companionsWithAllergies'])(
        '%s: no item carries a comma, and there is one item per companion',
        (id) => {
            const items = resolvePrefillSource(id, PARITY_ROW) ?? [];
            expect(items).toHaveLength(COMPANIONS);
            expect(items.filter((item) => item.includes(','))).toEqual([]);
        },
    );

    it('pins the exact separator-safe items', () => {
        expect(resolvePrefillSource('rsvp.companionNames', PARITY_ROW))
            .toEqual(['Ana Cruz', 'Smith; Jr.']);
        expect(resolvePrefillSource('rsvp.companionsWithAllergies', PARITY_ROW))
            .toEqual(['Ana Cruz (nuts; shellfish)', 'Smith; Jr.']);
    });

    it("rsvp.partyNames: the guest's own name is separator-safe too", () => {
        expect(resolvePrefillSource('rsvp.partyNames', PARITY_ROW))
            .toEqual(['Lee; Ann', 'Ana Cruz', 'Smith; Jr.']);
        // The display name itself is not a list item and keeps its comma.
        expect(guestDisplayName(PARITY_ROW)).toBe('Lee, Ann');
    });

    it('an untouched answer saved before the rule (with its commas) is not drift; a real change is', () => {
        const fields = [
            { key: 'party', defaultFrom: 'rsvp.companionsWithAllergies' },
            { key: 'names', defaultFrom: 'rsvp.companionNames' },
        ];
        expect(stageDriftKeys(fields, PARITY_ROW, {
            party: ['Ana Cruz (nuts, shellfish)', 'Smith, Jr.'],
            names: ['Ana Cruz', 'Smith; Jr.'],
        })).toEqual([]);
        // The split a pre-rule edit stored is a different answer, and still drift.
        expect(stageDriftKeys(fields, PARITY_ROW, {
            party: ['Ana Cruz (nuts', 'shellfish)', 'Smith', 'Jr.'],
            names: ['Ana Cruz'],
        })).toEqual(['party', 'names']);
    });

    it('a seed joined the way the list input shows it parses back to the same items', () => {
        const items = resolvePrefillSource('rsvp.companionsWithAllergies', PARITY_ROW) ?? [];
        const reparsed = items.join(', ').split(',').map((v) => v.trim()).filter(Boolean);
        expect(reparsed).toEqual(items);
    });
});

describe('stageDriftKeys (mirror of the Lambda drift_keys)', () => {
    const FIELDS = [
        { key: 'companions', defaultFrom: 'rsvp.companionNames' },
        { key: 'hotelName', defaultFrom: 'blockHotelName' },  // bare: never compared
        { key: 'notes' },                                      // no edge: never compared
    ];
    const guest = core({ companions: [{ name: 'Jordan', allergies: '' }, { name: 'Riley', allergies: '' }] });

    it('reorder + whitespace is not drift; a real difference is', () => {
        expect(stageDriftKeys(FIELDS, guest, { companions: ['Riley', ' Jordan '] })).toEqual([]);
        expect(stageDriftKeys(FIELDS, guest, { companions: ['Jordan'] })).toEqual(['companions']);
    });

    it('declared edges only — no saved answer, no source data, no payload', () => {
        expect(stageDriftKeys(FIELDS, guest, { hotelName: 'Sea Breeze' })).toEqual([]);
        expect(stageDriftKeys(FIELDS, {}, { companions: ['Jordan'] })).toEqual([]);
        expect(stageDriftKeys(FIELDS, guest, undefined)).toEqual([]);
    });

    it('a defaultFrom naming an Object.prototype key is not a declared edge (cdk#1285)', () => {
        const protoFields = [{ key: 'companions', defaultFrom: 'toString' }];
        expect(stageDriftKeys(protoFields, guest, { companions: ['Jordan'] })).toEqual([]);
    });
});

// --- cdk#1010: presentation rides the settings map --------------------------
import { stagePresentation } from './stages';

describe('stagePresentation (cdk#1010)', () => {
    it("reads settings.presentation === 'stepped'", () => {
        expect(stagePresentation({ settings: { presentation: 'stepped' } })).toBe('stepped');
    });
    it('absent settings, absent key, explicit flat, and junk are ALL flat — an old renderer can never meet a value it predates', () => {
        expect(stagePresentation({})).toBe('flat');
        expect(stagePresentation({ settings: {} })).toBe('flat');
        expect(stagePresentation({ settings: { presentation: 'flat' } })).toBe('flat');
        expect(stagePresentation({ settings: { presentation: 'sideways' } })).toBe('flat');
    });
});

// --- cdk#1012: the core-stage constants -------------------------------------
import { ATTENDANCE_KEY, CORE_STAGE_ID, DEFAULT_CORE_STAGE } from './stages';

describe('DEFAULT_CORE_STAGE (cdk#1012)', () => {
    it('pins the canonical shape both runtimes carry (the lambda copy is authoritative)', () => {
        expect(CORE_STAGE_ID).toBe('RSVP');
        expect(DEFAULT_CORE_STAGE.stageId).toBe(CORE_STAGE_ID);
        expect(DEFAULT_CORE_STAGE.core).toBe(true);
        // cdk#1014: the core confirms by default — todays RSVP mail, preserved.
        expect(DEFAULT_CORE_STAGE.settings.confirmation).toBe('generic');
        // Keyed, not positional (cdk#1171 inserted a question mid-list and the
        // old destructure silently re-pointed `party` at its neighbour).
        const byKey = Object.fromEntries(DEFAULT_CORE_STAGE.elements.map((e) => [e.key, e]));
        expect(DEFAULT_CORE_STAGE.elements.map((e) => e.key)).toEqual([
            ATTENDANCE_KEY, 'hasFoodRestrictions', 'foodRestrictionsText', 'companions',
        ]);
        expect(byKey[ATTENDANCE_KEY]).toMatchObject({ type: 'boolean', required: true, core: true });
        // cdk#1171: the dietary flag and its free text are BOTH engine questions
        // now — a guest can say what the restriction is, not just that one exists.
        expect(byKey.hasFoodRestrictions).toMatchObject({ type: 'boolean' });
        expect(byKey.foodRestrictionsText).toMatchObject({ type: 'text', maxLength: 500 });
        expect(byKey.companions).toMatchObject({ type: 'repeatingGroup' });
        expect(byKey.companions.subFields?.map((sf) => sf.key)).toEqual(['name', 'allergies']);
        // Identity stays with the shell (A6): no name/email questions here.
        expect(DEFAULT_CORE_STAGE.elements.some((e) => /email|firstName|lastName/.test(e.key))).toBe(false);
    });
});

// --- cdk#1016: resolvers prefer the core-stage response -----------------------
describe('companion resolvers core precedence (cdk#1016)', () => {
    it('stages.RSVP.companions only; empty core list is an answer; the legacy map is never read', () => {
        const both = legacy({ companions: [{ name: 'Legacy Kid' }] },
                            core({ companions: [{ name: 'Core Kid' }] }));
        expect(resolvePrefillSource('rsvp.companionNames', both)).toEqual(['Core Kid']);
        const emptyCore = legacy({ companions: [{ name: 'Legacy Kid' }] },
                                 core({ companions: [] }));
        expect(resolvePrefillSource('rsvp.companionNames', emptyCore)).toBeUndefined();
        const legacyOnly = legacy({ companions: [{ name: 'Legacy Kid' }] });
        expect(resolvePrefillSource('rsvp.companionNames', legacyOnly)).toBeUndefined();
    });
});

// --- the step photo ----------------------------------------------------------
import { MAX_STAGE_IMAGE_URL, coreStageFallback, stageImageUrl } from './stages';

describe('stageImageUrl (the step photo reader)', () => {
    it('returns the trimmed https URL a definition carries', () => {
        expect(stageImageUrl({ imageUrl: 'https://cdn.example/assets/e-1/a.jpg' }))
            .toBe('https://cdn.example/assets/e-1/a.jpg');
        expect(stageImageUrl({ imageUrl: '  https://cdn.example/a.jpg \n' }))
            .toBe('https://cdn.example/a.jpg');
    });

    it('reads a missing definition or a missing photo as no photo', () => {
        expect(stageImageUrl(undefined)).toBeUndefined();
        expect(stageImageUrl(null)).toBeUndefined();
        expect(stageImageUrl({})).toBeUndefined();
        expect(stageImageUrl({ imageUrl: '' })).toBeUndefined();
        expect(stageImageUrl({ imageUrl: '   ' })).toBeUndefined();
    });

    // Config is untrusted: only an absolute lowercase-https URL may reach an
    // <img src>. Each of these is a value a hostile or broken config could hold.
    it.each([
        ['a non-string', 42],
        ['an object', { href: 'https://cdn.example/a.jpg' }],
        ['http', 'http://cdn.example/a.jpg'],
        ['an uppercase scheme', 'HTTPS://cdn.example/a.jpg'],
        ['javascript:', 'javascript:alert(1)'],
        ['data:', 'data:image/png;base64,AAAA'],
        ['protocol-relative', '//cdn.example/a.jpg'],
        ['a relative path', '/assets/e-1/a.jpg'],
        ['https with no host', 'https://'],
        ['https with an empty host', 'https:///a.jpg'],
        ['an inner space', 'https://cdn.example/a b.jpg'],
        ['an inner tab', 'https://cdn.example/a\tb.jpg'],
        ['an inner newline', 'https://cdn.example/a\nb.jpg'],
    ])('refuses %s', (_name, value) => {
        expect(stageImageUrl({ imageUrl: value })).toBeUndefined();
    });

    // The value is a cross-repo contract: the stages Lambda's MAX_IMAGE_URL and
    // the README both say 2048. A drift here would render URLs the Lambda
    // refuses, or hide photos it stored.
    it('MAX_STAGE_IMAGE_URL is 2048', () => {
        expect(MAX_STAGE_IMAGE_URL).toBe(2048);
    });

    it('bounds the length at MAX_STAGE_IMAGE_URL, measured after the trim', () => {
        const head = 'https://cdn.example/';
        const exact = head + 'a'.repeat(MAX_STAGE_IMAGE_URL - head.length);
        expect(exact).toHaveLength(MAX_STAGE_IMAGE_URL);
        expect(stageImageUrl({ imageUrl: exact })).toBe(exact);
        expect(stageImageUrl({ imageUrl: `  ${exact}  ` })).toBe(exact);
        expect(stageImageUrl({ imageUrl: `${exact}a` })).toBeUndefined();
    });

    it('the default core stage carries no photo — a host adds one', () => {
        expect(stageImageUrl(coreStageFallback())).toBeUndefined();
    });
});

// --- cdk#2802: the open-event core step --------------------------------------
describe('coreStageFallback(preset) (cdk#2802)', () => {
    const companions = (def: { elements?: StageElement[] }) =>
        def.elements?.find((el) => !isDisplayBlock(el) && el.key === 'companions') as
            StageQuestion | undefined;

    // The server's guest_core.default_core_stage('inclusivus') serves the same
    // step with companions capped at guest_core.OPEN_EVENT_COMPANIONS_DEFAULT
    // (4); the lambda copy is authoritative, and this pins the mirror of it.
    it('an inclusivus event caps companions at the server default of 4', () => {
        expect(companions(coreStageFallback('inclusivus'))?.maxEntries).toBe(4);
    });

    it('differs from the canonical step only in that cap', () => {
        const open = coreStageFallback('inclusivus');
        const canonical = coreStageFallback();
        delete companions(open)?.maxEntries;
        expect(open).toEqual(canonical);
    });

    it('is a fresh copy each call, and leaves DEFAULT_CORE_STAGE untouched', () => {
        const first = coreStageFallback('inclusivus');
        const second = coreStageFallback('inclusivus');
        expect(first).not.toBe(second);
        expect(first.elements).not.toBe(second.elements);
        expect(companions(first)).not.toBe(companions(second));
        expect(companions(first)?.subFields).not.toBe(companions(second)?.subFields);
        companions(first)!.maxEntries = 20;
        companions(first)!.subFields![0].label = 'Changed';
        expect(companions(second)?.maxEntries).toBe(4);
        expect(companions(second)?.subFields?.[0].label).toBe('Name');
        expect('maxEntries' in DEFAULT_CORE_STAGE.elements[3]).toBe(false);
        expect(DEFAULT_CORE_STAGE.elements[3].subFields[0].label).toBe('Name');
    });

    it.each([
        ['no argument', []],
        ['undefined', [undefined]],
        ['null', [null]],
        ["'exclusivus'", ['exclusivus']],
        ['an unknown preset', ['open']],
        ['a differently cased preset', ['Inclusivus']],
    ] as const)('%s returns the canonical step, with no cap', (_name, args) => {
        const def = (coreStageFallback as (...a: readonly unknown[]) => StageDefinition)(...args);
        expect(def).toEqual(coreStageFallback());
        expect(companions(def)).toBeDefined();
        expect('maxEntries' in companions(def)!).toBe(false);
    });
});
