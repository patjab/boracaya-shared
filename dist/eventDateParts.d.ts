export declare const isEventDate: (value: unknown) => value is string;
export declare const canonicalTimeZones: () => readonly string[] | null;
/**
 * zone.tab names that V8 (Chrome, Edge, Android WebView, Node) reports under
 * ICU's legacy ids: `Intl.supportedValuesOf('timeZone')` lists only the legacy
 * spelling (Asia/Calcutta) and `resolvedOptions().timeZone` echoes it back.
 * The backend accepts only zone.tab names, so without this list a stored
 * `Asia/Kolkata` failed `isEventTimeZone` in Chromium and the event silently
 * ran on UTC days (shore#506). The legacy ids are not listed: each engine says
 * which spelling it uses, so the reverse map is read from it.
 */
export declare const ENGINE_RENAMED_ZONES: string[];
/** The engine's own spelling of a zone, or null when it cannot format it. */
export declare const engineZoneId: (timeZone: string) => string | null;
/** Canonical IANA region identifier, with UTC as the explicit safe fallback. */
export declare const isEventTimeZone: (value: unknown) => value is string;
export declare const partsOf: (date: string) => [number, number, number];
export declare const dateKeyAt: (instantMs: number, timeZone: string) => string;
