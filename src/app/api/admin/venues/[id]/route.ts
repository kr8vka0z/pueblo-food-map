/**
 * PATCH /api/admin/venues/[id] — edit an existing venue (#255 "[Admin P2]
 * Edit or remove a venue" — slice 2 of the admin Phase 2 build; #254's
 * POST /api/admin/venues is slice 1, the create path this route mirrors
 * closely).
 *
 * Auth: identical two-check pattern to POST /api/admin/venues (create) and
 * POST /api/admin/publish — getAdminDb() first (JWT identity), then
 * requireAdminOrigin() (CSRF), both throwing the shared AccessDeniedError so
 * one catch block produces one 403 shape.
 *
 * Validation reuses validateCreateVenuePayload() verbatim
 * (src/lib/adminVenueValidation.ts) rather than a separate edit/partial
 * variant — an edit submits the identical full field set a create does
 * (AddVenueForm.tsx is one component in both modes; see its own header), so
 * there is nothing a dedicated edit validator would check differently. That
 * module's own header comment anticipated exactly this reuse.
 *
 * WHY `status` never appears in the UPDATE column list below: this is the
 * mechanism that satisfies #255's AC3 ("editing a published venue keeps it
 * published") — not a runtime check, a structural guarantee. There is no
 * `status = ?` placeholder anywhere in this file, so no code path here can
 * change a row's status regardless of what it was before the edit.
 * Archiving is a deliberately separate action
 * (POST /api/admin/venues/[id]/archive, sibling route.ts) precisely so this
 * file never has to reason about status transitions at all.
 *
 * Every write is one atomic db.batch(): the UPDATE and its own audit_log
 * row (action='update', before_json = the row as it was, after_json = the
 * row after the edit) land together or not at all — same shape as create's
 * INSERT + audit_log batch. Unlike create (where created_at/updated_at are
 * DB-assigned defaults never echoed exactly), an UPDATE has no such default
 * — SQLite only applies a column DEFAULT on INSERT — so `updated_at` is
 * computed once here in JS and used identically for the SQL bind, the
 * audit row's timestamp, and after_json, guaranteeing all three agree.
 *
 * Optional `proposalId` body field (#390, /admin/flags's link_health
 * hand-off): mirrors the `submissionId` convention POST /api/admin/venues
 * (create) and POST /api/admin/venues/[id]/archive already established for
 * public_submissions — an OPTIONAL 3rd statement riding this same
 * db.batch() flips the originating change_proposals row to 'approved' when
 * the edit that resolves it saves. This is deliberately the loose,
 * "route to edit, let the admin fix whatever they see fit" convenience
 * path for link_health proposals specifically (the /admin/flags queue's
 * own POST /api/admin/proposals/[id]/approve route is the strict one, with
 * the full stale-apply guard — see that route's header). A link_health
 * proposal's `before`/`after` diff is only ever a candidate dead-URL
 * observation, not a field this route could safely auto-apply — the admin
 * is expected to actually look at the page and decide what changed, so
 * there is no equivalent stale-apply check here. The extra WHERE guards
 * (source='link_health', target_venue_id=id) keep a stray/crafted
 * proposalId from marking an unrelated proposal approved even though the
 * edit itself still always succeeds — same accepted idempotency-ceiling
 * shape as public_submissions' own `AND status = 'pending'` clause
 * (ponytail: below).
 *
 * "The venue told us" (Venue Data Rebuild step 1): optional `venueToldUs`
 * (true) + `venueToldUsNote` body fields. When ticked on a non-box venue the
 * batch also writes one venue_direct pin per field from pinWrites()
 * (adminVenueEditSql.ts), behind the same WHERE EXISTS guard as every other
 * dependent write, so a 409'd edit pins nothing. Unticked adds no statements.
 *
 * #265: optimistic concurrency. Two admins editing the same venue used to
 * be silent last-write-wins — whoever's PATCH committed second overwrote
 * the first admin's changes with its own stale field set. `expectedUpdatedAt`
 * (the row's `updated_at` as AddVenueForm last saw it — that component's
 * own header) rides the PATCH body and becomes VENUE_UPDATE_SQL's
 * `AND updated_at = ?` precondition: the WHERE clause IS the check, atomic
 * with the write itself, never a separate SELECT-then-UPDATE that could
 * race against a concurrent writer in between. `results[0].meta.changes`
 * (index 0 is always updateVenue — see the batch array below) tells the
 * caller whether it matched; 0 means someone else's write landed first, and
 * the route returns 409 rather than silently discarding it.
 *
 * A missing/non-string `expectedUpdatedAt` (an old client, or a script
 * hitting this route directly) is accepted for backward compatibility
 * rather than rejected — resolveExpectedUpdatedAt() below falls back to
 * `existing.updated_at` (the value THIS request's own SELECT just read),
 * which still closes the narrow SELECT->UPDATE race within this one
 * request, just not the full user-editing-window race the feature exists
 * for. Logged (logAdminVenueEditMissingPrecondition, src/lib/logger.ts) so
 * a caller silently skipping the real protection is visible in Workers Logs.
 *
 * EVERY dependent write in the batch — the box row delete/insert, its
 * box_events lifecycle rows, the audit_log insert, and the optional
 * proposal-approve — is ALSO conditioned on the update having actually
 * applied, via `WHERE EXISTS (SELECT 1 FROM venues WHERE id = ? AND
 * updated_at = ?)` bound to the NEW updatedAt. Without this, a rejected
 * (stale) edit would still half-apply: the box delete+reinsert would land
 * using the stale editor's submitted box fields, box_events would log a
 * lifecycle event for an edit that never happened, and a proposal could get
 * marked approved for a fix that was never actually written — strictly
 * worse than today's silent overwrite. WHY EXISTS-against-venues rather
 * than SQLite's `changes()`: `changes()` reflects only the IMMEDIATELY
 * PRECEDING statement in the batch, and the box statements sit between the
 * UPDATE and the audit insert in this array — chaining changes() through
 * them would misread a legitimate 0-row box DELETE (the "becoming a box for
 * the first time" case, nothing to delete yet) as a failed precondition.
 * Re-checking the actual post-UPDATE state of `venues` is position-
 * independent: true iff the UPDATE actually wrote `updatedAt`, regardless
 * of how many statements run in between. Proven against real SQLite in
 * src/lib/adminVenueEditSql.sql.test.ts (statements run in one transaction,
 * as D1's batch() does). Relies on D1 always populating meta.changes for an
 * UPDATE: an undefined value would skip the 409 path — not handled by design.
 */

