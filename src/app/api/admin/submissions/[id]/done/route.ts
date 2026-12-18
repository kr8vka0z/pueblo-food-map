/**
 * POST /api/admin/submissions/[id]/done — resolve a pending closure/problem
 * report (#675, "fold the Review queue into Places"): the admin has already
 * fixed the reported venue's fields (AddVenueForm's own PATCH) or removed it
 * (ArchiveVenueButton's plain archive), each a separate request, and is now
 * telling this report "handled". This is the only route that marks a
 * closure report handled (approved).
 *
 * No route resolved a submission without archiving it before this one
 * existed — checked first (POST /api/admin/venues, POST
 * /api/admin/venues/[id]/archive, POST .../submissions/[id]/reject all
 * inspected). `status='approved'` (not a new enum value) is the "resolved"
 * value the create route already uses for a submission that got a matching
 * venue write — migrations/0002_public_submissions.sql's CHECK
 * constraint has no 'done' state, and adding one is a migration, out of
 * scope for this slice. A future column distinguishing "resolved via
 * archive/create" from "marked done by hand" is the upgrade path if that
 * distinction ever matters; today's Places/edit-page UI only needs "no
 * longer pending" either way.
 *
 * Same two-check auth pattern as the sibling reject route
 * (POST /api/admin/submissions/[id]/reject/route.ts) — getAdminDb() then
 * requireAdminOrigin(), both throwing AccessDeniedError into one 403 shape.
 *
 * Only applies to a `kind = 'closure'` row: a `new_venue` submission is
 * resolved by approving it through /admin/venues/new?submission=<id> (POST
 * /api/admin/venues's existing submissionId batch), never this route — see
 * SubmissionCard.tsx's own header for why that card renders a "Review as
 * new place" link instead of a Mark done button.
 *
 * WHY an audit_log row here but not on reject: rejecting is fully
 * self-describing from `public_submissions.status`/`reviewed_by`/
 * `reviewed_at` alone (see the reject route's own header) — nothing else in
 * the app changed. Marking a report done means an admin judged the
 * reported venue already correct (via a save or an archive elsewhere), a
 * judgment call worth a durable audit trail the same way every other venue-
 * adjacent admin decision gets one. `action = 'update'` reuses an existing
 * CHECK value (no venues row is touched by THIS statement, but the
 * decision is about that venue) rather than adding a new action enum,
 * mirroring how change-proposal approvals already reuse
 * create/update/archive for the same reason (migrations/0001's own
 * audit_log comment).
 *
 * `WHERE EXISTS` on the audit insert (SELECT-form, same shape as the venue
 * edit/archive routes' AUDIT_INSERT_SQL) gates it on THIS request's own UPDATE
 * having actually applied — checked by re-reading `status = 'approved'` for
 * this id inside the same `db.batch()`, so a concurrent/stale double-click
 * (0 rows updated) never writes a misleading audit entry either.
 */

import { NextResponse, type NextRequest } from "next/server";
import { adminWriteAccess } from "@/lib/adminAuthErrors";
import { positiveInt } from "@/lib/positiveInt";
import { markSubmissionDoneById } from "@/lib/adminReviewActions";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const access = await adminWriteAccess(req);
  if (access instanceof Response) return access;
  const { db, identity } = access;

  const { id: rawId } = await params;
  const id = positiveInt(Number(rawId));
  if (id === null) {
    return NextResponse.json({ ok: false, error: "Invalid id" }, { status: 400 });
  }

  const { status, ...body } = await markSubmissionDoneById(db, id, identity);
  return NextResponse.json(body, { status });
}
