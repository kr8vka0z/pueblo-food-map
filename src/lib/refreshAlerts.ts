/**
 * Daily venue-refresh alerts (pending proposals >14d, source staleness >40d),
 * gated to 09:30 UTC on the prod-only 5-minute heartbeat cron (`scheduledTasks.ts`).
 *
 * Staleness uses `MAX(created_at)` on `change_proposals` (every successful run writes at least one
 * row, including date-only "still listed" rows; aborted runs write nothing; rows are never deleted).
 * ponytail: if a source ever had zero active venues, a run could succeed with zero rows; upgrade
 * path is a dedicated `refresh_runs` table.
 * `resendApiKey` is passed from `env.RESEND_API_KEY` (the binding handed to `scheduled()`).
 */

import { sendResendEmail } from "./emailSend";

export const PENDING_AGE_ALERT_DAYS = 14;
export const STALENESS_ALERT_DAYS = 40;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

// Distinct slot from emailRetention (09:00 UTC).
const ALERT_RUN_HOUR_UTC = 9;
const ALERT_RUN_MINUTE_UTC = 30;

/** True for exactly one of the 288 daily 5-minute cron ticks. */
export function shouldRunRefreshAlertsCheck(scheduledTimeMs: number): boolean {
  const d = new Date(scheduledTimeMs);
  return d.getUTCHours() === ALERT_RUN_HOUR_UTC && d.getUTCMinutes() === ALERT_RUN_MINUTE_UTC;
}

/** Exported for `refreshAlerts.sql.test.ts` to verify against real SQLite. */
export const PENDING_AGE_SQL =
  "SELECT COUNT(*) AS n, MIN(created_at) AS oldest FROM change_proposals WHERE status = 'pending' AND created_at < ?";

export interface PendingAgeCheck {
  shouldAlert: boolean;
  count: number;
  oldestCreatedAt: string | null;
  oldestAgeDays: number | null;
}

export async function checkPendingAge(db: D1Database, now: Date = new Date()): Promise<PendingAgeCheck> {
  const cutoff = new Date(now.getTime() - PENDING_AGE_ALERT_DAYS * MS_PER_DAY).toISOString();
  const row = await db.prepare(PENDING_AGE_SQL).bind(cutoff).first<{ n: number; oldest: string | null }>();
  const count = row?.n ?? 0;
  const oldest = row?.oldest ?? null;
  const oldestAgeDays = oldest ? Math.floor((now.getTime() - new Date(oldest).getTime()) / MS_PER_DAY) : null;
  return { shouldAlert: count > 0, count, oldestCreatedAt: oldest, oldestAgeDays };
}

const REFRESH_ALERT_SOURCES = ["plentiful", "osm", "care_and_share", "website", "usda_snap", "cdphe_wic"] as const;
/** Sources that alert even with zero rows ever written; newer sources opt in once they write their first row. */
const NEVER_RUN_ALERT_SOURCES: ReadonlySet<string> = new Set(["plentiful", "osm"]);
export type RefreshAlertSource = (typeof REFRESH_ALERT_SOURCES)[number];
const MONTHLY_SOURCES: ReadonlySet<string> = new Set(["usda_snap", "cdphe_wic"]);

/** Hardcoded IN-list for compile-time source set (ponytail: simpler than dynamic placeholder building). */
export const SOURCE_STALENESS_SQL =
  "SELECT source, MAX(created_at) AS last FROM change_proposals WHERE source IN ('plentiful','osm','care_and_share','website','usda_snap','cdphe_wic') GROUP BY source";

export interface SourceStalenessCheck {
  source: RefreshAlertSource;
  shouldAlert: boolean;
  lastRunAt: string | null;
  daysSinceLastRun: number | null;
}

export async function checkSourceStaleness(db: D1Database, now: Date = new Date()): Promise<SourceStalenessCheck[]> {
  const result = await db.prepare(SOURCE_STALENESS_SQL).all<{ source: string; last: string | null }>();
  const lastBySource = new Map(result.results.map((r) => [r.source, r.last]));

  const tracked = REFRESH_ALERT_SOURCES.filter((s) => NEVER_RUN_ALERT_SOURCES.has(s) || lastBySource.has(s));
  return tracked.map((source) => {
    const last = lastBySource.get(source) ?? null;
    const daysSinceLastRun = last ? Math.floor((now.getTime() - new Date(last).getTime()) / MS_PER_DAY) : null;
    const shouldAlert = last === null || (daysSinceLastRun !== null && daysSinceLastRun > STALENESS_ALERT_DAYS);
    return { source, shouldAlert, lastRunAt: last, daysSinceLastRun };
  });
}

const ALERT_TO = "issues@pueblofoodmap.com";

function sendAlertEmail(resendApiKey: string, subject: string, lines: string[]): Promise<void> {
  return sendResendEmail({ to: ALERT_TO, subject, text: lines.join("\n") }, resendApiKey);
}

export interface RefreshAlertsResult {
  pendingAgeAlertSent: boolean;
  staleSourcesAlerted: RefreshAlertSource[];
}

/** Runs both checks and sends one email per tripped condition (bounded to once/day by the cron gate). */
export async function runRefreshAlertsCheck(
  db: D1Database,
  resendApiKey: string | undefined,
  now: Date = new Date(),
): Promise<RefreshAlertsResult> {
  const pendingAge = await checkPendingAge(db, now);
  const staleness = await checkSourceStaleness(db, now);
  const staleSources = staleness.filter((s) => s.shouldAlert);

  if (!pendingAge.shouldAlert && staleSources.length === 0) {
    return { pendingAgeAlertSent: false, staleSourcesAlerted: [] };
  }

  if (!resendApiKey) {
    throw new Error("RESEND_API_KEY not configured — cannot send refresh alert(s)");
  }

  if (pendingAge.shouldAlert) {
    await sendAlertEmail(
      resendApiKey,
      `[PFM] ${pendingAge.count} data-refresh proposal(s) pending review over ${PENDING_AGE_ALERT_DAYS} days`,
      [
        `${pendingAge.count} change_proposals row(s) have sat in "pending" for more than ${PENDING_AGE_ALERT_DAYS} days.`,
        `Oldest: ${pendingAge.oldestCreatedAt} (${pendingAge.oldestAgeDays} day(s) old).`,
        "",
        "Review at https://pueblofoodmap.com/admin/places?show=review",
      ],
    );
  }

  // Sequential sends: bounded by the once-a-day gate, so per-send isolation isn't needed.
  for (const s of staleSources) {
    await sendAlertEmail(
      resendApiKey,
      `[PFM] ${s.source} venue refresh hasn't completed successfully in over ${STALENESS_ALERT_DAYS} days`,
      [
        s.lastRunAt
          ? `The last successful ${s.source} refresh completed ${s.lastRunAt} (${s.daysSinceLastRun} day(s) ago).`
          : `No successful ${s.source} refresh run has ever been recorded.`,
        `${MONTHLY_SOURCES.has(s.source) ? 'The "SNAP and WIC List Check" runs monthly' : "This source runs weekly"} — it should be completing well inside the ${STALENESS_ALERT_DAYS}-day threshold.`,
        "",
        `Check the workflow: https://github.com/kr8vka0z/pueblo-food-map/actions/workflows/${MONTHLY_SOURCES.has(s.source) ? "refresh-snap-wic.yml" : "refresh-proposals.yml"}`,
      ],
    );
  }

  return { pendingAgeAlertSent: pendingAge.shouldAlert, staleSourcesAlerted: staleSources.map((s) => s.source) };
}