import { NextRequest, NextResponse } from "next/server";
import { adminWriteAccess } from "@/lib/adminAuthErrors";
import { positiveInt } from "@/lib/positiveInt";
import { validateCreateVenuePayload, type ValidatedVenueFields } from "@/lib/adminVenueValidation";
import { computeBoxEventWrites } from "@/lib/boxEvents";
import { logAdminVenueEditMissingPrecondition } from "@/lib/logger";
import {
  VENUE_UPDATE_SQL,
  AUDIT_INSERT_SQL,
  BOX_DELETE_SQL,
  BOX_INSERT_SQL,
  BOX_EVENT_INSERT_SQL_GUARDED,
  APPROVE_PROPOSAL_SQL,
  PIN_INSERT_SQL,
  pinWrites,
} from "@/lib/adminVenueEditSql";
import type { AdminVenueRow } from "@/types/venue";
import { RECENT_APPLIED_FOR_VENUE_SQL, resetsForEdit, SWITCH_RESET_INSERT_SQL } from "@/lib/sourceSwitch";
import { FIELD_LIMITS } from "@/lib/fieldLimits";

const PIN_NOTE_MAX = FIELD_LIMITS.VENUE_TOLD_US_NOTE;

/**
 * "The venue told us" (Venue Data Rebuild step 1): optional `venueToldUs`
 * (must be exactly `true`) + `venueToldUsNote`, read beside the validated
 * fields like `proposalId`. null = not ticked, so an ordinary edit adds no
 * statements to the batch. A note over the cap is an error, not truncated.
 */
function readVenueToldUs(body: unknown): { note: string | null } | null | "too_long" {
  const b = body as { venueToldUs?: unknown; venueToldUsNote?: unknown } | null;
  if (b?.venueToldUs !== true) return null;
  const note = typeof b.venueToldUsNote === "string" ? b.venueToldUsNote.trim() : "";
  if (note.length > PIN_NOTE_MAX) return "too_long";
  return { note: note || null };
}

