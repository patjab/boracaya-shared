# boracaya-shared
Shared API constants, types, and hooks for Boracaya apps

## Version 10 migration

Version 10 makes `StageFormRenderer.messages` and `WizardShell.messages`
required. This is intentionally a major release: there is no implicit English
fallback after upgrading. Add each consumer's typed, localized renderer copy
before changing its shared dependency. The exact call sites and message fields
are documented in
[the renderer-message migration](docs/renderer-message-migration.md).

## Version 14

Version 14 removes the faces GPU box's contract, which left with the box
(shared#203, cdk#2417): the `FACES_CONTROL` and `FACES_BOX` host getters, the
`faces-control` host from the token allowlist, and the box-era `FacesApi`
builders (`suggestions`, `dismissSuggestion`, `unmatched`, `assignUnmatched`,
`dismissUnmatched`, `runById`, `queue`, `queueClaim`, `queueProgress`,
`queueComplete`, `ingest`). No consumer imported any of them.

## Version 14.1: the step photo

A stage definition gains one optional field, `imageUrl`: a host-uploaded photo
shown with the step's form. It belongs to the step, so the core RSVP step and
every extra step carry it the same way; nothing about it is RSVP-specific.

- `stageImageUrl(definition)` (`boracaya-shared/domain`) is the one reader.
  Config is untrusted, so it returns the URL only when it is an absolute
  lowercase `https://` URL with no whitespace, at most `MAX_STAGE_IMAGE_URL`
  (2048) characters after trimming. Anything else reads as "no photo". Never
  put `definition.imageUrl` in an `<img src>` directly.
- The stage PATCH sets, replaces or clears the reference (`imageUrl: null`
  clears it). `AdminEventApi.stageImage(eventId, stageId)` is the unlink
  route, `DELETE /events/{eventId}/stages/{stageId}/image`: it deletes the
  backing object and then clears the field, like the event-image unlink.
- The upload is the existing organizer asset presign (`AdminEventApi.assets`).

## Version 14.2: required answers, decimals, safe seeds, bounded batches

Four additions from the 2026-11-14 audit (epic boracaya-cdk#2583). Nothing is
removed or renamed, and every new message field is optional.

- **Required-answer completeness** (shore#686, shore#704), exported from
  `boracaya-shared/domain` and `boracaya-shared/forms`:
  `stageAnswersComplete(elements, values)` is true when a stage may be
  submitted, and `stageAnswerGaps(elements, values)` lists why not, as
  `{ kind: 'unanswered', key }` or
  `{ kind: 'subField', key, entry, subField }`. They look only at the
  questions the guest can see now (`visibleStageElements`: not adminOnly,
  revealed, not cut off by a "No" on the core gate). A required question needs
  a real value (`false` and `0` count; `''`, `[]`, `null` and `undefined` do
  not). A repeating-group entry that holds any value needs every sub-field its
  definition marks `required` (`entryMissingSubFields(subFields, entry)`); an
  entry that holds nothing is complete, because consumers drop it. A required
  group needs one entry that holds a value. The renderer's stepped Next uses
  the same rule, so a consumer that gates its own submit on
  `stageAnswersComplete` agrees with it in both presentations.
- The renderer marks a required sub-field left empty in a filled entry as
  invalid, with `StageFormRendererMessages.requiredSubFieldMessage` as its
  inline reason when the consumer supplies it.
- **Decimal numbers** (shore#716): number inputs carry `step="any"` and
  `inputmode="decimal"`, so a natively validating `<form>` accepts 2.5.
- **Separator-safe prefill seeds** (boracaya-cdk#2635): every item the
  `rsvp.*` resolvers emit has its commas replaced by `;`
  (`Ana Cruz (nuts; shellfish)`), so the comma-separated list input cannot
  split one seeded companion into two. `prefill.py` in the stages Lambda
  applies the same rule.
- **Byte-bounded reporter batches** (boracaya-cdk#2661): a flush splits by
  UTF-8 bytes as well as by count, so no POST body passes `MAX_BATCH_BYTES`
  (30 KiB, under the ingest's 32 KiB); `MAX_REPORT_BYTES` (8 KiB) is now
  measured in UTF-8 bytes too. Both are exported from `boracaya-shared/client`.

## Version 14.3: roster pages, wall moderation, field errors, per-app sign-in

Additions for the organizer and guest apps. Nothing is removed or renamed, and
every new field and parameter is optional. One union grows a case: see the
identity item.

- **Open sign-ups switch** (cdk#2773): `PublicEventMetadata`,
  `AdminEventMetadata` and `EventConfigureFields` (the configure PATCH body)
  carry `openSignupsPaused?: boolean | null`. Only `true` means the open event
  is not taking new sign-ups (`POST /rsvp/open` then refuses with
  `SIGNUPS_PAUSED`); absent, `false` and `null` mean it is. Read it with
  `=== true`.
- **Roster pages** (cdk#2772), in `boracaya-shared/api` and
  `boracaya-shared/domain`: `AdminEventApi.rosterPage(eventId, cursor?)` reads
  one page (no cursor is the first page); pass the previous page's
  `nextCursor` until it is `null`. Each answer is a `RosterPage<Item>`
  (`preset`, `capacity`, `items`, `nextCursor`). The bare `roster` URL still
  answers the whole roster when it fits one page, and a larger one with 413
  and `ROSTER_TOO_LARGE_CODE`.
- **Reply codes** (cdk#2773, cdk#2801, cdk#2803, cdk#2826):
  `GUEST_REPLY_REFUSAL_CODES` names the stable `code` of each guest-lane
  refusal (`ATTENDANCE_REQUIRED`, `ATTENDANCE_BLOCKED`, `SIGNUPS_PAUSED`,
  `ANSWER_REQUIRED`, `ANSWER_INVALID`, `ANSWER_NOT_STORABLE`, `RSVP_CLOSED`,
  `NAME_IS_EVENT_NAME`), typed as `GuestReplyRefusalCode`. A party removal
  may also bar the guest from replying yes again
  (`AttendanceRemovalRequest.block`, echoed as `AttendanceRemoval.block`;
  the roster entry's `attendanceBlocked` is an `AttendanceBlock`).
- **Wall moderation** (cdk#2774): `AdminEventApi.pulseModeration(eventId,
  cursor?)` reads every post, newest first, hidden ones included, as a
  `PulseModerationPage` of `PulseModerationPost`s (a `PulsePost` plus
  `hidden`, `hiddenAt`, `hiddenBy` and the author's `PulseAuthorRow`).
  `AdminEventApi.pulsePost(eventId, postId)` takes a PATCH
  `PulsePostModerationRequest` (`{ hidden: true }` hides the post from every
  guest and public read, `{ hidden: false }` restores it).
  `PULSE_MODERATION_REFUSAL_CODES` names its refusals. Both routes are in
  `ApiRoutes`.
- **Field errors** (cdk#2826): `ApiError.field` carries a non-2xx JSON body's
  `field` beside its `code` (the question key on `ANSWER_REQUIRED`, for
  example); `sendJson` fills it. `StageFormRenderer` takes
  `fieldErrors?: Readonly<Record<string, string>>`, the consumer's reason per
  question key: a key that names a shown question marks it invalid and shows
  the text, linked by `aria-describedby`. Other keys are ignored, and without
  the prop the form renders as before.
- **Google client per app** (cdk#2779), in `boracaya-shared/identity` and
  `boracaya-shared/ui`: `initAuth(app?: AuthApp)` and
  `<GoogleSignInButton app>` pick the Google client for `'checkin'` (the
  guest site), `'admin'` (the organizer console) or `'operator'` (the
  operator console). A call without an app keeps the client last asked for,
  or `'admin'` when none was. The guest site and the organizer console keep
  the environment's existing client; the operator entry uses it too until the
  operator client exists, and switching it is a one-line change that ships
  with the same value in the CDK.
- **Identity credentials** (cdk#2759), in `boracaya-shared/identity`:
  `claimIdentity` takes `previousCredential`, a Google ID token for the
  account the invitation is linked to now or was linked to last. A claim that
  needs it returns the new `{ kind: 'previousAccountRequired' }`, with
  `invalid: true` when the one sent did not verify and `mismatch: true` when
  it is for neither account; exhaustive `switch (result.kind)` handlers need
  the new case from 14.3.0 on. `unlinkIdentity(eventId, credential?)` sends a
  Google ID token for the linked account when the server asks for one; a
  refusal over it returns `{ kind: 'error', credential }` with an
  `UnlinkCredentialProblem` (`'required'`, `'invalid'` or `'mismatch'`). When
  an unlink answer carries a session for the same guest, it replaces the
  cached one.
- **Reporter redaction order** (cdk#2840): `scrub` runs its rules in one
  documented order, shared with the CDK's telemetry ingest through
  `src/scrubVectors.json`: `Bearer` values; the query and fragment of a URL
  or path (`?[query]`); credential parameters (`invite`, `Policy`,
  `Signature`, `X-Amz-*` and the like, as `name=[token]`); JWTs; email
  addresses, including a percent-encoded `@`; `/invites/<uuid>` ids
  (`/invites/{id}`); and bare 43-character keys. Scrubbing a scrubbed text
  changes nothing.
- **Open-event RSVP step** (cdk#2802): `coreStageFallback(preset?)` takes the
  event's `EventPreset`; for `'inclusivus'` the companions question carries
  `maxEntries: 4`, the server's cap on an open event's unedited step. Any
  other preset, and no argument, return the same step as before.

## Version 14.4: event field limits, organizer token scope, smaller guest graphs

Nothing is removed or renamed, and the only type changes are two new optional
fields. One request changes on the wire: see the token item.

- **Event field limits** (`boracaya-shared/domain`, `boracaya-shared/node` and
  the root): the platform refuses an event write whose field breaks its rule
  with a 400, `code` from `EVENT_FIELD_ERROR_CODES` (`EVENT_FIELD_TOO_LONG`,
  `EVENT_FIELD_TOO_LARGE`, `EVENT_FIELD_NOT_TEXT`,
  `EVENT_FIELD_CONTROL_CHARACTERS`). The limits, for a form to show and check
  before a save:
  - `EVENT_FIELD_MAX_CHARS`: `eventDisplayName` 120 (one line, no control
    characters), `tagline` 500, `theme` 100, `heroImageUrl` and
    `finishedEventImageUrl` 2048, `blockHotelName`, `blockHotelArea` and
    `extraAttendanceLabel` 200. Count with `eventFieldChars(text)` (Unicode
    code points, whitespace included), not `.length`.
  - `EVENT_FIELD_MAX_BYTES`: `vocabulary` and `style` 16 KiB, `pulse` 32 KiB,
    measured by `eventFieldBytes(value)`: the UTF-8 bytes of the compact JSON
    as the server stores it, where a non-integer number (`0.5`, `1e+21`) is a
    quoted decimal string and so counts 2 bytes more than `JSON.stringify`
    writes it.
  - `MAX_HOTEL_AREA_OPTIONS` (50) entries of `hotelAreaOptions`, each at most
    `MAX_HOTEL_AREA_OPTION_BYTES` (512) by `eventFieldBytes`.
- **Why a removal's notice was not sent**: `AttendanceRemoval` (the roster
  entry's removal, the removal's 201 and a replay's 200) carries optional
  `notificationSkipped?: RemovalNotificationSkip` (`'send-cap' | 'send-budget'`)
  beside `notificationStatus: 'failed'` when a send bound held the notice back:
  the notifier's send window, or the organizer's daily recipient budget (the
  removal is still applied). Absent otherwise; a client that reads only
  `notificationStatus` keeps working.
- **claimIdentity error codes** (`boracaya-shared/identity`): an error result
  now carries the server's error code when one is given:
  `{ kind: 'error', code?: string }`, with `code` read from a non-2xx answer's
  JSON body when it holds a non-empty string `code`. Every other outcome is
  unchanged, and a network failure or a body without a code is still a plain
  `{ kind: 'error' }`.
- **The organizer token stays off public-api**: `getJson`, `sendJson` and
  `useApi` attach the organizer's Google ID token only where the new
  `isOrganizerApiUrl(url)` (`boracaya-shared/identity`) holds: every
  `isPlatformApiUrl` host except public-api, whose routes are anonymous or take
  a guest session the caller passes in `headers` (that still goes). An app
  that attaches the token in its own fetch wrapper should ask
  `isOrganizerApiUrl` too.
- **Reporter redaction in linear time**: `scrub` finds the same JWTs and
  addresses as before (the `src/scrubVectors.json` table is unchanged), with
  one match attempt per run of word characters, so a very long token-like
  string in an error message no longer stalls the page while it is reported.
- **Smaller guest graphs**: `claimIdentity` and `unlinkIdentity` moved out of
  the session module into their own (`identityLink`), and `eventDayWindow`
  out of `eventDate` into its own. The names, signatures and entries are
  unchanged (the `dist/eventDate` alias keeps `eventDayWindow` until 15.0). A
  code-split app that calls them only from a lazy route now loads them only
  there; `test:exports` checks that with a Rollup build.

## Version 14.4.1: every response body is read

A patch release. No export, signature, type, thrown error or result changes.

- **Every response's body is read before it is dropped**: `getJson` reads the
  body of a non-2xx before it throws its `ApiError` (an `expect`ed status
  included), `useApi` before it throws `HTTP <status>`, and the guest-session
  calls (`exchangeInvitationToken`, `exchangeLegacyInvite`, `loginNoEvent`,
  `refreshGuestSession`, `claimIdentity`, `unlinkIdentity`) before they answer
  from the status alone. The error reporter reads the endpoint's answer to a
  batch. Chromium keeps a fetch whose response carries
  `Cache-Control: no-store` open for the life of the document until its body
  is read, so a page-load idle wait (Playwright's `networkidle`) never ended
  on a page that took such an answer. The body is read with `text()`, not
  cancelled (the browser reports a cancel as a failed request), and a body
  that cannot be read leaves the result as it was.
- **Size**: about 20 bytes gzip on a graph that holds `getJson`, a little more
  with the guest-session calls; the ESM bootstrap fixture in
  `docs/tree-shaking.md` is 19 bytes gzip larger.

## Version 15: eventDayWindow leaves the eventDate alias; event field vectors

A major release because one name leaves one subpath: the `dist/eventDate`
compatibility alias (with or without `.js`) no longer exports `eventDayWindow`.
No consumer imports it there. Every other export, signature, type and result
is unchanged.

- **`eventDayWindow` from its own module**: the `eventDate` module no longer
  re-exports it. `boracaya-shared/domain`, `boracaya-shared/node` and the root
  export it straight from its own module, so imports from them are unchanged;
  an import from `boracaya-shared/dist/eventDate` moves to
  `boracaya-shared/domain`. With the re-export, Rolldown stopped merging the
  common chunks of an app that formats dates up front and calls
  `eventDayWindow` only from a lazy route into the app's entry (in one app, 29
  files on first load instead of 13). Such an app no longer needs a chunk group
  of its own for this package's date modules.
- **Event field vector table**: `src/eventFieldVectors.json` ships in the
  package. Like `src/scrubVectors.json` it has no `exports` entry, so an
  `import` or `require` of it fails with `ERR_PACKAGE_PATH_NOT_EXPORTED`: read
  it by path, as `src/eventFieldVectors.json` in the folder of
  `require.resolve('boracaya-shared/package.json')`. It lists field values with
  the counts the platform's event-write validation gives them, as
  `{ name, value, bytes, chars? }`: `bytes` is `eventFieldBytes(value)` and
  `chars`, on a text value only, `eventFieldChars(value)`. This package's tests
  read it, and it is there for the platform's tests to read as well. The cases
  cover ASCII; 2-, 3- and 4-byte UTF-8; characters past U+FFFF (two UTF-16
  units each); emoji sequences; combining marks, decomposed Hangul, a ligature
  and full-width letters (nothing is normalized); leading, trailing and
  invisible whitespace (nothing is trimmed); JSON escapes; and non-integers,
  which count as quoted decimals. A reader parses a non-integer as a decimal,
  as the event writes do. Every number in the file is written as
  `JSON.stringify` writes it, and every character past ASCII as a `\u` escape.
- **`claimIdentity` no longer lists `LINK_CONFIRMATION_REQUIRED`**; an error
  result still carries any code a server sends as `code`, so a 403 with this
  one reads as `{ kind: 'error', code: 'LINK_CONFIRMATION_REQUIRED' }`, as
  before.

## Version 15.1: percent escapes in addresses and parameters

A minor release: `scrub` (`boracaya-shared/client` and the root) gives a
different result for more kinds of text. No name is removed, and no export,
signature or type changes.

- **A local part reads the escapes of its own characters**: the address rule
  reads a local part as `[\w.+'~-]` and the percent escapes of `.`, `+`, `-`,
  `_`, `'` and `~` (`%2E`, `%2B`, `%2D`, `%5F`, `%27`, `%7E`, in either case,
  also encoded twice: `%252B`). So `fixture%2bguest@example.com` and
  `mary.o'brien@example.com` each become `[email]`, and
  `/accounts/ACCT%23fixture.guest%2Btag%40example.com/` becomes
  `/accounts/ACCT%23[email]/`. Before, an escape ended the local part and the
  text before it was kept (`fixture%[email]`).
- **Any other escape ends a local part, as its character would**, and no local
  part starts inside an escape, so the words before an address stay:
  `Could%20not%20deliver%20the%20invite%20to%20fixture%40example.com` becomes
  `Could%20not%20deliver%20the%20invite%20to%20[email]`, and two messages that
  differ before the address keep different text and fingerprints. Right before
  the `@`, an escape no local part reads is the local part itself
  (`fixture%5E@example.com` becomes `fixture[email]`), so the domain after it
  still goes.
- **A quote before an address stays**: a local part does not start with a
  quote and a domain holds none, so `'fixture@example.com'` becomes
  `'[email]'`, `{'email':'fixture@example.com'}` becomes
  `{'email':'[email]'}` and `q=%27fixture%40example.com%27` becomes
  `q=%27[email]%27`. A quote right after a local-part character is part of the
  local part and goes with the address, and so does a word glued to the local
  part by a quote (`it's'fixture@example.com` becomes `[email]`).
- **A URL or a path that such a quote split**: a quote ends a URL or a path
  for the query rule, so an address that takes the quote joins the two halves,
  and the query or fragment after the address goes in the same pass:
  `GET /guests/mary.o'brien@example.com?event=evt-1` becomes
  `GET /guests/[email]?[query]`, where 15.0 kept `mary.o'` and the query. A
  credential value right before such a fragment goes whole as well:
  `/guests/o'brien@example.com/invite=abc123#rsvp` becomes
  `/guests/[email]/invite=[token]`.
- **One rule for every form of the `@`**: the address rule reads an `@` that is
  literal or percent-encoded once or twice (`%40`, `%2540`), and a dot in the
  domain that is literal or encoded as `%2E` or `%2e`, so
  `fixture%40example%2Ecom`, `fixture@example%2Ecom`,
  `fixture.guest%2540example.com` and `fixture%252Bguest%2540example.com` each
  become `[email]`. The domain reads no other escape, so an encoded path after
  an address stays (`fixture%40example.com%2Fpath` becomes `[email]%2Fpath`).
  One rule reads them all, so the leftmost address in a text goes first.
- **Two addresses written together**: when the first address's domain runs
  straight into the second one's local part, the address rule reads the pair
  as one address up to the second `@`, and an `@`, `%40` or `%2540` and a
  domain right after a replaced address go with it. So
  `fixture%40example.com.other@example.org`,
  `fixture@example.com%2Eother@example.org` and
  `fixture%40example%2Ecom%2Eother%40example.org` each become `[email]`.
  Between the two, a character no domain holds (`'`, `~`, `+`, or an escape
  other than `%2E`) ends the first address, and each goes on its own:
  `fixture%40example.com'other@example.org` becomes `[email]'[email]`, and
  `fixture%40example.com~other@example.org` becomes `[email][email]`.
- **A credential parameter with an encoded `=`**: the parameter rule reads
  `%3D` and `%253D` (either case) as well as `=`, and a name after a percent
  escape as well as after a word boundary, so `invite%3D<key>` becomes
  `invite%3D[token]` and `next=%2Fe%3Finvite%3D<key>%26lang%3Den` becomes
  `next=%2Fe%3Finvite%3D[token]`. The value runs to a literal `&`, `#`, space,
  quote or parenthesis, as one after `=` does, so the rest of an encoded URL
  after it goes with it. `%3D` after any other name stays (`page%3D2`).
- **A key glued to an escape**: a bare 43-character key right after a percent
  escape is measured without the escape's hex digits, which stay, so
  `next%3D<key>` becomes `next%3D[token]` and `next%253D<key>` becomes
  `next%253D[token]`. A run is still measured as it is first, so a key that
  15.0 replaced is still replaced.
- **What reads as an address**: the address rules change only text with an
  `@`, `%40` or `%2540` before a domain of two or more labels. An encoded path
  segment, a query, words joined by `%20`, an encoded dot or a double-encoded
  escape with no such `@` stays as it was. Text that has one reads as an
  address whether it is one or not: `photo%40night%2Ejpg`,
  `host%40db1%2Einternal` and `50%2540pct.done` each become `[email]`. The
  rules stay linear in the length of the text, and scrubbing a scrubbed text
  still changes nothing. A text the 500-character cap cut, in this version as
  in earlier ones, may change once more on a second scrub, and only by
  removing more: the cut can end the text with the first 43 characters of a
  longer run, which the second scrub reads as a key.
- **What the rules do not read**: text of these kinds stays as it is, or is
  read only in part, each for the reason given:
  - an `@` or a dot encoded three times (`%252540`, `%25252E`), and a dot
    encoded twice in a domain (`%252E`): `fixture.guest%252540example.com` and
    `fixture%40example%252Ecom` stay, and `fixture%40example.com%252Eother`
    becomes `[email]%252Eother`. URL encoders (`encodeURIComponent`,
    `URLSearchParams`) leave a dot as it is and encode an `@` once at each
    level, so an address in a URL carried inside another one reads `%2540`
    with literal dots, which the rules read; these forms need a third level,
    or an encoder that escapes dots, applied twice;
  - a character outside ASCII ends what the rules read, raw or percent-encoded
    as UTF-8: `fixtüre@example.com` becomes `fixtü[email]`,
    `f%C3%BCxture%40example.com` becomes `f%C3%BC[email]`,
    `fixture@bücher.example` and `fixture%40b%C3%BCcher.example` stay, and
    `fixture@example.bücher` becomes `[email]ücher`. So does a format
    character next to the `@` (a zero-width space, U+200B, or a soft hyphen,
    U+00AD), and a full-width at sign (`＠`, U+FF20) is no `@`: such text
    stays. The browser and the CDK's ingest must read a text the same way, and
    their pattern engines share no class beyond ASCII: JavaScript's `\w` is
    ASCII, Python's takes the letters of every script, and Python's `re` has
    no `\p{L}`. A domain in its ASCII form (`fixture@xn--bcher-kva.example`)
    goes whole;
  - the other characters a local part may hold, such as `!`, `=`, `&` and `^`,
    raw or encoded, end it: `fixture!guest%40example.com` becomes
    `fixture![email]`. They also join words and parameters in messages and URLs
    (`x=1&y=2`), so a local part that read them would take the words and
    parameters before an address with it;
  - a local part written as escaped letters keeps all but its last escape:
    `%66%69%78%74%75%72%65%40example.com` becomes `%66%69%78%74%75%72[email]`.
    An escape of a letter is no escape of a local-part character, so it ends
    the local part as any other escape does; URL encoders leave letters as
    they are, so only an encoder that escapes every character writes them;
  - a local part that starts with two hex digits right after a bare `%` or a
    `%25` keeps those two: `100%beef@example.com` becomes `100%be[email]`, and
    `q=%25dave%40example.com` becomes `q=%25da[email]`. The rules read `%be` as
    an escape, and `%25da` as one encoded twice, and no local part starts
    inside an escape, which is what keeps `to%20` in
    `to%20fixture%40example.com`. Version 15.0 removed those two characters
    with the address (and, in the second, the `25` before them): it gave
    `100%[email]` and `q=%[email]`;
  - a one-letter prefix before a quoted address, as in a Python or SQL
    literal, goes with the address and its opening quote:
    `b'fixture@example.com'` becomes `[email]'`. A local part may hold a `'`
    (`mary.o'brien`), so the letter and the quote read as the start of the
    local part. The address goes whole; only the quotes differ from
    `'fixture@example.com'`, which becomes `'[email]'`;
  - an encoded `&`, `#` or space does not end a value after an encoded `=`,
    which runs on to a literal stop: `Invalid%20invite%3Dexpired%20for%20event`
    becomes `Invalid%20invite%3D[token]`, and two messages that differ only
    after such a value read the same. An escape is no stop because a later
    rule may take an escape, or its hex digits, and the result would then not
    be a fixed point.
- **Vector table**: `src/scrubVectors.json` carries these cases, and one case
  from 15.0 changes: `from p%40ana.cruz@example.com today` now becomes
  `from [email] today` (it was `from p%[email] today`), as `p%40ana.cruz` and
  `@example.com` read as two addresses written together. The CDK's telemetry
  ingest applies the same rules and is tested against the same table.

## Supported package surfaces

The package publishes native ESM and CommonJS compatibility output. New
frontend code should use one of the explicit subpaths; the root remains
supported for existing imports but intentionally exposes the complete legacy
surface.

| Subpath | Responsibility | React / MUI |
| --- | --- | --- |
| `boracaya-shared/bootstrap` | Shore-safe public endpoints, reads, environment/site links, and shell contracts | No |
| `boracaya-shared/api` | Public, guest, admin, account, invite, and Faces endpoint builders | No |
| `boracaya-shared/client` | Fetch, parse, guarded-state, and cache primitives | No |
| `boracaya-shared/identity` | Browser/admin and guest identity operations, without UI controls | No |
| `boracaya-shared/domain` | Plain event, About, Pulse, stage, style, date, and utility contracts | No |
| `boracaya-shared/browser` | Explicit DOM/window capabilities | No |
| `boracaya-shared/forms` | `StageFormRenderer`, `WizardShell`, and their message contracts | Yes |
| `boracaya-shared/ui` | Generic ErrorBoundary, Google sign-in control, and unsaved guard UI | Yes |
| `boracaya-shared/hooks` | Shared React hooks | React |
| `boracaya-shared/node` | Node-safe aggregate of domain and endpoint contracts | No |
| `boracaya-shared/switchboard` | Switchboard design tokens: the Bench and Arcade faces, fonts | No |

The explicit `dist/routes`, `dist/about`, and `dist/eventDate` aliases (with or
without `.js`) remain temporarily supported for existing fleet imports. New
code should use `api` or `domain`; the aliases can be removed only after those
consumers migrate. Since 15.0 the `dist/eventDate` alias does not carry
`eventDayWindow`; import it from `domain`. Every supported subpath also has an
explicit `typesVersions` declaration mapping for TypeScript projects that still
use legacy `moduleResolution: "Node"`.

`sideEffects` is `false`: package modules do not mutate global state at import
time. Browser/storage/network behavior is invoked only through exported
functions or mounted components. The consumer fixtures enforce that bootstrap,
identity, forms, Node, and switchboard each retain only their intended graph; their current
before/after evidence is in [docs/tree-shaking.md](docs/tree-shaking.md).

Typical Shore imports:

```ts
import { GuestEventApi, PublicApi, getJson } from 'boracaya-shared/bootstrap';
import { guestAuthHeaders } from 'boracaya-shared/identity';
import type { AboutTree, PublicEventMetadata } from 'boracaya-shared/domain';
import { StageFormRenderer } from 'boracaya-shared/forms';
```

The consoles (Valet, Mission Control) read one Switchboard token table from
`boracaya-shared/switchboard` (mission-control#47) and build their own MUI
theme, theme-mode store, and face toggle from it; those stay in each console:

```ts
import { SWITCHBOARD_TOKENS, type SwitchboardFace } from 'boracaya-shared/switchboard';
```

`PublicApi` is the tree-shakeable Shore replacement for the public members of
the compatibility `ApiConstants` object. Admin consumers import
`AdminEventApi` from `boracaya-shared/api` (or `boracaya-shared/node` in Node).

## Guest identity claim (cdk#1763)

`claimIdentity` (`boracaya-shared/identity`) is the client for
`POST /events/{eventId}/auth/claim`. On the invite-session lane (`userId` set),
it proves the session by sending this guest's own session as
`Authorization: Bearer <guest JWT>`, through the same `guestAuthHeaders` the
reservations calls use. A claim never replaces a Google account that is already
bound. The server refuses with a 409 that has no `candidates`, and the client
returns that as `{ kind: 'unlinkFirst' }`. To switch accounts, call
`unlinkIdentity` and then claim again. A 409 that does name candidates is still
`{ kind: 'chooser' }`. Exhaustive `switch (result.kind)` handlers need the new
case from 11.3.0 on.

## Guest session refresh (shore#395)

`refreshGuestSession(eventId)` (`boracaya-shared/identity`) is the client for
`POST /events/{eventId}/auth/refresh` (`GuestEventApi.refresh`). It renews the
live guest session this tab holds for the event, including one minted by a
Google claim or login, which has no invitation token to re-exchange. The only
credential is the cached guest JWT, sent as `Authorization: Bearer <guest JWT>`.
The server takes it only while it is unexpired, bound to this event (or to no
event), still a member of the event, and not revoked by the host.

It never throws, and it returns a `GuestSessionRefresh`:

- `{ kind: 'ok', token, userId, linkedEmail, displayName? }`: the new session
  is cached. `userId` comes from the new JWT's `sub` (the body has no userId),
  so a merged identity renews as its canonical id.
- `{ kind: 'noSession' }`: no session is cached for this event, so nothing was
  sent.
- `{ kind: 'unauthenticated' }` (401): the session is missing, invalid or
  already expired. It cannot be renewed.
- `{ kind: 'unknown' }` (403): the guest is no longer on the list, or the host
  revoked the link. Handle it like `InvitationExchange`'s `unknown`.
- `{ kind: 'superseded' }`: the cached session changed while the request was in
  flight (a claim, a login, a sign-out or another exchange). Nothing was
  written, and the newer session stays.
- `{ kind: 'error' }`: a network failure, a 5xx, or any other answer. Safe to
  retry.

The 401 and 403 arms leave the cache as it was. Call `clearGuestToken` if the
app signs the guest out. Concurrent calls for one session share a single
request.

Since 11.4.0 the mint lanes (`exchangeInvitationToken`, `exchangeLegacyInvite`,
`claimIdentity` and `loginNoEvent`) also return `displayName` on `ok`
(shore#503). The field is present only when the server names the guest with a
non-empty string, so results from an older backend keep their old shape.

## Guest session cache

Each event's guest session is cached under its own key (shore#529), so a guest
who opens two events in one tab stays signed in to both. `clearGuestToken(eventId)`
drops only that event's session; `clearGuestToken()` with no event still drops
every event's. `guestTokenExpiresInSeconds(eventId)` reads that event's expiry;
with no event it reads the session the tab cached most recently. A session
cached in the old single slot is still read for its own event and moves to that
event's key on the next write.

When the browser blocks site storage (shore#491), a session the server minted
is held in memory for the life of the tab instead, so `guestAuthHeaders` keeps
sending it. `ensureGuestToken` and `hasGuestSession` never throw, and
`claimIdentity`, `loginNoEvent` and `unlinkIdentity` return `ok` whenever the
server succeeded, even if the session could not be persisted.

A session's expiry is judged on the device's own clock from when it was
received (shore#530): the cache records the token's lifetime (`exp - iat`,
read from the JWT) counted from receipt, so a device clock that is fast or slow
against the server no longer expires fresh sessions or keeps dead ones. The
30-second margin stays. An entry or token without `iat` falls back to `exp`.

A 403 is a refusal only when the auth service wrote it (shore#401): the body
`{ "error": "unknown invitation" }` is `unknown` and, on the legacy lane,
`{ "error": "invitation link replaced" }` is `replaced`. Any other 403, such as
the WAF's `/auth/` rate-limit block with its non-JSON body, is `error`, which is
safe to retry. This holds for `exchangeInvitationToken`, `exchangeLegacyInvite`
and `refreshGuestSession`, so a caller may treat `unknown` as definite and sign
the guest out of the event.

`guestLinkedEmail(eventId, userId)` resolves to the linked Google, or to `null`
only when the server confirmed that none is linked (shore#483). When the link
state cannot be known (no session could be minted after a 429, a 5xx or a
network failure, the id was refused, or an id is missing), it rejects. Show an
error with a retry on rejection, and do not offer Link: a claim binds the
incoming Google, and without the current one no "replace?" check can run.
Before 11.5.0 it resolved to `null` in all of these cases.

## Client error reporting (cdk#1495)

`report.ts` is the one funnel every browser-side failure passes through: the
`ApiError` throw sites and swallow sites in `data.ts` / `cache.ts` (through the
`apiObserver` seam, so the bootstrap graph stays small), `ErrorBoundary`, and
the window `error` / `unhandledrejection` handlers an app installs with
`onUncaughtErrors` from `boracaya-shared/browser`. An app enables it once at
bootstrap:

```ts
import { initReporter, addBreadcrumb, flushReports, report } from 'boracaya-shared/client';
import { onDocumentClick, onUncaughtErrors, pageTelemetryContext } from 'boracaya-shared/browser';

initReporter({
  app: 'valet',
  release: import.meta.env.VITE_RELEASE ?? 'local',
  endpoint: PublicApi.TELEMETRY_ERRORS,
  context: () => ({ ...pageTelemetryContext(), eventId, auth: { hasToken, expiresInS } }),
});
onUncaughtErrors({
  onError: (message, error) => report('uncaught', { message, stack: (error as Error)?.stack }),
  onRejection: (reason) => report('rejection', { message: String(reason) }),
  onPageHide: flushReports,
});
onDocumentClick((id) => addBreadcrumb({ type: 'click', detail: id })); // data-testid / input:<type> / tag[role] — never a label or text
```

Reports are batched (`keepalive` POSTs to `POST /telemetry/errors`), capped at
20 per page load, deduped by fingerprint, and PII-scrubbed inside the module
(emails, JWTs and bearer tokens are redacted from every free-text field; the
shape is a fixed key allowlist). Before `initReporter` runs — and in every
Node consumer — the funnel is a no-op. `report()` never throws.

## Renderer and wizard messages

Shared form UI has no built-in English product copy. Consumers must supply the
typed `StageFormRendererMessages` contract, including count and ARIA
formatters; this keeps pluralization and locale rules in each app's catalog.

```tsx
import {
  StageFormRenderer,
  type StageFormRendererMessages,
} from 'boracaya-shared/forms';

const messages: StageFormRendererMessages = {
  yesOptionLabel: t('common.yes'),
  noOptionLabel: t('common.no'),
  listSeparatorHint: t('forms.separateWithCommas'),
  addEntryActionLabel: t('forms.addAnother'),
  requiredIndicator: t('forms.requiredIndicator'),
  requiredFieldLabel: t('forms.requiredFieldLabel'),
  formatRemoveEntryActionLabel: ({ fieldLabel, entryNumber }) =>
    t('forms.removeEntry', { fieldLabel, entryNumber }),
  wizard: {
    backActionLabel: t('common.back'),
    nextActionLabel: t('common.next'),
    formatStepCount: ({ stepNumber, stepCount }) =>
      t('forms.stepCount', { stepNumber, stepCount }),
  },
};

<StageFormRenderer messages={messages} values={values} onChange={onChange} />;
```

The same `WizardMessages` value is passed directly to `WizardShell` when it is
used outside `StageFormRenderer`. The three known consumer call sites and the
catalog additions they require are listed in
[docs/renderer-message-migration.md](docs/renderer-message-migration.md).

## Distribution freshness

`npm run build` first removes the complete `dist/` tree, then regenerates
CommonJS, ESM, declaration files, and the tree-shaking report. Cleaning before
the CommonJS pass prevents deleted source modules from surviving in published
tarballs. CI rejects drift in `dist/` or `docs/tree-shaking.md`.

`npm run test:exports` compiles modern bundler fixtures and a legacy Node
resolution fixture, audits ESM and CommonJS retention, loads every export
through both runtime conditions, validates all `typesVersions` targets, and
checks the npm pack manifest.

## Data-access layer (#28)

One seam for every screen's fetch + auth + parse + error handling, replacing the
per-screen hand-rolled versions that drifted (the admin#69 forever-spinner class).
All of it is exported from the package root.

**Call primitives** (`src/data.ts`, plain TS — safe to import in Node):

- `getJson<T>(url, { label?, headers? })` — GET, ok-guard, JSON parse. Attaches the
  signed-in Google token automatically. Throws a typed `ApiError` (`label`,
  `status?`) on any failure.
- `jsonOr<T>(url, label, fallback)` — resilient read: never throws; a failure logs
  and returns the fallback, so one failing endpoint degrades only its slice of a
  multi-read screen.
- `sendJson<T>(url, { method, body?, label? })` — write primitive: JSON body,
  ok-guard, and error mapping that prefers the server's own `{ error }` message
  (e.g. a 409 conflict text) over a bare status code. A body's `code` (e.g.
  `ASK_CLOSED`) is kept as `ApiError.code`, so callers pick copy by code, not text.

**Shape coercions:**

- `clean(v)` — text coercion that survives non-strings (`clean(false)` → `"false"`,
  never a `.trim()` throw).
- `asArray<T>(v)` — accepts a bare array or `{ items: [...] }` envelope, returns a
  real array, anything off-shape → `[]`.

**The loading/error contract:**

- `runGuarded(load, set, errorMessage)` — plain-function core: runs the loader
  (fetches *and* the post-fetch view-model transform, so a bad field becomes an
  error state instead of a hang) and **always** clears `isLoading` via `finally`.
- `useGuardedLoad(load, errorMessage, deps?)` — the React binding: `{ data,
  isLoading, error, reload }`, loading on mount, guaranteed to settle.

Typical screen:

```ts
const { data: guests, isLoading, error, reload } = useGuardedLoad(async () => {
  const [invites, rsvps, pre] = await Promise.all([
    jsonOr<UserData[]>(ApiConstants.GET_ALL_INVITES, 'invites', []),
    jsonOr<RawRsvp[]>(ApiConstants.GET_ALL_RSVPS, 'rsvps', []),
    jsonOr(ApiConstants.GET_ALL_PRECHECKINS, 'precheckins', { items: [] }),
  ]);
  return buildGuests(asArray(invites), asArray(rsvps), asArray(pre));
}, 'We could not load the guest list. Please try again.');
```

`useApi` remains for existing callers but new code should use the layer above.
