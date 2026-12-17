/**
 * eventsApiAuth.ts — fail-closed Bearer-token gate for the scoped machine-to-
 * machine Events API (/api/agent/events/* and /api/agent/geocode).
 *
 * WHY separate from getAdminDb() / Better Auth:
 * Better Auth (email code + passkey) remains the sole gate for /admin and
 * /api/admin/*. This helper authorizes ONLY the events-scoped automation
 * routes via an explicit `Authorization: Bearer <token>` header against the
 * dedicated Worker runtime secret `EVENTS_API_TOKEN`. Because no ambient
 * browser cookie is read, browser CSRF does not apply; because it never
 * touches venues, users, publish, or submissions, a leaked token cannot reach
 * any other admin surface.
 *
 * Fail-closed rules:
 * - Unset, blank, or short (< 32 chars) `EVENTS_API_TOKEN` -> 401 (never
 *   fail-open, and does not advertise whether the endpoint is configured).
 * - Missing or non-Bearer Authorization header -> 401.
 * - Constant-time comparison via the repo's existing HMAC-SHA256 + XOR hex
 *   helpers (`hmacHex` + `timingSafeEqualHex`) so neither token content nor
 *   token length leaks via timing.
 *
 * Audit identity: returns `identity.email = "events-api"` (no "@"), which
 * `/admin/activity` (src/lib/activityLog.ts) automatically groups under
 * "Automatic" per day so automated adds are distinguishable from browser
 * admin sessions.
 */

import { NextResponse } from "next/server";
import { getCloudflareContext } from "@/lib/cloudflareContext";
import type { AdminDbAccess } from "@/lib/adminDb";
import { hmacHex } from "@/lib/checkinRateLimit";
import { timingSafeEqualHex } from "@/lib/boxNeedsToken";
import { logEventsApiAuthFailure } from "@/lib/logger";

/** Minimum length for EVENTS_API_TOKEN so an accidental placeholder can never unlock the API. */
export const MIN_EVENTS_API_TOKEN_LENGTH = 32;

/** System actor stored in events.created_by / updated_by and audit_log.actor_email. */
export const EVENTS_API_ACTOR = "events-api";

function unauthorized(): NextResponse {
  return NextResponse.json(
    { ok: false, error: "unauthorized" },
    { status: 401, headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * Verifies the Bearer token against `EVENTS_API_TOKEN` and returns an
 * `AdminDbAccess` scoped to `EVENTS_API_ACTOR`, or a 401 `Response`.
 */
export async function authorizeEventsApi(req: Request): Promise<AdminDbAccess | Response> {
  // AGENTS.md "Runtime reads": read secrets from process.env inside a request.
  const expected = (process.env.EVENTS_API_TOKEN ?? "").trim();
  if (expected.length < MIN_EVENTS_API_TOKEN_LENGTH) {
    logEventsApiAuthFailure("not_configured");
    return unauthorized();
  }

  const header = req.headers.get("authorization") ?? "";
  if (!header.startsWith("Bearer ")) {
    logEventsApiAuthFailure("missing_token");
    return unauthorized();
  }
  const provided = header.slice("Bearer ".length).trim();
  if (!provided) {
    logEventsApiAuthFailure("missing_token");
    return unauthorized();
  }

  const [providedMac, expectedMac] = await Promise.all([
    hmacHex(expected, provided),
    hmacHex(expected, expected),
  ]);
  if (!timingSafeEqualHex(providedMac, expectedMac)) {
    logEventsApiAuthFailure("invalid_token");
    return unauthorized();
  }

  const { env } = await getCloudflareContext({ async: true });
  return {
    db: env.ADMIN_DB,
    identity: { email: EVENTS_API_ACTOR },
  };
}