/**
 * #265: resolves the optimistic-concurrency precondition — see this file's
 * own header for the full reasoning. A present, non-empty string is used
 * as-is; anything else (missing, wrong type, empty) falls back to
 * `existing.updated_at` (the value THIS request's own SELECT just read)
 * and logs it, since that's a caller skipping the real protection, not an
 * error worth rejecting the edit over.
 */
function resolveExpectedUpdatedAt(body: unknown, existing: AdminVenueRow): string {
  const raw = (body as { expectedUpdatedAt?: unknown })?.expectedUpdatedAt;
  if (typeof raw === "string" && raw.length > 0) return raw;
  logAdminVenueEditMissingPrecondition(existing.id);
  return existing.updated_at;
}

function buildVenueUpdateValues(
  id: string,
  fields: ValidatedVenueFields,
  actorEmail: string,
  updatedAt: string,
  expectedUpdatedAt: string,
): unknown[] {
  return [
    fields.name,
    fields.category,
    fields.lat,
    fields.lng,
    fields.address,
    fields.hoursWeeklyJson,
    fields.hoursIrregularJson,
    fields.acceptsSnap,
    fields.acceptsWic,
    fields.phone,
    fields.email,
    fields.url,
    fields.notes,
    fields.operator,
    fields.source,
    fields.lastVerified,
    fields.outsideCounty,
    actorEmail,
    updatedAt,
    id,
    expectedUpdatedAt,
  ];
}

/**
 * The exact post-edit row, for the audit trail's after_json. Every column
 * NOT touched by an edit (status, source_type, created_at/by,
 * published_at/by) is carried over unchanged from `existing` — spreading it
 * first and only overwriting the columns this route actually updates is
 * what makes that guarantee automatic rather than something to remember to
 * copy field-by-field.
 */
