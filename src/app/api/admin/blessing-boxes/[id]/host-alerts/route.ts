/**
 * /api/admin/blessing-boxes/[id]/host-alerts — admin-managed host alert
 * recipients for one box (Blessing Boxes slice 6). POST adds a host (already
 * confirmed — the admin vouches for the address, no double opt-in, per the
 * task's own spec); DELETE stops a host's alerts (sets unsubscribed_at AND
 * rotates unsubscribe_token — src/lib/boxAlerts.ts's
 * removeHostSubscriptionStatement's own header for why — does not
 * hard-delete the row).
 *
 * Same auth pair as every other admin mutation (getAdminDb() then
 * requireAdminOrigin()).
 *
 * 2026-09-18 security review, item 8: this route used to call
 * addHostSubscription/removeHostSubscription directly (each running its own
 * INSERT/UPDATE) with no audit_log row at all — every other status-flipping
 * admin mutation in this app (box-adopters approve/reject, box-photos
 * approve/reject) records one. Both POST and DELETE now batch their write
 * with an audit_log INSERT in the SAME db.batch(), same
 * action='update'/entity convention the box-adopters approve route uses —
 * before/after JSON carry `{venue_id, email}` (add) or
 * `{venue_id, email, unsubscribed_at}` (remove), the one detail worth
 * recording for a single-column host-list mutation.
 *
 * Single-language alert emails: POST also accepts an admin-picked `lang`
 * ("en"/"es", strict via resolveEmailLang — anything else defaults to
 * "en") and stores it on the new alert_subscriptions row, so the welcome
 * email below (and every future alert this host receives) renders in ONLY
 * that language, per the same box_adopters.lang/alert_subscriptions.lang
 * scheme migrations/0011_alert_email_lang.sql adds for the public forms.
 */

import { NextResponse, type NextRequest } from "next/server";
import { adminWriteAccess } from "@/lib/adminAuthErrors";
import { FIELD_LIMITS } from "@/lib/fieldLimits";
import { isValidEmail, normalizeEmail } from "@/lib/email";
import { resolveEmailOrigin } from "@/lib/alertOrigin";
import { logFormFailure } from "@/lib/logger";
import { resolveEmailLang } from "@/lib/i18n";
import {
  findHostSubscription,
  insertHostSubscriptionStatement,
  loadHostSubscriptions,
  removeHostSubscriptionStatement,
  sendHostWelcomeEmail,
} from "@/lib/boxAlerts";
import { auditStatement } from "@/lib/auditLog";
import { getCloudflareContext } from "@/lib/cloudflareContext";

/** Normalizes ONCE at this route's boundary (item 3) — every lookup/write below reuses this same value, so "Foo@X.com" and "foo@x.com" are always the same row. */
function parseEmail(raw: unknown): string | null {
  const email = typeof raw === "string" ? normalizeEmail(raw) : "";
  if (!email || email.length > FIELD_LIMITS.EMAIL || !isValidEmail(email)) return null;
  return email;
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const access = await adminWriteAccess(req);
  if (access instanceof Response) return access;
  const { db, identity } = access;
  const { id: venueId } = await params;

  let body: { email?: unknown; lang?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Bad request" }, { status: 400 });
  }
  const email = parseEmail(body.email);
  if (!email) {
    return NextResponse.json({ ok: false, error: "Invalid email" }, { status: 422 });
  }
  // Admin's own language pick on the "add a host" panel — strict, same
  // convention every other lang-accepting route in this slice uses.
  const lang = resolveEmailLang(body.lang);

  const existing = await findHostSubscription(db, venueId, email);
  if (existing) {
    const result = existing.unsubscribed_at ? "refused" : "already";
    if (result === "refused") {
      return NextResponse.json({ ok: false, error: "previously_unsubscribed" }, { status: 409 });
    }
    const hosts = await loadHostSubscriptions(db, venueId);
    return NextResponse.json({ ok: true, result, hosts });
  }

  const timestamp = new Date().toISOString();
  const { statement: insertStatement, unsubscribeToken } = insertHostSubscriptionStatement(
    db,
    { venueId, email, lang },
    new Date(timestamp),
  );
  const insertAudit = auditStatement(db, identity, {
    entity: "box_host_alert",
    entityId: venueId,
    action: "update",
    before: null,
    after: { venue_id: venueId, email },
    timestamp,
  });
  await db.batch([insertStatement, insertAudit]);

  // The welcome email is best-effort and never holds up the response: it runs
  // via ctx.waitUntil (same shape as the public check-in route's alerts),
  // falling back to an un-awaited, already-caught promise with no live ctx.
  const origin = resolveEmailOrigin(req);
  const welcomePromise = (async () => {
    const boxRow = await db.prepare("SELECT name FROM venues WHERE id = ?").bind(venueId).first<{ name: string }>();
    await sendHostWelcomeEmail({
      to: email,
      boxName: boxRow?.name ?? venueId,
      origin,
      unsubscribeToken,
      // The value already validated above — no reason to round-trip D1
      // for a lang we just inserted ourselves.
      lang,
    });
  })().catch((err) => {
    logFormFailure("alerts", "send_failed", { message: err instanceof Error ? err.message : "unknown error" });
  });
  try {
    getCloudflareContext().ctx.waitUntil(welcomePromise);
  } catch {
    // No live ExecutionContext: the promise above still runs and is caught.
  }

  const hosts = await loadHostSubscriptions(db, venueId);
  return NextResponse.json({ ok: true, result: "added", hosts });
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const access = await adminWriteAccess(req);
  if (access instanceof Response) return access;
  const { db, identity } = access;
  const { id: venueId } = await params;

  let body: { email?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Bad request" }, { status: 400 });
  }
  const email = parseEmail(body.email);
  if (!email) {
    return NextResponse.json({ ok: false, error: "Invalid email" }, { status: 422 });
  }

  const timestamp = new Date().toISOString();
  const removeStatement = removeHostSubscriptionStatement(db, venueId, email, new Date(timestamp));
  const insertAudit = auditStatement(db, identity, {
    entity: "box_host_alert",
    entityId: venueId,
    action: "update",
    before: { venue_id: venueId, email, unsubscribed_at: null },
    after: { venue_id: venueId, email, unsubscribed_at: timestamp },
    timestamp,
  });
  await db.batch([removeStatement, insertAudit]);

  const hosts = await loadHostSubscriptions(db, venueId);
  return NextResponse.json({ ok: true, hosts });
}
