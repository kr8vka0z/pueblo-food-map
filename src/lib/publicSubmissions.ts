/**
 * Shared D1 write helper and parsed review shapes for the `public_submissions` queue.
 * Callers (`/suggest/submit`, `/report/submit`) are public routes, so they pass `env.ADMIN_DB`
 * directly and catch errors themselves so a D1 outage never blocks email delivery.
 */

import type { ParsedProposal } from "@/lib/adminProposals";

export type PublicSubmissionKind = "new_venue" | "closure";

export interface PublicSubmissionInsert {
  kind: PublicSubmissionKind;
  payload: unknown;
  targetVenueId: string | null;
  submitterEmail: string | null;
}

export interface PublicSubmissionRow {
  id: number;
  kind: PublicSubmissionKind;
  payload: string;
  target_venue_id: string | null;
  submitter_email: string | null;
  status: "pending" | "approved" | "rejected";
  created_at: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_reason: string | null;
}

export interface NewVenuePayload {
  venueName: string;
  address: string;
  category: string;
  hours?: string;
  contact?: string;
  acceptsSnap: boolean;
  acceptsWic: boolean;
  notes?: string;
  submitterEmail: string;
}

export interface ClosurePayload {
  venueId: string;
  venueName: string;
  venueAddress: string;
  issueType: string;
  description: string;
  contactEmail?: string;
}

interface ReviewSubmissionBase {
  id: number;
  createdAt: string;
  submitterEmail: string | null;
  /** Real column (independent of payload JSON) so closure approval works even on malformed payloads. */
  targetVenueId: string | null;
}

export type ReviewSubmission =
  | (ReviewSubmissionBase & { kind: "new_venue"; parseError: false; payload: NewVenuePayload })
  | (ReviewSubmissionBase & { kind: "closure"; parseError: false; payload: ClosurePayload })
  | (ReviewSubmissionBase & { kind: PublicSubmissionKind; parseError: true; payload: null });

/** Parses one D1 row, degrading malformed JSON to `parseError: true` so one bad row never breaks the queue. */
export function parseSubmissionRow(row: PublicSubmissionRow): ReviewSubmission {
  const base = {
    id: row.id,
    createdAt: row.created_at,
    submitterEmail: row.submitter_email,
    targetVenueId: row.target_venue_id,
  };

  try {
    if (row.kind === "new_venue") {
      return { ...base, kind: "new_venue", parseError: false, payload: JSON.parse(row.payload) as NewVenuePayload };
    }
    return { ...base, kind: "closure", parseError: false, payload: JSON.parse(row.payload) as ClosurePayload };
  } catch {
    return { ...base, kind: row.kind, parseError: true, payload: null };
  }
}

/** Combined review union for the Places tab and venue edit SuggestionsBox. */
export type ReviewItem =
  | { kind: "proposal"; proposal: ParsedProposal }
  | { kind: "submission"; submission: ReviewSubmission };

/** Namespaced React key because proposal and submission IDs are independent sequences. */
export function reviewItemKey(item: ReviewItem): string {
  return item.kind === "proposal" ? `proposal-${item.proposal.row.id}` : `submission-${item.submission.id}`;
}

// `status` omitted so D1's DEFAULT 'pending' applies.
const INSERT_SQL =
  "INSERT INTO public_submissions (kind, payload, target_venue_id, submitter_email) VALUES (?, ?, ?, ?)";

/** Inserts one pending `public_submissions` row using bound parameters. */
export async function insertPublicSubmission(
  db: D1Database,
  submission: PublicSubmissionInsert,
): Promise<void> {
  await db
    .prepare(INSERT_SQL)
    .bind(
      submission.kind,
      JSON.stringify(submission.payload),
      submission.targetVenueId,
      submission.submitterEmail,
    )
    .run();
}
