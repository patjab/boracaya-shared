"use strict";
// The canonical API route inventory — the single source of truth for
// "what endpoints exist", consumed by the pda-boracay-e2e completeness guard.
// Kept in lockstep with the backend topology by a drift test in pda-boracay-cdk.
// Update deliberately when adding/removing an endpoint.
Object.defineProperty(exports, "__esModule", { value: true });
exports.ApiRoutes = void 0;
// The flat guest/public forms (bare /rsvp, /wishes, /auth/exchange, ...) were
// DELETED at the cdk#427 contract step: the URL is the only tenant source —
// every guest/public route below is event-scoped.
exports.ApiRoutes = [
    // Event-scoped admin lanes (cdk#396 / admin#101): the URL names the target event,
    // the JWT + server-side membership check authorizes it (the shipped About pattern).
    // The flat legacy admin forms were REMOVED (cdk#405) once the Valet migration
    // (admin#104) stopped calling them; POST / (the geo-IP proxy) followed in
    // cdk#594 when the Monitor rework orphaned it — no flat routes remain.
    { label: 'admin', method: 'GET', path: '/events/{eventId}/rsvp' },
    // Organizer RSVP edit (cdk#780): validated merge-PATCH on the guest's reply —
    // only sent fields change; the enrichment stamps (source/referer/timestamp)
    // are never writable on this lane.
    { label: 'admin', method: 'PATCH', path: '/events/{eventId}/rsvp' },
    { label: 'admin', method: 'POST', path: '/events/{eventId}/attendance/removals' },
    // Composed, preset-resolved roster (cdk#575): identity + rsvp + stage rows in one
    // read; exclusivus items carry the invitation vocabulary, inclusivus items omit it.
    { label: 'admin', method: 'GET', path: '/events/{eventId}/roster' },
    { label: 'admin', method: 'PATCH', path: '/events/{eventId}/invite' },
    // Organizer invitations (cdk#534/#537/#544): share an event with another
    // organizer by email. Plural /invites = the organizer-invitation lifecycle;
    // the singular /invite above stays the legacy guest-invitation lane. The
    // /invites/{inviteId} token lanes ride the admin API host but metadata and
    // decline carry NO authorizer (the link is the credential); accept rides the
    // identity authorizer with the handler's strict email match as the gate.
    { label: 'admin', method: 'POST', path: '/events/{eventId}/invites' },
    { label: 'admin', method: 'GET', path: '/events/{eventId}/invites' },
    // Who administers the event (cdk#536): the memberships by-event GSI's first read.
    { label: 'admin', method: 'GET', path: '/events/{eventId}/members' },
    // Roster management (cdk#538): role change + remove/leave; OWNER-gated with
    // the transactional last-OWNER guard server-side. {accountId} = the
    // NORMALIZED email (no ACCT# prefix in URLs).
    { label: 'admin', method: 'PATCH', path: '/events/{eventId}/members/{accountId}' },
    { label: 'admin', method: 'DELETE', path: '/events/{eventId}/members/{accountId}' },
    { label: 'admin', method: 'DELETE', path: '/events/{eventId}/invites/{inviteId}' },
    { label: 'admin', method: 'GET', path: '/invites/{inviteId}' },
    { label: 'admin', method: 'POST', path: '/invites/{inviteId}/accept' },
    { label: 'admin', method: 'POST', path: '/invites/{inviteId}/decline' },
    { label: 'admin', method: 'POST', path: '/events/{eventId}/scramble' },
    { label: 'admin', method: 'PATCH', path: '/events/{eventId}/scramble/increment' },
    // Bulk invite send (cdk#1448, decision valet#580): the server mails each
    // eligible guest their personal invite link and bumps sentCount itself —
    // Valet no longer copies one link at a time.
    { label: 'admin', method: 'POST', path: '/events/{eventId}/scramble/send' },
    // A guest's personal link, handed to the host ONCE (cdk#1644, under
    // cdk#1566): POST mints a fresh invitation token and answers with the
    // finished `?invite=` URL — a rotation, exactly like a resend, because only
    // the hash is stored and no later request can rebuild the link. DELETE
    // revokes: the token leaves the index and the link answers the no-oracle
    // 403 on its very next exchange. Singular /invite = the guest lane.
    { label: 'admin', method: 'POST', path: '/events/{eventId}/invite/{userId}/link' },
    { label: 'admin', method: 'DELETE', path: '/events/{eventId}/invite/{userId}/link' },
    // Custom-stage definitions + responses (cdk#466/#513): the generic stages lane.
    { label: 'admin', method: 'POST', path: '/events/{eventId}/stages' },
    // Reorder only (cdk#1398). Takes the stage IDS in their new order, never
    // definitions — a route that accepted definitions could rewrite every
    // step's content while calling itself a reorder.
    { label: 'admin', method: 'PUT', path: '/events/{eventId}/stages' },
    { label: 'admin', method: 'PATCH', path: '/events/{eventId}/stages/{stageId}' },
    { label: 'admin', method: 'DELETE', path: '/events/{eventId}/stages/{stageId}' },
    // Step-photo unlink: deletes the backing share-bucket object AND clears the
    // definition's `imageUrl`. The same explicit destructive lane the event
    // images have (cdk#707) — the stage PATCH only ever edits the reference.
    { label: 'admin', method: 'DELETE', path: '/events/{eventId}/stages/{stageId}/image' },
    { label: 'admin', method: 'GET', path: '/events/{eventId}/stages/{stageId}/responses' },
    { label: 'admin', method: 'PATCH', path: '/events/{eventId}/stages/{stageId}/responses/{userId}' },
    { label: 'admin', method: 'POST', path: '/events/{eventId}/assets' },
    { label: 'admin', method: 'GET', path: '/events/{eventId}/moments' },
    { label: 'admin', method: 'PATCH', path: '/events/{eventId}/moments' },
    // Host photo delete (cdk#1692, MEDIA-LIFECYCLE D4): the original, its
    // thumbnail and its metadata row go together, immediately. Same resource and
    // `{ key }` body as the PATCH lane — an s3Key carries slashes a path segment can't.
    { label: 'admin', method: 'DELETE', path: '/events/{eventId}/moments' },
    { label: 'admin', method: 'GET', path: '/events/{eventId}/moments/public' },
    // Host album uploads (cdk#790 A2/A3): presign into the gallery prefix + row write.
    { label: 'admin', method: 'POST', path: '/events/{eventId}/moments/upload' },
    { label: 'admin', method: 'POST', path: '/events/{eventId}/moments/confirm' },
    { label: 'admin', method: 'GET', path: '/events/{eventId}/templates' },
    { label: 'admin', method: 'PUT', path: '/events/{eventId}/templates' },
    { label: 'admin', method: 'PATCH', path: '/events/{eventId}/templates' },
    { label: 'admin', method: 'GET', path: '/events/{eventId}/templates/{templateId}' },
    { label: 'admin', method: 'POST', path: '/events/{eventId}/email-template' },
    // Test-send (cdk#1422, the valet#512 decision): mail the DRAFT to the
    // authenticated caller's own address only — no send record, sample values,
    // [TEST]-marked subject.
    { label: 'admin', method: 'POST', path: '/events/{eventId}/templates/test' },
    // LLM drafting relay (cdk#1439) — the composer's AI rail.
    { label: 'admin', method: 'POST', path: '/events/{eventId}/draft-message' },
    { label: 'admin', method: 'GET', path: '/events/{eventId}/surveys' },
    // The event's plan change (cdk#1740, epic cdk#1738: tiers follow the event).
    // An OWNER moves THIS event between free / premium / first class — {tier,
    // expectedTier, checkout} under a required Idempotency-Key; the mock
    // checkout is the placeholder where payment will go. Served only where the
    // platform table exists (testing today); 404 PLAN_NOT_SERVED elsewhere.
    // Replaces the account-wide POST /accounts/me/plan of cdk#1732.
    { label: 'admin', method: 'POST', path: '/events/{eventId}/plan' },
    { label: 'admin', method: 'GET', path: '/events' },
    // Account/registration lane (cdk#387, decision cdk#464): identity-level routes —
    // any verified Google identity, no membership required. POST /accounts registers
    // (idempotent PROFILE upsert); GET /accounts/me is Valet's post-login probe
    // ({registered, email, events}). POST /events below also rides this lane (a
    // zero-membership account creates its first event) with a registered-account
    // guard in the handler.
    { label: 'admin', method: 'POST', path: '/accounts' },
    { label: 'admin', method: 'GET', path: '/accounts/me' },
    // Account deletion (cdk#1693): removes the caller's own membership edges and
    // PROFILE row — the identity token IS the selector. 409 {solelyOwned} while
    // the caller is the only OWNER of an event (delete or hand it off first).
    { label: 'admin', method: 'DELETE', path: '/accounts/me' },
    // events CRUD (cdk#424): create mints the event row + the creator's OWNER
    // membership edge atomically; DELETE is a soft-archive (cdk#442 D1).
    { label: 'admin', method: 'POST', path: '/events' },
    { label: 'admin', method: 'DELETE', path: '/events/{eventId}' },
    // The purge behind the archive (cdk#1693): "Delete now" stamps the archived
    // row and removes every row and object the event owns (async, 202). Without
    // it, the daily sweep purges an archive 30 days after it was archived.
    { label: 'admin', method: 'POST', path: '/events/{eventId}/purge' },
    // Organizer image unlink (cdk#707): deletes the backing share-bucket object AND
    // clears the metadata field (hero / post-event). Explicit destructive lane, body
    // names which field — distinct from the generic PATCH that only edits references.
    { label: 'admin', method: 'DELETE', path: '/events/{eventId}/image' },
    { label: 'admin', method: 'GET', path: '/events/{eventId}' },
    { label: 'admin', method: 'PUT', path: '/events/{eventId}/about' },
    { label: 'admin', method: 'PUT', path: '/events/{eventId}/capacity' },
    // Flat storage, explicit write ownership (shared#133): these route names are
    // the authorization boundary between Valet editors. The generic event PATCH
    // remains only for the independently validated page-catalog write.
    { label: 'admin', method: 'PATCH', path: '/events/{eventId}/branding' },
    { label: 'admin', method: 'PATCH', path: '/events/{eventId}/design' },
    { label: 'admin', method: 'PATCH', path: '/events/{eventId}/configure' },
    { label: 'admin', method: 'PATCH', path: '/events/{eventId}/pulse-config' },
    // Wall moderation (cdk#2774): the organizer's paged read of every post (hidden ones marked,
    // with the author's roster row) and the recoverable hide: PATCH {hidden: true|false}.
    { label: 'admin', method: 'GET', path: '/events/{eventId}/pulse/moderation' },
    { label: 'admin', method: 'PATCH', path: '/events/{eventId}/pulse/posts/{postId}' },
    { label: 'admin', method: 'PATCH', path: '/events/{eventId}/albums' },
    { label: 'admin', method: 'PATCH', path: '/events/{eventId}/email-settings' },
    { label: 'admin', method: 'PATCH', path: '/events/{eventId}' },
    // Guest groups' own validated lane (cdk#839/#841): full-replace of the labels
    // guests pick (Pulse compose). Out of the generic metadata merge — the Branding
    // PATCH can no longer write guest-feature config.
    { label: 'admin', method: 'PUT', path: '/events/{eventId}/groups' },
    // the bare public GET /events (list) was REMOVED (cdk#352): unused by every UI and a
    // tenant-enumeration surface; the admin list stays (Valet's access-gate probe, #310).
    // The unsanitized public GET /events/{eventId} was REMOVED (cdk#442 D3, at the
    // cdk#426 contract tail): it returned the full event row; the sanitized /config
    // below is the only public read of the event CONFIG row (the /about tree below
    // is a separate, already-public content read).
    // sanitized per-event bootstrap (cdk#424, #442 D2): allowlisted display config +
    // pages; 404 on unknown/archived.
    { label: 'public', method: 'GET', path: '/events/{eventId}/config' },
    { label: 'public', method: 'GET', path: '/events/{eventId}/about' },
    // identity claim (cdk#438, #373 D2/D3): reconciles the invite-link identity with a
    // verified Google email — bind / merge / chooser-409; same lambda as the exchange.
    // Event-scoped GUEST + public lanes (cdk#427 / #386 SI-5): the URL names the target
    // event. Guest-authed lanes (rsvp/stages/uploads) also validate the token's
    // guest against the path event server-side; the public lanes take the path event
    // directly. The flat guest forms above retire at the cdk#427 contract step.
    { label: 'public', method: 'POST', path: '/events/{eventId}/auth/exchange' },
    { label: 'public', method: 'POST', path: '/events/{eventId}/auth/claim' },
    // Invitation-token exchange (cdk#1566, register U01). The personal link now
    // carries a random, revocable, EVENT-SCOPED invitation token instead of the
    // guest's internal userId — a public identifier could otherwise be replayed
    // into a session. Takes {token}, returns an event-scoped guest JWT. The
    // /auth/exchange lane above stays alive for the grace period (B1/Q2: four
    // weeks) and swaps an old link for a new token on first use.
    { label: 'public', method: 'POST', path: '/events/{eventId}/guest-token' },
    // No-event Google login (cdk#623, Option D): the ONE UNSCOPED auth route — a
    // verified Google credential with no event in the URL resolves to the event(s)
    // the email is a member of (exactly one → mint + return it; zero/many → guided
    // 404). /auth/claim needs an {eventId} a no-event login doesn't have; this is
    // its unscoped sibling on the same guest-token lambda.
    { label: 'public', method: 'POST', path: '/auth/login' },
    // In-UI unlink (cdk#637): remove the caller's single primary Google. Authenticated
    // in-handler by the guest JWT (no APIGW authorizer on the auth lanes), event-scoped so
    // the unlink email can name the event.
    { label: 'public', method: 'POST', path: '/events/{eventId}/auth/unlink' },
    // Guest-session renewal (shore#395): re-mint a LIVE guest session for the event it is
    // bound to. The credential is the unexpired guest JWT itself (verified in-handler like
    // unlink, no APIGW authorizer) — the renewal lane for sessions that hold no invitation
    // token to re-exchange (a Google claim or login), which otherwise die an hour in.
    { label: 'public', method: 'POST', path: '/events/{eventId}/auth/refresh' },
    // Client error telemetry ingest (cdk#1495/#1496, epic cdk#1494): the ONE
    // unscoped public write — a batch of PII-free error reports from either app,
    // landing in the boracaya-client-errors log group. No tenant in the path by
    // design: a report may describe the failure to resolve one.
    { label: 'public', method: 'POST', path: '/telemetry/errors' },
    { label: 'public', method: 'GET', path: '/events/{eventId}/invite' },
    { label: 'public', method: 'GET', path: '/events/{eventId}/moments/public' },
    { label: 'public', method: 'GET', path: '/events/{eventId}/wishes' },
    // GET remains public; PUT is guest-authenticated in topology and derives
    // authorship from the guest JWT (shared#134).
    { label: 'public', method: 'PUT', path: '/events/{eventId}/wishes' },
    // Pulse (cdk#668, shared#134): the aggregate feed remains public. Personalized
    // `mine` state has its own guest-authenticated lane, and every write derives
    // identity from the event-scoped guest JWT.
    { label: 'public', method: 'GET', path: '/events/{eventId}/pulse' },
    { label: 'public', method: 'GET', path: '/events/{eventId}/pulse/mine' },
    { label: 'public', method: 'PUT', path: '/events/{eventId}/pulse/posts' },
    { label: 'public', method: 'PUT', path: '/events/{eventId}/pulse/votes' },
    { label: 'public', method: 'PUT', path: '/events/{eventId}/pulse/reactions' },
    { label: 'public', method: 'PUT', path: '/events/{eventId}/survey' },
    { label: 'reservations', method: 'GET', path: '/events/{eventId}/rsvp' },
    { label: 'reservations', method: 'PUT', path: '/events/{eventId}/rsvp' },
    // The guest's own custom-stage submission (cdk#466/#513).
    // Open entry + discovery (cdk#468, decision #508): the public quick-RSVP for
    // OPEN events (the handler's preset gate refuses invite-only events) and the
    // deliberately SCOPED public list of open events (reverses #352 for
    // inclusivus display cards only).
    { label: 'public', method: 'POST', path: '/events/{eventId}/rsvp/open' },
    { label: 'public', method: 'GET', path: '/discover' },
    { label: 'reservations', method: 'GET', path: '/events/{eventId}/stages/{stageId}' },
    { label: 'reservations', method: 'POST', path: '/events/{eventId}/stages/{stageId}' },
    { label: 'moments', method: 'POST', path: '/events/{eventId}/initiate' },
    { label: 'moments', method: 'POST', path: '/events/{eventId}/complete' },
];
