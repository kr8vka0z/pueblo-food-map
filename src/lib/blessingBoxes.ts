/**
 * Blessing Boxes D1 queries and pure mapping/status helpers.
 *
 * Boxes are read live from D1 (never through the draft→publish snapshot
 * pipeline). Every public SELECT names columns explicitly rather than
 * `SELECT *` so private `host_contact` can never leak into `PublicBlessingBox`.
 */

import type { Venue } from "@/types/venue";
import { loadLatestApprovedPhotosForVenues, type PublicBoxPhoto } from "@/lib/boxPhotos";
import { loadApprovedAdopterNamesForVenues } from "@/lib/boxAdopters";
import { logBlessingBoxesReadFailure } from "@/lib/logger";
import { chunkArray, D1_MAX_BOUND_PARAMS } from "@/lib/d1";

export interface BoxVenueRow {
  id: string;
  name: string;
  lat: number;
  lng: number;
  address: string;
  source: string;
  last_verified: string;
}

export interface BoxJoinRow extends BoxVenueRow {
  host_name: string | null;
  host_note: string | null;
  most_needed: string | null;
  installed_on: string | null;
  removed_on: string | null;
}

export type CheckinKind = "filled" | "took" | "low" | "empty" | "problem";

/** Derived from check-ins via computeBoxStatus(); never stored. */
export type BoxStatus = "stocked" | "low" | "empty" | "unknown" | "out_of_service";

export interface CheckinStatusInput {
  kind: CheckinKind;
  visibility: "visible" | "hidden";
  created_at: string; // ISO 8601
}

/** Public check-in event: kind + timestamp only (no notes, no 'problem' rows). */
export interface PublicCheckinEvent {
  kind: Exclude<CheckinKind, "problem">;
  createdAt: string;
}

// Single source of truth for visitor-need vocabulary and chip display order.

export const NEED_KEYS = [
  "canned_food",
  "fresh_food",
  "bread",
  "baby_items",
  "diapers",
  "hygiene",
  "pet_food",
  "drinks",
  "warm_clothing",
] as const;
export type NeedKey = (typeof NEED_KEYS)[number];
export const NEED_KEY_SET: ReadonlySet<string> = new Set(NEED_KEYS);
export const MAX_NEEDS = NEED_KEYS.length;

/**
 * Validates and normalizes a client-submitted `needs` array: omits/undefined
 * → `[]`, rejects unknown keys or > MAX_NEEDS, dedupes, and sorts into
 * canonical `NEED_KEYS` order so identical picks serialize identically.
 */
export function parseNeedsField(raw: unknown): { ok: true; keys: NeedKey[] } | { ok: false } {
  if (raw === undefined) return { ok: true, keys: [] };
  if (!Array.isArray(raw) || raw.length > MAX_NEEDS) return { ok: false };
  const submitted = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string" || !NEED_KEY_SET.has(item)) return { ok: false };
    submitted.add(item);
  }
  return { ok: true, keys: NEED_KEYS.filter((k) => submitted.has(k)) };
}

export interface NeededFromVisitors {
  key: NeedKey;
  count: number;
}

export interface NeedCountRow {
  venue_id: string;
  key: string;
  n: number;
  last_at: string;
}

/** Display floor: a single visitor's pick should not headline a box's public card. */
export const NEEDED_FROM_VISITORS_MIN_COUNT = 2;

/**
 * Groups aggregated `(venue, key, count, last_at)` rows by venue, drops
 * unknown keys and counts below `NEEDED_FROM_VISITORS_MIN_COUNT`, and keeps
 * the top 3 ranked by count DESC then recency (`last_at` DESC).
 */
export function computeNeededFromVisitorsMap(rows: NeedCountRow[]): Map<string, NeededFromVisitors[]> {
  const byVenue = new Map<string, NeedCountRow[]>();
  for (const row of rows) {
    if (!NEED_KEY_SET.has(row.key)) continue;
    if (row.n < NEEDED_FROM_VISITORS_MIN_COUNT) continue;
    const existing = byVenue.get(row.venue_id);
    if (existing) existing.push(row);
    else byVenue.set(row.venue_id, [row]);
  }

  const result = new Map<string, NeededFromVisitors[]>();
  for (const [venueId, venueRows] of byVenue) {
    const ranked = venueRows
      .slice()
      .sort((a, b) => b.n - a.n || (a.last_at < b.last_at ? 1 : a.last_at > b.last_at ? -1 : 0))
      .slice(0, 3)
      .map((r) => ({ key: r.key as NeedKey, count: r.n }));
    result.set(venueId, ranked);
  }
  return result;
}

