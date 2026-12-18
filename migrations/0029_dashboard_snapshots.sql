-- migrations/0029_dashboard_snapshots.sql
--
-- Admin Dashboard speed (#992 slice A): the last good Cloudflare visitors and
-- PostHog map-usage numbers per period, so /admin paints from D1 instead of
-- waiting 1-2.5 s on those APIs. The old 1-hour cache was a per-isolate Map,
-- lost whenever the Worker was recycled. Read and written only by
-- src/lib/dashboardSnapshot.ts, which fails soft until this table exists.
--
-- key: '<section>:v<shape>:<period>', e.g. 'visitors:v1:30d'.
-- payload: the loader's JSON result. fetched_at: ISO time of that fetch.
-- ADD-only and idempotent (IF NOT EXISTS).

CREATE TABLE IF NOT EXISTS dashboard_snapshots (
  key        TEXT PRIMARY KEY,
  payload    TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);
