/**
 * D1-backed atomic shared-counter rate limiter for Blessing Box writes and public submit forms.
 *
 * - Uses D1 (not per-isolate memory) via its own `box_checkin_rate_limit` table so counts stay
 *   global across Worker isolates without coupling to Better Auth's internal `rateLimit` schema.
 * - Keys are HMAC-SHA256'd with dedicated `CHECKIN_RATE_LIMIT_SECRET` (never `TURNSTILE_SECRET_KEY`,
 *   so rotating Turnstile doesn't zero open buckets); raw box IDs, client tokens, emails, and IPs
 *   are never stored as column values.
 * - Uses a single atomic `INSERT ... ON CONFLICT DO UPDATE ... RETURNING` statement per check.
 */

import { toHex } from "@/lib/alertTokens";

const MS_PER_HOUR = 60 * 60 * 1000;

/** HMAC-SHA256 hex digest; also reused by `src/lib/boxNeedsToken.ts`. */
export async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return toHex(new Uint8Array(signature));
}

export interface RateLimitScope {
  scope: string;
  /** Capped identifier (box id, client token, normalized email, or IP); only ever HMAC-hashed. */
  id: string;
}

/**
 * Atomically increments the hourly D1 counter and returns true if `count <= max`.
 * Fails closed (`false`) on D1 errors so partial outages block abuse rather than allowing unlimited writes.
 */
export async function checkAndIncrement(
  db: D1Database,
  secret: string,
  { scope, id }: RateLimitScope,
  max: number,
  now: Date = new Date(),
): Promise<boolean> {
  const bucket = Math.floor(now.getTime() / MS_PER_HOUR);
  const key = await hmacHex(secret, `${scope}:${id}:${bucket}`);

  try {
    const row = await db
      .prepare(
        `INSERT INTO box_checkin_rate_limit (key, bucket, count) VALUES (?, ?, 1)
         ON CONFLICT(key) DO UPDATE SET count = count + 1
         RETURNING count`,
      )
      .bind(key, bucket)
      .first<{ count: number }>();

    // Best-effort sweep of buckets >2h old; failures must not fail the check above.
    try {
      await db.prepare("DELETE FROM box_checkin_rate_limit WHERE bucket < ?").bind(bucket - 2).run();
    } catch {
      // best-effort only
    }

    const count = row?.count ?? Number.POSITIVE_INFINITY;
    return count <= max;
  } catch {
    return false; // fail closed
  }
}