const STATUS_FADE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** Only these kinds set or renew status; 'took' and 'problem' do not. */
const STATUS_SETTING_KIND: Readonly<Record<string, BoxStatus>> = {
  filled: "stocked",
  low: "low",
  empty: "empty",
};

/**
 * Computes a box's public status from its check-ins:
 * 1. `outOfService` wins over any check-in.
 * 2. Latest visible status-setting check-in (`filled`/`low`/`empty`);
 *    `took` and `problem` never set status or renew the 7-day fade clock.
 * 3. Fades to `unknown` after 7 days (or when no status-setting check-in exists).
 */
export function computeBoxStatus(
  checkins: CheckinStatusInput[],
  now: Date,
  outOfService: boolean,
): BoxStatus {
  if (outOfService) return "out_of_service";

  let latest: CheckinStatusInput | null = null;
  for (const c of checkins) {
    if (c.visibility !== "visible") continue;
    if (!(c.kind in STATUS_SETTING_KIND)) continue;
    if (!latest || c.created_at > latest.created_at) latest = c;
  }
  if (!latest) return "unknown";

  const ageMs = now.getTime() - new Date(latest.created_at).getTime();
  if (ageMs > STATUS_FADE_WINDOW_MS) return "unknown";

  return STATUS_SETTING_KIND[latest.kind];
}

/** Most recent visible 'filled' timestamp with no 7-day cap (a stale box can still show "last filled 3 weeks ago"). */
export function computeLastFilledAt(checkins: CheckinStatusInput[]): string | null {
  let latest: string | null = null;
  for (const c of checkins) {
    if (c.visibility !== "visible" || c.kind !== "filled") continue;
    if (!latest || c.created_at > latest) latest = c.created_at;
  }
  return latest;
}

const RECENT_CHECKINS_LIMIT = 5;

function toPublicCheckinEvents(checkins: CheckinStatusInput[]): PublicCheckinEvent[] {
  return checkins
    .filter((c) => c.visibility === "visible" && c.kind !== "problem")
    .slice()
    .sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0))
    .slice(0, RECENT_CHECKINS_LIMIT)
    .map((c) => ({ kind: c.kind as PublicCheckinEvent["kind"], createdAt: c.created_at }));
}

export interface PublicBlessingBox extends Venue {
  category: "blessing_box";
  box: {
    hostName: string | null;
    hostNote: string | null;
    mostNeeded: string | null;
    installedOn: string | null;
    removedOn: string | null;
    status: BoxStatus;
    lastFilledAt: string | null;
    recentCheckins: PublicCheckinEvent[];
    latestPhoto: PublicBoxPhoto | null;
    /** Approved adopter display names oldest-first; never emails. */
    adopters: string[];
    /** Top-3 visitor-picked needs in the last 30 days. Callers decide precedence over admin `mostNeeded`. */
    neededFromVisitors?: NeededFromVisitors[];
  };
}

/** Live boxes ignore `venues.status` draft/published gating; only `archived` removes a box from the map. */
export const SELECT_LIVE_BOXES_SQL = `
  SELECT v.id, v.name, v.lat, v.lng, v.address, v.source, v.last_verified,
         b.host_name, b.host_note, b.most_needed, b.installed_on, b.removed_on
  FROM venues v
  JOIN blessing_boxes b ON b.venue_id = v.id
  WHERE v.category = 'blessing_box' AND v.status != 'archived'
  ORDER BY v.name COLLATE NOCASE ASC
`;

export const SELECT_LIVE_BOX_BY_ID_SQL = `
  SELECT v.id, v.name, v.lat, v.lng, v.address, v.source, v.last_verified,
         b.host_name, b.host_note, b.most_needed, b.installed_on, b.removed_on
  FROM venues v
  JOIN blessing_boxes b ON b.venue_id = v.id
  WHERE v.category = 'blessing_box' AND v.status != 'archived' AND v.id = ?
`;

/**
 * Maps a joined D1 row to the public box shape.
 *
 * `outOfService` comes only from `removed_on` (hand-edited on an unarchived
 * box); archiving sets `venues.status = 'archived'` and excludes the box
 * from `SELECT_LIVE_BOXES_SQL` altogether.
 */
