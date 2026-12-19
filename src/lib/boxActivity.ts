/**
 * Paginated SQLite `UNION ALL` activity feed for `/boxes/activity` (visible
 * non-problem check-ins + `box_events`) and per-box `/box/<id>/history`.
 * Joins live non-archived `blessing_box` venues so archived boxes drop out.
 *
 * `includeBoxExtras` is a separate opt-in flag (rather than inferred from
 * `venueId`) because the global `/boxes/activity` page also filters by a
 * single `venueId` without switching to per-box photo/sponsor history; the
 * builder requires both `includeBoxExtras && venueId` so callers cannot dump
 * network-wide photo/sponsor history.
 */

import { BOX_EVENT_KINDS, type BoxEventKind } from "@/lib/boxEvents";
import type { CheckinKind } from "@/lib/blessingBoxes";

const CHECKIN_ACTIVITY_KINDS: readonly Exclude<CheckinKind, "problem">[] = ["filled", "took", "low", "empty"];

export type ActivityKind = Exclude<CheckinKind, "problem"> | BoxEventKind;
export const ACTIVITY_KINDS: readonly ActivityKind[] = [...CHECKIN_ACTIVITY_KINDS, ...BOX_EVENT_KINDS];

/** Per-box history kinds; excluded from `ACTIVITY_KINDS` so global feed filters don't offer empty options. */
export type PerBoxActivityKind = "photo_added" | "sponsor_added";

const CHECKIN_KIND_SET: ReadonlySet<string> = new Set(CHECKIN_ACTIVITY_KINDS);
const EVENT_KIND_SET: ReadonlySet<string> = new Set(BOX_EVENT_KINDS);

export interface ActivityItem {
  source: "checkin" | "event" | "photo" | "sponsor";
  kind: ActivityKind | PerBoxActivityKind;
  detail: string | null;
  photoId: number | null;
  createdAt: string;
  venueId: string;
  venueName: string;
  venueAddress: string;
}

export interface ActivityFilters {
  venueId?: string;
  kind?: string;
  /**
   * `'YYYY-MM-DD'`, inclusive UTC day start (malformed values ignored).
   * ponytail: UTC day bounds rather than America/Denver, so "today" can be off
   * by up to 7 hours; upgrade by converting local calendar days via Denver offset.
   */
  from?: string;
  /** `'YYYY-MM-DD'`, inclusive through UTC day end (same UTC boundary note as `from`). */
  to?: string;
  page?: number;
  pageSize?: number;
  /** Adds approved photo/sponsor halves only when `venueId` is also set (prevents network-wide dumps). */
  includeBoxExtras?: boolean;
}

export interface ActivityPage {
  items: ActivityItem[];
  hasMore: boolean;
  page: number;
}

export const ACTIVITY_PAGE_SIZE_DEFAULT = 25;
const ACTIVITY_PAGE_SIZE_MAX = 100;
const ACTIVITY_PAGE_MAX = 200;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function clampPage(page: number | undefined): number {
  if (!Number.isFinite(page) || !page || page < 1) return 1;
  return Math.min(Math.floor(page as number), ACTIVITY_PAGE_MAX);
}

export function clampPageSize(size: number | undefined): number {
  if (!Number.isFinite(size) || !size || (size as number) < 1) return ACTIVITY_PAGE_SIZE_DEFAULT;
  return Math.min(Math.floor(size as number), ACTIVITY_PAGE_SIZE_MAX);
}

function nextDayUtcIso(dateStr: string): string | null {
  if (!DATE_RE.test(dateStr)) return null;
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return null;
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString();
}

