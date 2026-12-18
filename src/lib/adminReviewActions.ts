// adminReviewActions.ts — the four review decisions (approve/reject a proposal, mark done/reject a submission), shared by their single routes and POST /api/admin/review/batch.

/**
 * Each function is exactly what its single route did inline before (#992):
 * fresh read or guarded UPDATE, then the write (and audit row where that
 * route writes one), with the SQL unchanged. Each returns the HTTP status
 * plus the JSON body the single route sends; key order is kept so the
 * single routes' bodies stay byte-identical. Why reject writes no audit row
 * and done does: see each single route's own header.
 */

import { applyApprovedProposal, type ApprovingIdentity, type ChangeProposalRow } from "@/lib/adminProposals";
import { auditInsertIfExistsSql } from "@/lib/auditLog";
import { cleanReason } from "@/lib/adminRequest";

export type ReviewActionResult =
  | { ok: true; status: 200; targetVenueId?: string; changeType?: string }
  | { ok: false; status: number; error: string; message?: string; handled?: true };

// Same cap for both reject decisions: both are admin-only free text.
export const REVIEW_REASON_MAX_LENGTH = 1000;

const STALE_PROPOSAL_MESSAGE = "This proposal is no longer current — it was already reviewed or superseded.";

const REJECT_PROPOSAL_SQL =
  "UPDATE change_proposals SET status = 'rejected', review_reason = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ? AND status = 'pending'";

const REJECT_SUBMISSION_SQL =
  "UPDATE public_submissions SET status = 'rejected', review_reason = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ? AND status = 'pending'";

const DONE_SUBMISSION_SQL =
  "UPDATE public_submissions SET status = 'approved', reviewed_by = ?, reviewed_at = ? WHERE id = ? AND status = 'pending' AND kind = 'closure'";

// SELECT-form so the guard can skip the insert entirely when the UPDATE
// above didn't actually apply — same shape as the venue edit/archive
// routes' AUDIT_INSERT_SQL (src/lib/adminVenueEditSql.ts).
const DONE_AUDIT_INSERT_SQL = auditInsertIfExistsSql(
  "?, 'venue', ?, 'update', NULL, ?, ?, ?",
  "SELECT 1 FROM public_submissions WHERE id = ? AND status = 'approved'",
);

const SUBMISSION_GONE: ReviewActionResult = { ok: false, status: 404, error: "Not found or already reviewed" };

export async function approveProposalById(db: D1Database, id: number, identity: ApprovingIdentity): Promise<ReviewActionResult> {
  const proposalRow = await db.prepare("SELECT * FROM change_proposals WHERE id = ?").bind(id).first<ChangeProposalRow>();
  if (!proposalRow) return { ok: false, status: 404, error: "not_found" };
  // Supersede race: re-checked fresh, not from whatever the reviewer's page
  // showed when it loaded; a later pipeline run's auto-supersede (§6.10a) may
  // have flipped this row in the meantime.
  if (proposalRow.status !== "pending") {
    return { ok: false, status: 409, error: "stale", handled: true, message: STALE_PROPOSAL_MESSAGE };
  }

  const outcome = await applyApprovedProposal(db, proposalRow, identity);
  if (!outcome.ok) {
    return {
      ok: false,
      status: outcome.status,
      error: outcome.error,
      ...(outcome.message !== undefined ? { message: outcome.message } : {}),
      ...(outcome.handled ? { handled: true as const } : {}),
    };
  }
  return { ok: true, status: 200, targetVenueId: outcome.targetVenueId, changeType: outcome.changeType };
}

/** Touches only status/review_reason/reviewed_*, never source/target_venue_id/diff_hash: the refresh pipeline's rejection memory reads those three. */
export async function rejectProposalById(
  db: D1Database,
  id: number,
  identity: ApprovingIdentity,
  reason?: string | null,
): Promise<ReviewActionResult> {
  const timestamp = new Date().toISOString();
  const result = await db
    .prepare(REJECT_PROPOSAL_SQL)
    .bind(cleanReason(reason, REVIEW_REASON_MAX_LENGTH), identity.email, timestamp, id)
    .run();
  if (result.meta.changes === 0) {
    return { ok: false, status: 404, error: "stale", handled: true, message: STALE_PROPOSAL_MESSAGE };
  }
  return { ok: true, status: 200 };
}

export async function markSubmissionDoneById(db: D1Database, id: number, identity: ApprovingIdentity): Promise<ReviewActionResult> {
  // Read target_venue_id first: the audit row's entity_id, and a pending
  // closure check BEFORE the batch, so an already-resolved or new_venue id
  // 404s cleanly rather than reporting success on a batch that did nothing.
  const pending = await db
    .prepare("SELECT target_venue_id FROM public_submissions WHERE id = ? AND status = 'pending' AND kind = 'closure'")
    .bind(id)
    .first<{ target_venue_id: string | null }>();
  if (!pending || !pending.target_venue_id) return SUBMISSION_GONE;

  const timestamp = new Date().toISOString();
  const markDone = db.prepare(DONE_SUBMISSION_SQL).bind(identity.email, timestamp, id);
  const insertAudit = db
    .prepare(DONE_AUDIT_INSERT_SQL)
    .bind(identity.email, pending.target_venue_id, JSON.stringify({ event: "public_submission_marked_done", submissionId: id }), timestamp, identity.sessionId ?? null, id);

  const results = await db.batch([markDone, insertAudit]);
  // A true race between the SELECT and this batch: same residual-race
  // tolerance the other submissionId/proposalId flows accept (single admin).
  if (results[0].meta.changes === 0) return SUBMISSION_GONE;
  return { ok: true, status: 200 };
}

export async function rejectSubmissionById(
  db: D1Database,
  id: number,
  identity: ApprovingIdentity,
  reason?: string | null,
): Promise<ReviewActionResult> {
  const timestamp = new Date().toISOString();
  const result = await db
    .prepare(REJECT_SUBMISSION_SQL)
    .bind(cleanReason(reason, REVIEW_REASON_MAX_LENGTH), identity.email, timestamp, id)
    .run();
  if (result.meta.changes === 0) return SUBMISSION_GONE;
  return { ok: true, status: 200 };
}