export function mapRowToPublicBox(
  row: BoxJoinRow,
  checkins: CheckinStatusInput[] = [],
  now: Date = new Date(),
  latestPhoto: PublicBoxPhoto | null = null,
  adopters: string[] = [],
  neededFromVisitors: NeededFromVisitors[] = [],
): PublicBlessingBox {
  const outOfService = row.removed_on !== null && row.removed_on !== "";
  return {
    id: row.id,
    name: row.name,
    category: "blessing_box",
    lat: row.lat,
    lng: row.lng,
    address: row.address,
    source: row.source,
    last_verified: row.last_verified,
    box: {
      hostName: row.host_name,
      hostNote: row.host_note,
      mostNeeded: row.most_needed,
      installedOn: row.installed_on,
      removedOn: row.removed_on,
      status: computeBoxStatus(checkins, now, outOfService),
      lastFilledAt: computeLastFilledAt(checkins),
      recentCheckins: toPublicCheckinEvents(checkins),
      latestPhoto,
      adopters,
      neededFromVisitors,
    },
  };
}

export const STATUS_DOT_CLASS: Record<BoxStatus, string> = {
  stocked: "bg-[var(--color-success)]",
  low: "bg-[var(--color-warning)]",
  empty: "bg-[var(--color-danger)]",
  unknown: "bg-[var(--color-ink-400)]",
  out_of_service: "bg-[var(--color-ink-400)]",
};

/** Separate static map (rather than string-replacing STATUS_DOT_CLASS) so Tailwind scans every class. */
export const STATUS_TEXT_CLASS: Record<BoxStatus, string> = {
  stocked: "text-[var(--color-success)]",
  low: "text-[var(--color-warning)]",
  empty: "text-[var(--color-danger)]",
  unknown: "text-[var(--color-ink-400)]",
  out_of_service: "text-[var(--color-ink-400)]",
};

// Public check-in SQL excludes 'problem' at query time and breaks same-ms ties by id DESC.
const SELECT_VISIBLE_CHECKINS_SQL = `
  SELECT venue_id, kind, visibility, created_at
  FROM box_checkins
  WHERE venue_id = ? AND visibility = 'visible' AND kind != 'problem'
  ORDER BY created_at DESC, id DESC
`;

function selectVisibleCheckinsForVenuesSql(count: number): string {
  const placeholders = Array(count).fill("?").join(", ");
  return `
    SELECT venue_id, kind, visibility, created_at
    FROM box_checkins
    WHERE visibility = 'visible' AND kind != 'problem' AND venue_id IN (${placeholders})
    ORDER BY created_at DESC, id DESC
  `;
}

interface VisibleCheckinRow extends CheckinStatusInput {
  venue_id: string;
}

export async function loadVisibleCheckins(db: D1Database, venueId: string): Promise<CheckinStatusInput[]> {
  const result = await db.prepare(SELECT_VISIBLE_CHECKINS_SQL).bind(venueId).all<CheckinStatusInput>();
  return result.results ?? [];
}

/** Batched check-in read chunked at `D1_MAX_BOUND_PARAMS` so >100 live boxes never exceed D1's bind cap. */
export async function loadVisibleCheckinsForVenues(
  db: D1Database,
  venueIds: string[],
): Promise<Map<string, CheckinStatusInput[]>> {
  const byVenue = new Map<string, CheckinStatusInput[]>();
  if (venueIds.length === 0) return byVenue;

  for (const batch of chunkArray(venueIds, D1_MAX_BOUND_PARAMS)) {
    const result = await db
      .prepare(selectVisibleCheckinsForVenuesSql(batch.length))
      .bind(...batch)
      .all<VisibleCheckinRow>();

    for (const row of result.results ?? []) {
      const existing = byVenue.get(row.venue_id);
      const entry: CheckinStatusInput = { kind: row.kind, visibility: row.visibility, created_at: row.created_at };
      if (existing) existing.push(entry);
      else byVenue.set(row.venue_id, [entry]);
    }
  }
  return byVenue;
}

/** Separate from public check-in SQL so hidden rows and 'problem' reports stay strictly admin-only. */
export interface AdminCheckinRow {
  id: number;
  venue_id: string;
  kind: CheckinKind;
  note: string | null;
  visibility: "visible" | "hidden";
  hidden_by: string | null;
  hidden_at: string | null;
  created_at: string;
  needs?: string | null;
}

const SELECT_ALL_CHECKINS_FOR_VENUE_SQL = `
  SELECT id, venue_id, kind, note, visibility, hidden_by, hidden_at, created_at, needs
  FROM box_checkins
  WHERE venue_id = ?
  ORDER BY created_at DESC, id DESC
`;

export async function loadAllCheckinsForBox(db: D1Database, venueId: string): Promise<AdminCheckinRow[]> {
  const result = await db.prepare(SELECT_ALL_CHECKINS_FOR_VENUE_SQL).bind(venueId).all<AdminCheckinRow>();
  return result.results ?? [];
}