function startOfDayUtcIso(dateStr: string): string | null {
  if (!DATE_RE.test(dateStr)) return null;
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

interface HalfQuery {
  sql: string;
  params: unknown[];
}

const VENUE_JOIN = "JOIN venues v ON v.id = t.venue_id AND v.category = 'blessing_box' AND v.status != 'archived'";

function buildCheckinHalf(filters: ActivityFilters): HalfQuery {
  const clauses = ["t.visibility = 'visible'", "t.kind != 'problem'"];
  const params: unknown[] = [];
  if (filters.venueId) {
    clauses.push("t.venue_id = ?");
    params.push(filters.venueId);
  }
  if (filters.kind) {
    if (CHECKIN_KIND_SET.has(filters.kind)) {
      clauses.push("t.kind = ?");
      params.push(filters.kind);
    } else {
      clauses.push("1 = 0");
    }
  }
  const fromIso = filters.from ? startOfDayUtcIso(filters.from) : null;
  if (fromIso) {
    clauses.push("t.created_at >= ?");
    params.push(fromIso);
  }
  const toIso = filters.to ? nextDayUtcIso(filters.to) : null;
  if (toIso) {
    clauses.push("t.created_at < ?");
    params.push(toIso);
  }
  const sql = `SELECT t.venue_id AS venue_id, v.name AS venue_name, v.address AS venue_address,
    'checkin' AS source, t.kind AS kind, NULL AS detail, NULL AS photo_id, t.created_at AS created_at, t.id AS row_id
    FROM box_checkins t
    ${VENUE_JOIN}
    WHERE ${clauses.join(" AND ")}`;
  return { sql, params };
}

function buildEventHalf(filters: ActivityFilters): HalfQuery {
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (filters.venueId) {
    clauses.push("t.venue_id = ?");
    params.push(filters.venueId);
  }
  if (filters.kind) {
    if (EVENT_KIND_SET.has(filters.kind)) {
      clauses.push("t.kind = ?");
      params.push(filters.kind);
    } else {
      clauses.push("1 = 0");
    }
  }
  const fromIso = filters.from ? startOfDayUtcIso(filters.from) : null;
  if (fromIso) {
    clauses.push("t.created_at >= ?");
    params.push(fromIso);
  }
  const toIso = filters.to ? nextDayUtcIso(filters.to) : null;
  if (toIso) {
    clauses.push("t.created_at < ?");
    params.push(toIso);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const sql = `SELECT t.venue_id AS venue_id, v.name AS venue_name, v.address AS venue_address,
    'event' AS source, t.kind AS kind, t.detail AS detail, NULL AS photo_id, t.created_at AS created_at, t.id AS row_id
    FROM box_events t
    ${VENUE_JOIN}
    ${where}`;
  return { sql, params };
}

// ponytail: photo and sponsor halves ignore `filters.kind` (only used on per-box
// unfiltered `/box/<id>/history`); add kind gating here if per-box history adds kind filters.
function buildPhotoHalf(filters: ActivityFilters): HalfQuery {
  const clauses = ["t.status = 'approved'"];
  const params: unknown[] = [];
  if (filters.venueId) {
    clauses.push("t.venue_id = ?");
    params.push(filters.venueId);
  }
  const fromIso = filters.from ? startOfDayUtcIso(filters.from) : null;
  if (fromIso) {
    clauses.push("t.created_at >= ?");
    params.push(fromIso);
  }
  const toIso = filters.to ? nextDayUtcIso(filters.to) : null;
  if (toIso) {
    clauses.push("t.created_at < ?");
    params.push(toIso);
  }
  const sql = `SELECT t.venue_id AS venue_id, v.name AS venue_name, v.address AS venue_address,
    'photo' AS source, 'photo_added' AS kind, NULL AS detail, t.id AS photo_id, t.created_at AS created_at, t.id AS row_id
    FROM box_photos t
    ${VENUE_JOIN}
    WHERE ${clauses.join(" AND ")}`;
  return { sql, params };
}

// Selects only `display_name` (never `email`) and dates entries by `reviewed_at` (approval time).
function buildSponsorHalf(filters: ActivityFilters): HalfQuery {
  const clauses = ["t.status = 'approved'", "t.reviewed_at IS NOT NULL"];
  const params: unknown[] = [];
  if (filters.venueId) {
    clauses.push("t.venue_id = ?");
    params.push(filters.venueId);
  }
  const fromIso = filters.from ? startOfDayUtcIso(filters.from) : null;
  if (fromIso) {
    clauses.push("t.reviewed_at >= ?");
    params.push(fromIso);
  }
  const toIso = filters.to ? nextDayUtcIso(filters.to) : null;
  if (toIso) {
    clauses.push("t.reviewed_at < ?");
    params.push(toIso);
  }
  const sql = `SELECT t.venue_id AS venue_id, v.name AS venue_name, v.address AS venue_address,
    'sponsor' AS source, 'sponsor_added' AS kind, t.display_name AS detail, NULL AS photo_id, t.reviewed_at AS created_at, t.id AS row_id
    FROM box_adopters t
    ${VENUE_JOIN}
    WHERE ${clauses.join(" AND ")}`;
  return { sql, params };
}

/**
 * Builds the paginated `UNION ALL` query (`LIMIT pageSize + 1` to derive `hasMore`
 * without a separate `COUNT(*)`). `source` precedes `row_id` in `ORDER BY` for
 * deterministic tie-breaking across independent autoincrement sequences.
 * ponytail: plain OFFSET paging can repeat or skip a row if a new check-in lands
 * between page loads; upgrade to keyset paging on `(created_at, source, row_id)` if needed.
 */
export function buildActivityQuery(filters: ActivityFilters): { sql: string; params: unknown[] } {
  const page = clampPage(filters.page);
  const pageSize = clampPageSize(filters.pageSize);
  const offset = (page - 1) * pageSize;

  // Require both `includeBoxExtras` and `venueId` so callers cannot dump network-wide photo/sponsor history.
  const halves: HalfQuery[] = [buildCheckinHalf(filters), buildEventHalf(filters)];
  if (filters.includeBoxExtras && filters.venueId) {
    halves.push(buildPhotoHalf(filters), buildSponsorHalf(filters));
  }

  const sql = `SELECT * FROM (
    ${halves.map((h) => h.sql).join("\n    UNION ALL\n    ")}
  )
  ORDER BY created_at DESC, source DESC, row_id DESC
  LIMIT ? OFFSET ?`;

  return { sql, params: [...halves.flatMap((h) => h.params), pageSize + 1, offset] };
}

interface ActivityRow {
  venue_id: string;
  venue_name: string;
  venue_address: string;
  source: "checkin" | "event" | "photo" | "sponsor";
  kind: ActivityKind | PerBoxActivityKind;
  detail: string | null;
  photo_id: number | null;
  created_at: string;
}

function mapRowToItem(row: ActivityRow): ActivityItem {
  return {
    source: row.source,
    kind: row.kind,
    detail: row.detail,
    photoId: row.photo_id,
    createdAt: row.created_at,
    venueId: row.venue_id,
    venueName: row.venue_name,
    venueAddress: row.venue_address,
  };
}

export async function loadBoxActivity(db: D1Database, filters: ActivityFilters): Promise<ActivityPage> {
  const page = clampPage(filters.page);
  const pageSize = clampPageSize(filters.pageSize);
  const { sql, params } = buildActivityQuery(filters);
  const result = await db.prepare(sql).bind(...params).all<ActivityRow>();
  const rows = result.results ?? [];
  const hasMore = rows.length > pageSize;
  return { items: rows.slice(0, pageSize).map(mapRowToItem), hasMore, page };
}
