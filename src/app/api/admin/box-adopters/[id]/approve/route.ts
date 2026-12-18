/**
 * POST /api/admin/box-adopters/[id]/approve — moderation decision: an admin
 * approves a confirmed adoption application, making the applicant's name
 * public on the box's card ("Cared for by …") and enrolling them in host+
 * adopter-tier alert emails (Blessing Boxes slice 6).
 *
 * Same auth pair as every other admin mutation (getAdminDb() then
 * requireAdminOrigin() — see box-photos/[id]/approve/route.ts's own header
 * for the shared convention this mirrors) and the same atomic-batch +
 * audit_log shape (action='update', entity='box_adopter' — a plain TEXT
 * column, no schema change needed).
 *
 * Refuses (409) an UNCONFIRMED application — the applicant must have
 * clicked their own confirm-email link first (POST /api/public/alerts/confirm)
 * before an admin can approve it; this is the "BOTH confirm AND admin
 * approve" gate the task's own spec requires for anything to become public.
 *
 * The alert_subscriptions upsert (upsertApprovedAdopterSubscriptionStatement,
 * boxAlerts.ts) rides the SAME atomic batch as the status flip — an approved
 * adopter and their alert subscription always exist or don't exist together,
 * never one without the other.
 */

import { NextResponse, type NextRequest } from "next/server";
import { adminWriteAccess } from "@/lib/adminAuthErrors";
import { positiveInt } from "@/lib/positiveInt";
import { loadAdopterById, type BoxAdopterRow } from "@/lib/boxAdopters";
import { sendAdopterApprovedEmail, upsertApprovedAdopterSubscriptionStatement } from "@/lib/boxAlerts";
import { resolveEmailOrigin } from "@/lib/alertOrigin";
import { bustEdgeCache } from "@/lib/edgeCache";
import { logFormFailure } from "@/lib/logger";
import { auditStatement } from "@/lib/auditLog";
import { getCloudflareContext } from "@/lib/cloudflareContext";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const access = await adminWriteAccess(req);
  if (access instanceof Response) return access;
  const { db, identity } = access;

  const { id: rawId } = await params;
  const adopterId = positiveInt(Number(rawId));
  if (adopterId === null) {
    return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
  }

  const existing = await loadAdopterById(db, adopterId);
  if (!existing) {
    return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
  }
  if (!existing.email_confirmed_at) {
    return NextResponse.json({ ok: false, error: "unconfirmed" }, { status: 409 });
  }

  const timestamp = new Date().toISOString();
  const afterRow: BoxAdopterRow = {
    ...existing,
    status: "approved",
    reviewed_by: identity.email,
    reviewed_at: timestamp,
    review_reason: null,
  };

  const updateAdopter = db
    .prepare("UPDATE box_adopters SET status = 'approved', reviewed_by = ?, reviewed_at = ?, review_reason = NULL WHERE id = ?")
    .bind(identity.email, timestamp, adopterId);
  const insertAudit = auditStatement(db, identity, {
    entity: "box_adopter",
    entityId: String(adopterId),
    action: "update",
    before: existing,
    after: afterRow,
    timestamp,
  });
  const upsertSubscription = upsertApprovedAdopterSubscriptionStatement(db, {
    venueId: existing.venue_id,
    email: existing.email,
    adopterId,
    timestamp,
    // Inherits the applicant's own signup-time locale (BoxAdopterRow.lang)
    // — see upsertApprovedAdopterSubscriptionStatement's own header.
    lang: existing.lang,
  });

  await db.batch([updateAdopter, insertAudit, upsertSubscription]);

  // The box's public card now shows this name — bust the list endpoint's
  // edge cache the same way every other box-affecting admin action does.
  await bustEdgeCache(req, ["/api/public/blessing-boxes"]);

  // Best-effort "you're approved" email — the approval itself already
  // committed above; a failed send here just means the adopter finds out
  // when they next look at the box's card, same posture every other
  // best-effort admin-triggered email in this app already takes. It runs
  // via ctx.waitUntil (same shape as the public check-in route's alerts),
  // falling back to an un-awaited, already-caught promise with no live ctx,
  // so its reads and the Resend call never hold up the response. The token
  // is read back, not taken from the upsert: on a re-approval the upsert
  // keeps the row's existing tokens (its own header), so only the stored
  // one is a working stop link.
  const origin = resolveEmailOrigin(req);
  const emailPromise = (async () => {
    const [subscription, boxRow] = await Promise.all([
      db
        .prepare("SELECT unsubscribe_token FROM alert_subscriptions WHERE role = 'adopter' AND venue_id = ? AND email = ?")
        .bind(existing.venue_id, existing.email)
        .first<{ unsubscribe_token: string }>(),
      db.prepare("SELECT name FROM venues WHERE id = ?").bind(existing.venue_id).first<{ name: string }>(),
    ]);
    if (subscription) {
      await sendAdopterApprovedEmail({
        to: existing.email,
        boxName: boxRow?.name ?? existing.venue_id,
        displayName: existing.display_name,
        origin,
        unsubscribeToken: subscription.unsubscribe_token,
        lang: existing.lang,
      });
    }
  })().catch((err) => {
    logFormFailure("adopt", "send_failed", { message: err instanceof Error ? err.message : "unknown error" });
  });
  try {
    getCloudflareContext().ctx.waitUntil(emailPromise);
  } catch {
    // No live ExecutionContext: the promise above still runs and is caught.
  }

  return NextResponse.json({ ok: true, id: adopterId, status: "approved" });
}
