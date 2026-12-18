/**
 * dashboardSnapshot.ts — the admin Dashboard's stored copy of its two
 * analytics sections (Cloudflare visitors, PostHog map usage), one D1 row per
 * section and period in `dashboard_snapshots` (migration 0029, #992).
 *
 * WHY: the loaders make 11 outside calls (1.1-2.5 s cold), and the old
 * per-isolate cache was lost whenever the Worker was recycled, which was most
 * visits. The page reads this table in its D1 burst instead and only calls
 * the APIs in the background (stale) or in a streamed section (missing).
 *
 * Freshness bands: under 1 hour, used as is; 1 to 24 hours, shown with an
 * "Updated" line and refreshed in the background; older, loaded live. In
 * production the hourly warm job (scheduledTasks.ts, shouldWarmDashboardSnapshot)
 * refreshes the default 30d period, so it is always under an hour old there.
 * The cron is production only, so staging relies on the 1 to 24 hour band.
 *
 * Everything here fails soft: production gets 0029 by hand at release time,
 * so a missing table must read as "no snapshot" and a write must be dropped.
 * A snapshot is a cache, not admin data, so its write carries no audit_log row.
 */

import { createFetchLimiter } from "@/lib/analyticsFetch";
import { loadVisitorsAnalytics, type DashboardPeriod, type VisitorsAnalytics } from "@/lib/cfAnalytics";
import { loadMapUsageAnalytics, type MapUsageAnalytics } from "@/lib/posthogQuery";

/** Under this, a section is used as is; older ones are refreshed in the background. */
const SNAPSHOT_FRESH_MS = 60 * 60 * 1000;
/** Older than this, a section is not shown at all and loads live instead. */
export const SNAPSHOT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** The hourly warm job's slot: the minute-0 tick of the 5-minute cron. */
export function shouldWarmDashboardSnapshot(scheduledTimeMs: number): boolean {
  return new Date(scheduledTimeMs).getUTCMinutes() === 0;
}

export type SnapshotSection<T> = { data: T; fetchedAt: string } | null;
export interface DashboardSnapshot {
  visitors: SnapshotSection<VisitorsAnalytics>;
  mapUsage: SnapshotSection<MapUsageAnalytics>;
}
export type SnapshotFreshness = "fresh" | "stale" | "missing";

// The v1 is bumped whenever a payload type changes shape, so an old row is
// never rendered into a new shape: it just reads as missing.
const snapshotKey = (section: "visitors" | "mapUsage", period: DashboardPeriod) => `${section}:v1:${period}`;

function parseRow<T>(row: { payload: string; fetched_at: string } | undefined): SnapshotSection<T> {
  if (!row) return null;
  try {
    return { data: JSON.parse(row.payload) as T, fetchedAt: row.fetched_at };
  } catch {
    return null;
  }
}

/** One SELECT for both sections. Never throws: a missing table or bad JSON reads as null. */
export async function readDashboardSnapshot(db: D1Database, period: DashboardPeriod): Promise<DashboardSnapshot> {
  try {
    const { results } = await db
      .prepare("SELECT key, payload, fetched_at FROM dashboard_snapshots WHERE key IN (?, ?)")
      .bind(snapshotKey("visitors", period), snapshotKey("mapUsage", period))
      .all<{ key: string; payload: string; fetched_at: string }>();
    const byKey = new Map(results.map((r) => [r.key, r]));
    return {
      visitors: parseRow<VisitorsAnalytics>(byKey.get(snapshotKey("visitors", period))),
      mapUsage: parseRow<MapUsageAnalytics>(byKey.get(snapshotKey("mapUsage", period))),
    };
  } catch {
    return { visitors: null, mapUsage: null };
  }
}

/** fresh: under 1 hour, use as is. stale: 1 to 24 hours, show it and refresh in the background. missing: none, or too old to show. */
export function snapshotFreshness(section: SnapshotSection<unknown>, now: Date): SnapshotFreshness {
  const age = section ? now.getTime() - Date.parse(section.fetchedAt) : NaN;
  if (!(age <= SNAPSHOT_MAX_AGE_MS)) return "missing"; // NaN (no row, bad date) lands here too
  return age < SNAPSHOT_FRESH_MS ? "fresh" : "stale";
}

/**
 * Runs both loaders once (one shared limiter: analyticsFetch.ts) and stores
 * only the sections that came back, so a Cloudflare outage never overwrites a
 * good visitors row with null. Returns both results. Never throws. `tokens`
 * is for scheduled(), which reads secrets from its env binding; left out,
 * each loader reads process.env.
 */
export async function refreshDashboardSnapshot(
  db: D1Database,
  env: Pick<CloudflareEnv, "POSTHOG_PROJECT_ID" | "POSTHOG_API_HOST">,
  period: DashboardPeriod,
  now: Date,
  tokens?: { cfAnalytics?: string; posthog?: string },
): Promise<{ visitors: VisitorsAnalytics | null; mapUsage: MapUsageAnalytics | null }> {
  const limit = createFetchLimiter();
  const started = Date.now();
  const [visitors, mapUsage] = await Promise.all([
    loadVisitorsAnalytics(period, now, limit, tokens?.cfAnalytics),
    loadMapUsageAnalytics(period, env.POSTHOG_PROJECT_ID, env.POSTHOG_API_HOST, now, limit, tokens?.posthog),
  ]);
  // How long the outside calls took: what every Dashboard render waited on
  // before #992, logged beside admin_dashboard_timing so the two can be compared.
  console.log(
    JSON.stringify({
      event: "admin_dashboard_analytics_refresh",
      period,
      ms: Date.now() - started,
      visitors: visitors !== null,
      mapUsage: mapUsage !== null,
    }),
  );
  const fetchedAt = now.toISOString();
  // The fetched_at guard keeps a slow, older refresh from overwriting a newer row.
  const upsert = (key: string, data: unknown) =>
    db
      .prepare(
        "INSERT INTO dashboard_snapshots (key, payload, fetched_at) VALUES (?, ?, ?) " +
          "ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, fetched_at = excluded.fetched_at " +
          "WHERE excluded.fetched_at >= dashboard_snapshots.fetched_at",
      )
      .bind(key, JSON.stringify(data), fetchedAt);
  try {
    const writes = [
      ...(visitors ? [upsert(snapshotKey("visitors", period), visitors)] : []),
      ...(mapUsage ? [upsert(snapshotKey("mapUsage", period), mapUsage)] : []),
    ];
    if (writes.length > 0) await db.batch(writes);
  } catch {
    // Missing table (0029 not applied yet) or a D1 hiccup: the numbers still render, only the copy is lost.
  }
  return { visitors, mapUsage };
}
