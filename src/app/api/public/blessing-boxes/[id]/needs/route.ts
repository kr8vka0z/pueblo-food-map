/**
 * POST /api/public/blessing-boxes/[id]/needs — attaches optional need keys/note to a `'took'` check-in.
 *
 * Guard order: Turnstile/honeypot -> in-memory field validation + HMAC ownership proof ->
 * visitor-first rate limit -> single atomic guarded UPDATE (`visibility = 'visible'`, 15m window,
 * replace-on-repeat). Validation and HMAC run ahead of D1 rate limiting so bad/forged requests
 * never consume the shared box budget or touch D1.
 */

import { NextRequest, NextResponse } from "next/server";
import { getCloudflareContext } from "@/lib/cloudflareContext";
import { positiveInt } from "@/lib/positiveInt";
import { checkAndIncrement } from "@/lib/checkinRateLimit";
import { computeNeedsToken, timingSafeEqualHex } from "@/lib/boxNeedsToken";
import { FIELD_LIMITS } from "@/lib/fieldLimits";
import { logFormFailure } from "@/lib/logger";
import { bustEdgeCache } from "@/lib/edgeCache";
import { parseNeedsField } from "@/lib/blessingBoxes";
import { parsePublicPost } from "@/lib/publicRequest";

export const dynamic = "force-dynamic";

const MAX_PER_BOX_PER_HOUR = 300;
const MAX_PER_VISITOR_PER_BOX_PER_HOUR = 6;
const NEEDS_ATTACH_WINDOW_MS = 15 * 60 * 1000;

interface NeedsPayload {
  checkinId?: number;
  needsToken?: string;
  needs?: unknown;
  note?: string;
  website?: string;
  turnstileToken?: string;
  turnstileKey?: string;
  clientToken?: string;
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { id: boxId } = await params;

  const pre = await parsePublicPost<NeedsPayload>(req, "checkin_needs", "box", false);
  if (pre instanceof NextResponse) return pre;
  const { body, rateLimitSecret: checkinRateLimitSecret } = pre;

  const checkinId = positiveInt(body.checkinId);
  if (checkinId === null) {
    return NextResponse.json({ ok: false, error: "Invalid checkinId" }, { status: 422 });
  }

  if (typeof body.needsToken !== "string" || body.needsToken === "") {
    return NextResponse.json({ ok: false, error: "Invalid needsToken" }, { status: 422 });
  }

  const parsedNeeds = parseNeedsField(body.needs);
  if (!parsedNeeds.ok) {
    return NextResponse.json({ ok: false, error: "invalid_need_key" }, { status: 400 });
  }

  let note: string | null = null;
  if (typeof body.note === "string" && body.note.trim() !== "") {
    const trimmed = body.note.trim();
    if (trimmed.length > FIELD_LIMITS.BOX_CHECKIN_NOTE) {
      return NextResponse.json(
        { ok: false, error: `Note must be ${FIELD_LIMITS.BOX_CHECKIN_NOTE} characters or fewer` },
        { status: 422 },
      );
    }
    note = trimmed;
  }

  // Stateless HMAC ownership proof; runs before rate limiting so forged requests never burn D1 budget.
  const clientToken = typeof body.clientToken === "string" ? body.clientToken.slice(0, 200) : null;
  const expectedToken = await computeNeedsToken(checkinRateLimitSecret, checkinId, clientToken);
  if (!timingSafeEqualHex(expectedToken, body.needsToken)) {
    return NextResponse.json({ ok: false, error: "invalid_needs_token" }, { status: 403 });
  }

  const { env: { ADMIN_DB: db } } = getCloudflareContext();

  // Visitor cap runs before box cap so one spammer can't exhaust the shared box cap.
  if (clientToken) {
    const visitorCap = await checkAndIncrement(
      db,
      checkinRateLimitSecret,
      { scope: "needs-visitor-box", id: `${clientToken}:${boxId}` },
      MAX_PER_VISITOR_PER_BOX_PER_HOUR,
    );
    if (!visitorCap) {
      return NextResponse.json({ ok: false, error: "rate_limit_visitor" }, { status: 429 });
    }
  }
  const boxCap = await checkAndIncrement(
    db,
    checkinRateLimitSecret,
    { scope: "needs-box", id: boxId },
    MAX_PER_BOX_PER_HOUR,
  );
  if (!boxCap) {
    return NextResponse.json({ ok: false, error: "rate_limit_box" }, { status: 429 });
  }

  const cutoff = new Date(Date.now() - NEEDS_ATTACH_WINDOW_MS).toISOString();
  const needsJson = parsedNeeds.keys.length > 0 ? JSON.stringify(parsedNeeds.keys) : null;

  try {
    const result = await db
      .prepare(
        // `visibility = 'visible'` prevents a visitor's follow-up from overwriting an admin-hidden row.
        "UPDATE box_checkins SET needs = ?, note = ? WHERE id = ? AND venue_id = ? AND kind = 'took' AND visibility = 'visible' AND created_at >= ?",
      )
      .bind(needsJson, note, checkinId, boxId, cutoff)
      .run();
    if (result.meta?.changes !== 1) {
      return NextResponse.json({ ok: false, error: "not_found_or_expired" }, { status: 404 });
    }
  } catch (err) {
    logFormFailure("checkin_needs", "db_write_failed", {
      message: err instanceof Error ? err.message : "unknown error",
    });
    return NextResponse.json({ ok: false, error: "db_write_failed" }, { status: 502 });
  }

  await bustEdgeCache(req, ["/api/public/blessing-boxes"]);

  return NextResponse.json({ ok: true });
}
