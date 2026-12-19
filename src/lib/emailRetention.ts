/**
 * 90-day email retention cleanup, run once daily (09:00 UTC) from `scheduledTasks.ts`.
 * Takes `env.ADMIN_DB` directly (no Next.js request context or admin session in `scheduled()`).
 *
 * - `public_submissions`: null `submitter_email` and `json_remove` its payload copy.
 * - `box_adopters`: blank rejected `email` to `''` in place (NOT NULL, row kept for audit).
 * - `alert_subscriptions`: DELETE unsubscribed rows (`UNIQUE(role, venue_id, email)` forbids
 *   blanking to `''`, and deleting prevents stale unsubscribe links from resubscribing a blank row).
 */

export const EMAIL_RETENTION_DAYS = 90;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** ISO cutoff computed in JS (not SQL `datetime('now')`) so tests can pin `now`. */
export function retentionCutoffIso(now: Date): string {
  return new Date(now.getTime() - EMAIL_RETENTION_DAYS * MS_PER_DAY).toISOString();
}

// Stateless once-daily gate (09:00 UTC = 2/3am Mountain) on the 5-minute cron.
const RETENTION_RUN_HOUR_UTC = 9;

/** True for exactly one of the 288 daily 5-minute cron ticks. */
export function shouldRunEmailRetention(scheduledTimeMs: number): boolean {
  const d = new Date(scheduledTimeMs);
  return d.getUTCHours() === RETENTION_RUN_HOUR_UTC && d.getUTCMinutes() === 0;
}

export interface EmailRetentionCounts {
  submissionsBlanked: number;
  adoptersBlanked: number;
  subscriptionsDeleted: number;
}

// `json_valid` guards against a single malformed payload aborting the entire UPDATE statement.
const BLANK_SUBMISSIONS_SQL = `
  UPDATE public_submissions
  SET submitter_email = NULL,
      payload = CASE WHEN json_valid(payload)
                      THEN json_remove(payload, '$.submitterEmail', '$.contactEmail')
                      ELSE payload END
  WHERE submitter_email IS NOT NULL AND created_at < ?
`;

const BLANK_ADOPTERS_SQL = `
  UPDATE box_adopters
  SET email = ''
  WHERE email <> '' AND status = 'rejected' AND reviewed_at IS NOT NULL AND reviewed_at < ?
`;

const DELETE_SUBSCRIPTIONS_SQL = `
  DELETE FROM alert_subscriptions
  WHERE unsubscribed_at IS NOT NULL AND unsubscribed_at < ?
`;

/** Isolates each table's cleanup so one table's D1 error does not skip the other two for 24h. */
async function runOne(db: D1Database, sql: string, cutoff: string, errors: string[]): Promise<number> {
  try {
    const result = await db.prepare(sql).bind(cutoff).run();
    return result.meta?.changes ?? 0;
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
    return 0;
  }
}

/** Thrown when >=1 statement fails; carries `counts` from statements that succeeded so logs keep them. */
export class EmailRetentionPartialFailure extends Error {
  constructor(
    message: string,
    public readonly counts: EmailRetentionCounts,
  ) {
    super(message);
    this.name = "EmailRetentionPartialFailure";
  }
}

/**
 * Runs all three cleanup statements sequentially and returns PII-free row counts.
 * Throws `EmailRetentionPartialFailure` if any statement fails (after attempting all three).
 */
export async function runEmailRetentionCleanup(
  db: D1Database,
  now: Date = new Date(),
): Promise<EmailRetentionCounts> {
  const cutoff = retentionCutoffIso(now);
  const errors: string[] = [];

  const submissionsBlanked = await runOne(db, BLANK_SUBMISSIONS_SQL, cutoff, errors);
  const adoptersBlanked = await runOne(db, BLANK_ADOPTERS_SQL, cutoff, errors);
  const subscriptionsDeleted = await runOne(db, DELETE_SUBSCRIPTIONS_SQL, cutoff, errors);

  const counts = { submissionsBlanked, adoptersBlanked, subscriptionsDeleted };

  if (errors.length > 0) {
    throw new EmailRetentionPartialFailure(`email retention cleanup: ${errors.join("; ")}`, counts);
  }

  return counts;
}
