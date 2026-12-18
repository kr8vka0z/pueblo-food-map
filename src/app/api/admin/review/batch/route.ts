/**
 * POST /api/admin/review/batch — apply up to 100 review decisions (approve
 * or reject a proposal, mark done or reject a public submission) in one
 * request, for the inline review queue (#992).
 *
 * Body: `{ actions: [{ kind: "proposal", id, action: "approve" | "reject", reason? }
 * | { kind: "submission", id, action: "done" | "reject", reason? }] }`.
 * Any malformed item, a duplicate (kind, id), or more than 100 items is a
 * whole-request 400 with nothing applied: the shape is checked before the
 * first write.
 *
 * Each item then runs through the SAME function its single route uses
 * (src/lib/adminReviewActions.ts), in array order, so the supersede-race
 * re-check, the `status = 'pending'` guards and the audit row stay inside
 * each item's own write. Never all-or-nothing: like approve-date-only, an
 * item that fails or throws is reported and later items still run, so the
 * results always say truthfully which items landed.
 *
 * Auth: adminWriteAccess() (session, then Origin), same as the single routes.
 */

import { NextResponse, type NextRequest } from "next/server";
import { adminWriteAccess } from "@/lib/adminAuthErrors";
import { positiveInt } from "@/lib/positiveInt";
import type { ApprovingIdentity } from "@/lib/adminProposals";
import {
  approveProposalById,
  markSubmissionDoneById,
  rejectProposalById,
  rejectSubmissionById,
  type ReviewActionResult,
} from "@/lib/adminReviewActions";

const MAX_ACTIONS = 100;

type Kind = "proposal" | "submission";
interface ReviewAction {
  kind: Kind;
  id: number;
  action: string;
  reason?: string;
}

const APPLY: Record<Kind, Record<string, (db: D1Database, a: ReviewAction, identity: ApprovingIdentity) => Promise<ReviewActionResult>>> = {
  proposal: {
    approve: (db, a, identity) => approveProposalById(db, a.id, identity),
    reject: (db, a, identity) => rejectProposalById(db, a.id, identity, a.reason),
  },
  submission: {
    done: (db, a, identity) => markSubmissionDoneById(db, a.id, identity),
    reject: (db, a, identity) => rejectSubmissionById(db, a.id, identity, a.reason),
  },
};

/** The parsed list, or the 400 error code. */
function parseActions(body: unknown): ReviewAction[] | string {
  const actions = (body as { actions?: unknown } | null)?.actions;
  if (!Array.isArray(actions) || actions.length === 0) return "invalid_body";
  if (actions.length > MAX_ACTIONS) return "too_many_actions";
  const seen = new Set<string>();
  const parsed: ReviewAction[] = [];
  for (const raw of actions) {
    const item = (raw ?? {}) as Record<string, unknown>;
    const kind = item.kind as Kind;
    const id = positiveInt(item.id);
    const action = item.action;
    // typeof first: a one-element array would pass hasOwn through key coercion.
    if (typeof kind !== "string" || !Object.hasOwn(APPLY, kind) || typeof action !== "string" || !Object.hasOwn(APPLY[kind], action) || id === null) {
      return "invalid_action";
    }
    if (item.reason !== undefined && typeof item.reason !== "string") return "invalid_action";
    if (seen.has(`${kind}:${id}`)) return "duplicate_action";
    seen.add(`${kind}:${id}`);
    parsed.push({ kind, id, action, reason: item.reason as string | undefined });
  }
  return parsed;
}

export async function POST(req: NextRequest): Promise<Response> {
  const access = await adminWriteAccess(req);
  if (access instanceof Response) return access;
  const { db, identity } = access;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_body" }, { status: 400 });
  }
  const actions = parseActions(body);
  if (typeof actions === "string") {
    return NextResponse.json({ ok: false, error: actions }, { status: 400 });
  }

  // ponytail: one item at a time, each with its own fresh read and write
  // (up to about 5 D1 round trips per approve, so 100 items is about 500). Fine for
  // one admin's queue; the upgrade path is preloading each chunk's rows with
  // one IN (...) SELECT the way approve-date-only does.
  const results = [];
  for (const a of actions) {
    try {
      // The HTTP status belongs to the single routes; a batch item reports ok/error only.
      const { status, ...result } = await APPLY[a.kind][a.action](db, a, identity);
      // The submission functions' 404 covers both "already reviewed" and
      // "missing id / done on a non-closure"; only the first is done for the
      // queue (a resent batch or a second tab), so one status read tells them
      // apart. Batch only: the single routes' bodies stay as they were.
      if (a.kind === "submission" && !result.ok && status === 404) {
        const row = await db.prepare("SELECT status FROM public_submissions WHERE id = ?").bind(a.id).first<{ status: string }>();
        if (row && row.status !== "pending") result.handled = true;
      }
      results.push({ kind: a.kind, id: a.id, ...result });
    } catch (err) {
      // Kind and id only (no email, IP or form content), so the failure can be found in the logs.
      console.error("review batch item failed", a.kind, a.id, err);
      results.push({ kind: a.kind, id: a.id, ok: false, error: "internal_error" });
    }
  }
  return NextResponse.json({ ok: true, results });
}