/** Defensive parser for `AdminCheckinRow.needs`: ignores malformed JSON and unknown keys. */
export function parseAdminNeeds(raw: string | null | undefined): NeedKey[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is NeedKey => typeof v === "string" && NEED_KEY_SET.has(v));
  } catch {
    return [];
  }
}

export const NEEDED_FROM_VISITORS_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Expands `needs` in SQLite via `json_each` (single bind param, no IN(...) cap).
 * `json_valid` guards against one malformed row failing the whole aggregation.
 */
export const SELECT_NEEDED_FROM_VISITORS_SQL = `
  SELECT c.venue_id AS venue_id, j.value AS key, COUNT(*) AS n, MAX(c.created_at) AS last_at
  FROM box_checkins c, json_each(CASE WHEN json_valid(c.needs) THEN c.needs ELSE '[]' END) j
  WHERE c.kind = 'took' AND c.visibility = 'visible' AND c.needs IS NOT NULL
    AND c.created_at >= ?
  GROUP BY c.venue_id, j.value
`;

export const SELECT_NEEDED_FROM_VISITORS_FOR_VENUE_SQL = `
  SELECT c.venue_id AS venue_id, j.value AS key, COUNT(*) AS n, MAX(c.created_at) AS last_at
  FROM box_checkins c, json_each(CASE WHEN json_valid(c.needs) THEN c.needs ELSE '[]' END) j
  WHERE c.kind = 'took' AND c.visibility = 'visible' AND c.needs IS NOT NULL
    AND c.created_at >= ? AND c.venue_id = ?
  GROUP BY c.venue_id, j.value
`;

async function loadNeededFromVisitorsBestEffort(
  db: D1Database,
  now: Date,
): Promise<Map<string, NeededFromVisitors[]>> {
  try {
    const cutoff = new Date(now.getTime() - NEEDED_FROM_VISITORS_WINDOW_MS).toISOString();
    const result = await db.prepare(SELECT_NEEDED_FROM_VISITORS_SQL).bind(cutoff).all<NeedCountRow>();
    return computeNeededFromVisitorsMap(result.results ?? []);
  } catch (err) {
    logBlessingBoxesReadFailure(err instanceof Error ? err.message : "unknown error (needs aggregation read)");
    return new Map();
  }
}

async function loadNeededFromVisitorsForVenueBestEffort(
  db: D1Database,
  venueId: string,
  now: Date,
): Promise<NeededFromVisitors[]> {
  try {
    const cutoff = new Date(now.getTime() - NEEDED_FROM_VISITORS_WINDOW_MS).toISOString();
    const result = await db
      .prepare(SELECT_NEEDED_FROM_VISITORS_FOR_VENUE_SQL)
      .bind(cutoff, venueId)
      .all<NeedCountRow>();
    return computeNeededFromVisitorsMap(result.results ?? []).get(venueId) ?? [];
  } catch (err) {
    logBlessingBoxesReadFailure(err instanceof Error ? err.message : "unknown error (needs aggregation read)");
    return [];
  }
}

// Photos, adopters, and visitor needs are additive display data, so their reads
// degrade to empty on D1 errors instead of taking down the whole box list.
async function loadLatestPhotosBestEffort(db: D1Database, venueIds: string[]): Promise<Map<string, PublicBoxPhoto>> {
  try {
    return await loadLatestApprovedPhotosForVenues(db, venueIds);
  } catch (err) {
    logBlessingBoxesReadFailure(err instanceof Error ? err.message : "unknown error (box_photos read)");
    return new Map();
  }
}

async function loadAdoptersBestEffort(db: D1Database, venueIds: string[]): Promise<Map<string, string[]>> {
  try {
    return await loadApprovedAdopterNamesForVenues(db, venueIds);
  } catch (err) {
    logBlessingBoxesReadFailure(err instanceof Error ? err.message : "unknown error (box_adopters read)");
    return new Map();
  }
}

export async function loadLiveBoxes(db: D1Database, now: Date = new Date()): Promise<PublicBlessingBox[]> {
  const result = await db.prepare(SELECT_LIVE_BOXES_SQL).all<BoxJoinRow>();
  const rows = result.results ?? [];
  const venueIds = rows.map((r) => r.id);
  // Independent reads, run together; the best-effort three catch their own errors.
  const [checkinsByVenue, photosByVenue, adoptersByVenue, neededByVenue] = await Promise.all([
    loadVisibleCheckinsForVenues(db, venueIds),
    loadLatestPhotosBestEffort(db, venueIds),
    loadAdoptersBestEffort(db, venueIds),
    loadNeededFromVisitorsBestEffort(db, now),
  ]);
  return rows.map((row) =>
    mapRowToPublicBox(
      row,
      checkinsByVenue.get(row.id) ?? [],
      now,
      photosByVenue.get(row.id) ?? null,
      adoptersByVenue.get(row.id) ?? [],
      neededByVenue.get(row.id) ?? [],
    ),
  );
}