function buildAfterRow(
  existing: AdminVenueRow,
  fields: ValidatedVenueFields,
  actorEmail: string,
  updatedAt: string,
): AdminVenueRow {
  return {
    ...existing,
    name: fields.name,
    category: fields.category,
    lat: fields.lat,
    lng: fields.lng,
    address: fields.address,
    hours_weekly: fields.hoursWeeklyJson,
    hours_irregular: fields.hoursIrregularJson,
    accepts_snap: fields.acceptsSnap,
    accepts_wic: fields.acceptsWic,
    phone: fields.phone,
    email: fields.email,
    url: fields.url,
    notes: fields.notes,
    operator: fields.operator,
    source: fields.source,
    last_verified: fields.lastVerified,
    outside_county: fields.outsideCounty,
    updated_by: actorEmail,
    updated_at: updatedAt,
  };
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const access = await adminWriteAccess(req);
  if (access instanceof Response) return access;
  const { db, identity } = access;
  const { id } = await params;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Bad request" }, { status: 400 });
  }

  const validation = validateCreateVenuePayload(body);
  if (!validation.ok) {
    return NextResponse.json({ ok: false, errors: validation.errors }, { status: 422 });
  }
  const { fields } = validation;
  const proposalId = positiveInt((body as { proposalId?: unknown })?.proposalId); // same lenient read as the create route
  const venueToldUs = readVenueToldUs(body);
  if (venueToldUs === "too_long") {
    return NextResponse.json(
      { ok: false, errors: { venueToldUsNote: `Keep this under ${PIN_NOTE_MAX} characters.` } },
      { status: 422 },
    );
  }

  const existing = await db.prepare("SELECT * FROM venues WHERE id = ?").bind(id).first<AdminVenueRow>();
  if (!existing) {
    return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
  }

  // #568 item 1: an archived venue is refused outright, 409 not 422 — the
  // submitted payload is perfectly valid, it's the ROW's state that
  // conflicts with the request (same reasoning proposals/approve's own
  // stale-row 409 uses, adminProposals.ts). The bug this guards against:
  // this route always bumped `updated_at` on any successful edit, and
  // summarizePublishChanges() (adminVenues.ts) reads `updated_at >
  // published_at` on an archived row as "pending removal" — so editing an
  // already-archived venue (fixing a typo, say) made the Publish bar show a
  // false "1 removed" that only cleared on the next publish. Skipping just
  // the `updated_at` bump instead was rejected: the UPDATE would still run,
  // so the row's other fields (name/address/etc.) would silently change
  // while its own `updated_at`/audit_log timestamp disagreed with the edit
  // actually happening — a quieter bug than the one being fixed. There is
  // also no restore/unarchive path today (archiving is deliberately
  // one-way — see this file's own header on why `status` is never in
  // VENUE_UPDATE_SQL), so a real edit request against an archived id is
  // never anything but this stale-UI case: refusing outright, before any
  // box-row read or write below, is correct, not just simpler.
  if (existing.status === "archived") {
    return NextResponse.json(
      {
        ok: false,
        error: "archived",
        message: "This venue is archived and can't be edited. Archiving is final — there is no restore/edit path today.",
      },
      { status: 409 },
    );
  }

  // Blessing Boxes slice 3: computeBoxEventWrites needs the box's pre-edit
  // removed_on to detect a null->set transition (the "removed" event) —
  // only fetched when this venue is CURRENTLY a box, since a plain venue
  // has no blessing_boxes row to read at all.
  // The automatic switch (src/lib/sourceSwitch.ts): editing a value a
  // switchable source's applied change put there restarts that (source,
  // field) count — this is how an "approve, then fix it" or an undone
  // automatic change shows up. Read fail-soft (null = skip the resets): the
  // reset is a side record, and an edit must never fail because it couldn't
  // be computed. The table is probed here because the INSERT rides the
  // atomic batch below, so on a database without migration 0023 it would
  // fail the whole edit. Both reads need only `existing`, so they run beside
  // the box read; the box read still throws, the reset reads never do.
  // Async wrapper so a synchronous throw while preparing lands in the catch too.
  const switchResetReads = (async () => {
    const [hasResetsTable, recent] = await Promise.all([
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'source_switch_resets'").first<{ name: string }>(),
      db.prepare(RECENT_APPLIED_FOR_VENUE_SQL).bind(id).all<{ source: string; proposed_diff: string; applied_at: string | null }>(),
    ]);
    if (!hasResetsTable) throw new Error("source_switch_resets missing (migration 0023 not applied)");
    return recent.results ?? [];
  })().catch((err: unknown) => {
    console.error("switch reset check failed; edit saved without it", err instanceof Error ? err.message : String(err));
    return null;
  });
  const [existingBoxRow, recentApplied] = await Promise.all([
    existing.category === "blessing_box"
      ? db.prepare("SELECT removed_on FROM blessing_boxes WHERE venue_id = ?").bind(id).first<{ removed_on: string | null }>()
      : null,
    switchResetReads,
  ]);

  const updatedAt = new Date().toISOString();
  const expectedUpdatedAt = resolveExpectedUpdatedAt(body, existing);
  const afterRow = buildAfterRow(existing, fields, identity.email, updatedAt);

  const updateVenue = db
    .prepare(VENUE_UPDATE_SQL)
    .bind(...buildVenueUpdateValues(id, fields, identity.email, updatedAt, expectedUpdatedAt));

  // #265: every dependent statement below binds this SAME pair
  // (id, updatedAt) as its own WHERE EXISTS guard — see this file's own
  // header for why that's the correct, position-independent check rather
  // than chaining SQLite's changes().
  const dependentGuardArgs = [id, updatedAt] as const;

  // Only touch blessing_boxes when this edit is relevant to it: the venue
  // is (still or newly) a box, OR it WAS a box and is being edited away
  // from one (the cleanup case) — every other edit skips both statements
  // entirely, preserving the plain 2-statement (or 3 with a proposal)
  // batch shape every pre-existing edit test asserts.
  const needsBoxTouch = fields.box !== null || existing.category === "blessing_box";
  const deleteBox = needsBoxTouch ? db.prepare(BOX_DELETE_SQL).bind(id, ...dependentGuardArgs) : null;
  const insertBox =
    fields.box !== null
      ? db
          .prepare(BOX_INSERT_SQL)
          .bind(
            id,
            fields.box.hostName,
            fields.box.hostNote,
            fields.box.hostContact,
            fields.box.mostNeeded,
            fields.box.installedOn,
            fields.box.removedOn,
            ...dependentGuardArgs,
          )
      : null;
  // Blessing Boxes slice 3: zero, one, or several box_events rows, computed
  // by diffing the pre-edit row against this save (renamed/moved/removed —
  // see src/lib/boxEvents.ts's own header for why "becoming a box" and
  // "leaving box-hood" are handled specially, and why archiving writes
  // nothing at all). An ordinary non-box edit returns [] here, same
  // "zero statements added" invariant needsBoxTouch already guarantees for
  // the box INSERT/DELETE pair above.
  const insertBoxEvents = computeBoxEventWrites(
    { category: existing.category, name: existing.name, address: existing.address, removedOn: existingBoxRow?.removed_on ?? null },
    { name: fields.name, address: fields.address, box: fields.box },
  ).map((e) => db.prepare(BOX_EVENT_INSERT_SQL_GUARDED).bind(id, e.kind, e.detail, updatedAt, ...dependentGuardArgs));
  const insertAudit = db
    .prepare(AUDIT_INSERT_SQL)
    .bind(
      identity.email,
      "venue",
      id,
      "update",
      JSON.stringify(existing),
      // host_contact included here even though it's never in a public
      // response — audit_log is admin-internal, same reasoning as the
      // create route's own after_json.
      JSON.stringify(fields.box !== null ? { ...afterRow, box: fields.box } : afterRow),
      updatedAt,
      // #679: ties this action to the sign-in that made it (Activity log).
      identity.sessionId ?? null,
      ...dependentGuardArgs,
    );
  const approveProposal =
    proposalId !== null
      ? db.prepare(APPROVE_PROPOSAL_SQL).bind(identity.email, updatedAt, updatedAt, proposalId, id, ...dependentGuardArgs)
      : null;

  // Pins: one venue_direct observation per field the venue told us, in the
  // same batch and behind the same guard. Never for blessing boxes — the
  // venue-data pipeline doesn't touch them, so a pin would mean nothing.
  const isBoxEdit = existing.category === "blessing_box" || fields.category === "blessing_box";
  const insertPins =
    venueToldUs && !isBoxEdit
      ? pinWrites(existing, afterRow).map((w) =>
          db
            .prepare(PIN_INSERT_SQL)
            .bind(id, w.field, w.value, updatedAt, identity.email, venueToldUs.note, updatedAt, identity.email, ...dependentGuardArgs),
        )
      : [];

  // Same fail-soft as the reads: resetsForEdit parses stored JSON (the row's
  // hours, the applied change's diff), and a malformed value must not fail the edit.
  let insertSwitchResets: ReturnType<D1Database["prepare"]>[] = [];
  try {
    insertSwitchResets = recentApplied
      ? resetsForEdit(existing as unknown as Record<string, unknown>, afterRow as unknown as Record<string, unknown>, recentApplied).map((r) =>
          db.prepare(SWITCH_RESET_INSERT_SQL).bind(r.source, r.field, id, updatedAt, identity.email, ...dependentGuardArgs),
        )
      : [];
  } catch (err) {
    console.error("switch reset check failed; edit saved without it", err instanceof Error ? err.message : String(err));
  }

  // Atomic: the update, the box row delete+reinsert (only when relevant —
  // see needsBoxTouch above), its box_events lifecycle row(s) (if any), its
  // own audit trail, and (when present) the originating link_health
  // proposal's approval either all land or none do. updateVenue MUST stay
  // statement index 0 — the 409 check below reads results[0].
  const results = await db.batch([
    updateVenue,
    ...(deleteBox !== null ? [deleteBox] : []),
    ...(insertBox !== null ? [insertBox] : []),
    ...insertBoxEvents,
    insertAudit,
    ...(approveProposal !== null ? [approveProposal] : []),
    ...insertPins,
    ...insertSwitchResets,
  ]);

  // #265: the WHERE id = ? AND updated_at = ? precondition is the
  // concurrency check itself — a 0-row match means another admin's write
  // landed first. Strict === 0 (not a falsy check): D1's own meta.changes
  // is the authoritative signal here, and this must never mistake a
  // missing/undefined meta shape for a real conflict.
  if (results[0].meta.changes === 0) {
    return NextResponse.json(
      {
        ok: false,
        error: "conflict",
        message: "Someone else changed this place since you opened it. Reload to see their changes.",
      },
      { status: 409 },
    );
  }

  return NextResponse.json({ ok: true, id });
}
