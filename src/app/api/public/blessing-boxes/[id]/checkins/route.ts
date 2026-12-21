/**
 * POST /api/public/blessing-boxes/[id]/checkins — public blessing-box check-in write path.
 *
 * Order: parse/Turnstile/honeypot -> visitor rate limit -> box rate limit -> validate -> insert.
 * Visitor cap runs BEFORE box cap so one over-tapping visitor cannot burn the shared box budget;
 * distinct `rate_limit_visitor` / `rate_limit_box` error codes map to distinct user copy.
 * Alerts run via `ctx.waitUntil()` and never block or fail the check-in response.
 * Response includes fresh `status`/`lastFilledAt` plus `checkinId` (for follow-up photo upload)
 * and `needsToken` (for `'took'` needs-ask follow-up).
 */

import { NextRequest, NextResponse } from "next/server";
import { getCloudflareContext } from "@/lib/cloudflareContext";
import { checkAndIncrement } from "@/lib/checkinRateLimit";
import { computeNeedsToken } from "@/lib/boxNeedsToken";
import { FIELD_LIMITS } from "@/lib/fieldLimits";
import { logFormFailure } from "@/lib/logger";
import { dispatchServerEvent, SERVER_EVENTS } from "@/lib/posthogServerEvent";
import { bustEdgeCache } from "@/lib/edgeCache";
import {
  computeBoxStatus,
  computeLastFilledAt,
  loadVisibleCheckins,
  type BoxStatus,
  type CheckinKind,
  type CheckinStatusInput,
} from "@/lib/blessingBoxes";
import { notifyBoxAlerts } from "@/lib/boxAlerts";
import { resolveEmailOrigin } from "@/lib/alertOrigin";
import { parsePublicPost } from "@/lib/publicRequest";
import { sendAdminNotice } from "@/lib/emailSend";

export const dynamic = "force-dynamic";

const CHECKIN_KINDS: readonly CheckinKind[] = ["filled", "took", "low", "empty", "problem"];
const KINDS_ALLOWING_NOTE: ReadonlySet<CheckinKind> = new Set(["filled", "problem"]);

// High enough for an honest busy distribution hour while still stopping automated floods.
const MAX_PER_BOX_PER_HOUR = 300;
const MAX_PER_VISITOR_PER_BOX_PER_HOUR = 6;

interface CheckinPayload {
  kind?: string;
  note?: string;
  website?: string;
  turnstileToken?: string;
  /** `"box"` (invisible key) or `"fallback"` (managed key); anything else defaults to `"box"`. */
  turnstileKey?: string;
  /** Opaque per-browser rate-limit key; never persisted to `box_checkins`. */
  clientToken?: string;
}

interface BoxLookupRow {
  id: string;
  removed_on: string | null;
}