/** Slim variant of loadLiveBoxes for /blessing-boxes: skips photos, adopters, and needs. */
export async function loadLiveBoxesForHub(db: D1Database, now: Date = new Date()): Promise<PublicBlessingBox[]> {
  const result = await db.prepare(SELECT_LIVE_BOXES_SQL).all<BoxJoinRow>();
  const rows = result.results ?? [];
  const checkinsByVenue = await loadVisibleCheckinsForVenues(
    db,
    rows.map((r) => r.id),
  );
  return rows.map((row) => mapRowToPublicBox(row, checkinsByVenue.get(row.id) ?? [], now));
}

// Admin health queries include 'problem' check-ins and join venues directly (no IN(...) bind cap).
export interface AdminLatestCheckinRow {
  venue_id: string;
  kind: CheckinKind;
  note: string | null;
  created_at: string;
}

export const SELECT_LATEST_CHECKIN_PER_BOX_SQL = `
  SELECT venue_id, kind, note, created_at FROM (
    SELECT c.venue_id AS venue_id, c.kind AS kind, c.note AS note, c.created_at AS created_at,
           ROW_NUMBER() OVER (PARTITION BY c.venue_id ORDER BY c.created_at DESC, c.id DESC) AS rn
    FROM box_checkins c
    JOIN venues v ON v.id = c.venue_id
    WHERE v.category = 'blessing_box' AND v.status != 'archived' AND c.visibility = 'visible'
  )
  WHERE rn = 1
`;

export async function loadLatestCheckinPerBox(db: D1Database): Promise<Map<string, AdminLatestCheckinRow>> {
  try {
    const result = await db.prepare(SELECT_LATEST_CHECKIN_PER_BOX_SQL).all<AdminLatestCheckinRow>();
    const map = new Map<string, AdminLatestCheckinRow>();
    for (const row of result.results ?? []) map.set(row.venue_id, row);
    return map;
  } catch (err) {
    logBlessingBoxesReadFailure(err instanceof Error ? err.message : "unknown error (admin latest-checkin read)");
    return new Map();
  }
}

export interface AdminRecentCheckinRow {
  venue_id: string;
  kind: CheckinKind;
  created_at: string;
}

export const SELECT_RECENT_CHECKINS_ALL_BOXES_SQL = `
  SELECT c.venue_id AS venue_id, c.kind AS kind, c.created_at AS created_at
  FROM box_checkins c
  JOIN venues v ON v.id = c.venue_id
  WHERE v.category = 'blessing_box' AND v.status != 'archived' AND c.visibility = 'visible' AND c.created_at >= ?
`;

export async function loadRecentCheckinsAllBoxes(db: D1Database, sinceIso: string): Promise<AdminRecentCheckinRow[]> {
  try {
    const result = await db.prepare(SELECT_RECENT_CHECKINS_ALL_BOXES_SQL).bind(sinceIso).all<AdminRecentCheckinRow>();
    return result.results ?? [];
  } catch (err) {
    logBlessingBoxesReadFailure(err instanceof Error ? err.message : "unknown error (admin recent-checkins read)");
    return [];
  }
}

export async function loadLiveBoxName(db: D1Database, id: string): Promise<string | null> {
  const row = await db
    .prepare("SELECT name FROM venues WHERE id = ? AND category = 'blessing_box' AND status != 'archived'")
    .bind(id)
    .first<{ name: string }>();
  return row ? row.name : null;
}

export async function loadLiveBoxById(
  db: D1Database,
  id: string,
  now: Date = new Date(),
): Promise<PublicBlessingBox | null> {
  const row = await db.prepare(SELECT_LIVE_BOX_BY_ID_SQL).bind(id).first<BoxJoinRow>();
  if (!row) return null;
  const [checkins, photosByVenue, adoptersByVenue, neededFromVisitors] = await Promise.all([
    loadVisibleCheckins(db, id),
    loadLatestPhotosBestEffort(db, [id]),
    loadAdoptersBestEffort(db, [id]),
    loadNeededFromVisitorsForVenueBestEffort(db, id, now),
  ]);
  return mapRowToPublicBox(
    row,
    checkins,
    now,
    photosByVenue.get(id) ?? null,
    adoptersByVenue.get(id) ?? [],
    neededFromVisitors,
  );
}