async function sendProblemReportEmail(boxId: string, boxName: string, note: string | null): Promise<void> {
  const lines = [`Box: ${boxName}`, `Box ID: ${boxId}`, ``, `Problem reported:`, note || "(no note provided)"];
  await sendAdminNotice(`[PFM Blessing Box] Problem reported — ${boxName}`, lines.join("\n"));
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { id: boxId } = await params;

  const pre = await parsePublicPost<CheckinPayload>(req, "checkin", "box");
  if (pre instanceof NextResponse) return pre;
  const { body, db, rateLimitSecret: checkinRateLimitSecret } = pre;

  // Visitor cap runs before box cap so one spammer can't exhaust the shared box cap.
  const clientToken = typeof body.clientToken === "string" ? body.clientToken.slice(0, 200) : null;
  if (clientToken) {
    const visitorCap = await checkAndIncrement(
      db,
      checkinRateLimitSecret,
      { scope: "visitor-box", id: `${clientToken}:${boxId}` },
      MAX_PER_VISITOR_PER_BOX_PER_HOUR,
    );
    if (!visitorCap) {
      return NextResponse.json({ ok: false, error: "rate_limit_visitor" }, { status: 429 });
    }
  }

  const boxCap = await checkAndIncrement(
    db,
    checkinRateLimitSecret,
    { scope: "box", id: boxId },
    MAX_PER_BOX_PER_HOUR,
  );
  if (!boxCap) {
    return NextResponse.json({ ok: false, error: "rate_limit_box" }, { status: 429 });
  }

  const kind = body.kind;
  if (typeof kind !== "string" || !CHECKIN_KINDS.includes(kind as CheckinKind)) {
    return NextResponse.json({ ok: false, error: "Invalid kind" }, { status: 422 });
  }
  const checkinKind = kind as CheckinKind;

  let note: string | null = null;
  if (KINDS_ALLOWING_NOTE.has(checkinKind) && typeof body.note === "string" && body.note.trim() !== "") {
    const trimmed = body.note.trim();
    if (trimmed.length > FIELD_LIMITS.BOX_CHECKIN_NOTE) {
      return NextResponse.json(
        { ok: false, error: `Note must be ${FIELD_LIMITS.BOX_CHECKIN_NOTE} characters or fewer` },
        { status: 422 },
      );
    }
    note = trimmed;
  }

  const box = await db
    .prepare("SELECT v.id, b.removed_on FROM venues v JOIN blessing_boxes b ON b.venue_id = v.id WHERE v.id = ? AND v.category = 'blessing_box' AND v.status != 'archived'")
    .bind(boxId)
    .first<BoxLookupRow>();
  if (!box) {
    return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
  }
  const outOfService = box.removed_on !== null && box.removed_on !== "";

  // Read prior status before insert for status-transition alerts; failure falls back to null (never blocks check-in).
  let prevStatus: BoxStatus | null = null;
  if (checkinKind === "empty" || checkinKind === "low" || checkinKind === "filled") {
    try {
      const priorCheckins = await loadVisibleCheckins(db, boxId);
      prevStatus = computeBoxStatus(priorCheckins, new Date(), outOfService);
    } catch (err) {
      logFormFailure("checkin", "db_unavailable", {
        message: err instanceof Error ? err.message : "unknown error",
      });
    }
  }

  let newCheckinId: number | null = null;
  try {
    const insertResult = await db
      .prepare("INSERT INTO box_checkins (venue_id, kind, note) VALUES (?, ?, ?)")
      .bind(boxId, checkinKind, note)
      .run();
    const rawId = insertResult.meta?.last_row_id;
    if (typeof rawId === "number") newCheckinId = rawId;
  } catch (err) {
    logFormFailure("checkin", "db_write_failed", {
      message: err instanceof Error ? err.message : "unknown error",
    });
    return NextResponse.json({ ok: false, error: "db_write_failed" }, { status: 502 });
  }

  if (checkinKind === "problem") {
    try {
      const boxName = (await db.prepare("SELECT name FROM venues WHERE id = ?").bind(boxId).first<{ name: string }>())
        ?.name ?? boxId;
      await sendProblemReportEmail(boxId, boxName, note);
    } catch (err) {
      // Best-effort: the check-in row is already committed.
      logFormFailure("checkin", "send_failed", {
        message: err instanceof Error ? err.message : "unknown error",
      });
    }
  }

  await bustEdgeCache(req, ["/api/public/blessing-boxes"]);

  // Background alerts: never block or fail the check-in response.
  const alertsPromise = notifyBoxAlerts(db, {
    venueId: boxId,
    kind: checkinKind,
    prevStatus,
    origin: resolveEmailOrigin(req),
    rateLimitSecret: checkinRateLimitSecret,
  }).catch((err) => {
    logFormFailure("checkin", "send_failed", {
      message: err instanceof Error ? err.message : "unknown error",
    });
  });
  try {
    getCloudflareContext().ctx.waitUntil(alertsPromise);
  } catch {
    // No ExecutionContext (local dev / tests); promise runs un-awaited with catch above.
  }

  const checkins: CheckinStatusInput[] = await loadVisibleCheckins(db, boxId);
  const now = new Date();

  const needsToken =
    checkinKind === "took" && newCheckinId !== null
      ? await computeNeedsToken(checkinRateLimitSecret, newCheckinId, clientToken)
      : undefined;

  dispatchServerEvent(SERVER_EVENTS.BOX_CHECKIN, { boxId, kind });
  return NextResponse.json({
    ok: true,
    status: computeBoxStatus(checkins, now, outOfService),
    lastFilledAt: computeLastFilledAt(checkins),
    checkinId: newCheckinId,
    needsToken,
  });
}
