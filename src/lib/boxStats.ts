/**
 * Blessing Boxes stats aggregations and network-wide D1 reads.
 *
 * Archived boxes, hidden check-ins, and admin-only 'problem' rows are excluded
 * from all public numbers. Pair averages and need-love rankings always run over
 * all-time check-ins because short period windows rarely contain complete pairs.
 */

import {
  NEED_KEY_SET,
  SELECT_NEEDED_FROM_VISITORS_SQL,
  type CheckinKind,
  type CheckinStatusInput,
  type NeedCountRow,
  type NeedKey,
} from "@/lib/blessingBoxes";

export type PeriodKey = "7d" | "30d" | "90d" | "all";
export const PERIOD_KEYS: readonly PeriodKey[] = ["7d", "30d", "90d", "all"];
const PERIOD_DAYS: Record<Exclude<PeriodKey, "all">, number> = { "7d": 7, "30d": 30, "90d": 90 };

export function periodStartMs(period: PeriodKey, now: Date): number | null {
  if (period === "all") return null;
  return now.getTime() - PERIOD_DAYS[period] * 24 * 60 * 60 * 1000;
}

export function filterByPeriod<T extends { created_at: string }>(items: readonly T[], period: PeriodKey, now: Date): T[] {
  const start = periodStartMs(period, now);
  if (start === null) return [...items];
  return items.filter((i) => new Date(i.created_at).getTime() >= start);
}

/** Half-open `[now - 2N, now - N)` window so an item on the current period's start boundary is never double-counted. */
export function filterByPreviousPeriod<T extends { created_at: string }>(
  items: readonly T[],
  period: Exclude<PeriodKey, "all">,
  now: Date,
): T[] {
  const days = PERIOD_DAYS[period];
  const currentStart = now.getTime() - days * MS_PER_DAY;
  const previousStart = currentStart - days * MS_PER_DAY;
  return items.filter((i) => {
    const t = new Date(i.created_at).getTime();
    return t >= previousStart && t < currentStart;
  });
}

const COUNTED_KINDS: readonly Exclude<CheckinKind, "problem">[] = ["filled", "took", "low", "empty"];
const COUNTED_KIND_SET: ReadonlySet<string> = new Set(COUNTED_KINDS);

function publicCheckins(checkins: readonly CheckinStatusInput[]): CheckinStatusInput[] {
  return checkins.filter((c) => c.visibility === "visible" && COUNTED_KIND_SET.has(c.kind));
}

export interface CheckinCounts {
  fills: number;
  uses: number;
  emptyReports: number;
  lowReports: number;
  totalCheckins: number;
}

export function computeCheckinCounts(checkins: readonly CheckinStatusInput[]): CheckinCounts {
  let fills = 0;
  let uses = 0;
  let emptyReports = 0;
  let lowReports = 0;
  for (const c of publicCheckins(checkins)) {
    if (c.kind === "filled") fills++;
    else if (c.kind === "took") uses++;
    else if (c.kind === "empty") emptyReports++;
    else if (c.kind === "low") lowReports++;
  }
  return { fills, uses, emptyReports, lowReports, totalCheckins: fills + uses + emptyReports + lowReports };
}

export interface PairAverages {
  emptyToFillMs: number | null;
  fillToFillMs: number | null;
  fillToEmptyMs: number | null;
}

function averageOf(deltasMs: readonly number[]): number | null {
  if (deltasMs.length === 0) return null;
  return deltasMs.reduce((sum, d) => sum + d, 0) / deltasMs.length;
}

function sortByCreatedAt(checkins: readonly CheckinStatusInput[]): CheckinStatusInput[] {
  return [...checkins].sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0));
}

/**
 * Single forward pass over one box's sorted public check-ins:
 * - `emptyToFillMs`: first 'empty' of a spell → next 'filled' (repeat 'empty's ignored).
 * - `fillToEmptyMs`: most recent 'filled' → first subsequent 'empty'.
 * - `fillToFillMs`: consecutive 'filled' intervals.
 * Unclosed events produce no delta.
 */
function collectCheckinPairDeltas(sorted: readonly CheckinStatusInput[]): {
  emptyToFillMs: number[];
  fillToFillMs: number[];
  fillToEmptyMs: number[];
} {
  const emptyToFillMs: number[] = [];
  const fillToFillMs: number[] = [];
  const fillToEmptyMs: number[] = [];

  let lastFillMs: number | null = null;
  let fillToEmptyOpen = false;
  let emptySpellStartMs: number | null = null;

  for (const c of sorted) {
    const ts = new Date(c.created_at).getTime();
    if (c.kind === "filled") {
      if (lastFillMs !== null) fillToFillMs.push(ts - lastFillMs);
      if (emptySpellStartMs !== null) {
        emptyToFillMs.push(ts - emptySpellStartMs);
        emptySpellStartMs = null;
      }
      lastFillMs = ts;
      fillToEmptyOpen = true;
    } else if (c.kind === "empty") {
      if (emptySpellStartMs === null) emptySpellStartMs = ts;
      if (fillToEmptyOpen && lastFillMs !== null) {
        fillToEmptyMs.push(ts - lastFillMs);
        fillToEmptyOpen = false;
      }
    }
  }

  return { emptyToFillMs, fillToFillMs, fillToEmptyMs };
}

export function computePairAverages(checkins: readonly CheckinStatusInput[]): PairAverages {
  const sorted = sortByCreatedAt(publicCheckins(checkins));
  const deltas = collectCheckinPairDeltas(sorted);
  return {
    emptyToFillMs: averageOf(deltas.emptyToFillMs),
    fillToFillMs: averageOf(deltas.fillToFillMs),
    fillToEmptyMs: averageOf(deltas.fillToEmptyMs),
  };
}

/** Pools individual pair deltas across boxes (never pairing across boxes) rather than averaging per-box averages. */
export function computeNetworkPairAverages(checkinsByBox: ReadonlyMap<string, readonly CheckinStatusInput[]>): PairAverages {
  const emptyToFill: number[] = [];
  const fillToFill: number[] = [];
  const fillToEmpty: number[] = [];
  for (const checkins of checkinsByBox.values()) {
    const sorted = sortByCreatedAt(publicCheckins(checkins));
    const deltas = collectCheckinPairDeltas(sorted);
    emptyToFill.push(...deltas.emptyToFillMs);
    fillToFill.push(...deltas.fillToFillMs);
    fillToEmpty.push(...deltas.fillToEmptyMs);
  }
  return {
    emptyToFillMs: averageOf(emptyToFill),
    fillToFillMs: averageOf(fillToFill),
    fillToEmptyMs: averageOf(fillToEmpty),
  };
}

export interface NetworkStatsCheckin extends CheckinStatusInput {
  venue_id: string;
}

export function groupCheckinsByVenue(checkins: readonly NetworkStatsCheckin[]): Map<string, CheckinStatusInput[]> {
  const byVenue = new Map<string, CheckinStatusInput[]>();
  for (const { venue_id, ...rest } of checkins) {
    const existing = byVenue.get(venue_id);
    if (existing) existing.push(rest);
    else byVenue.set(venue_id, [rest]);
  }
  return byVenue;
}

const MS_PER_HOUR = 60 * 60 * 1000;
const MS_PER_DAY = 24 * MS_PER_HOUR;

export type DurationUnit = "hours" | "days";
export interface FormattedDuration {
  value: number;
  unit: DurationUnit;
}

/** Under 24h → whole hours; 24h+ → days to one decimal. Callers supply localized unit labels. */
export function formatDurationMs(ms: number): FormattedDuration {
  if (ms < MS_PER_DAY) return { value: Math.round(ms / MS_PER_HOUR), unit: "hours" };
  return { value: Math.round((ms / MS_PER_DAY) * 10) / 10, unit: "days" };
}

export interface NeedLoveBox {
  id: string;
  name: string;
  archived: boolean;
  checkins: readonly CheckinStatusInput[];
}

const NEED_LOVE_LIST_SIZE = 5;

/** High ceiling passed to `loadApprovedPhotosForVenue` so stats count all photos instead of gallery cap (24). */
export const ALL_TIME_PHOTO_LIMIT = 100_000;

function lastFilledAtFor(checkins: readonly CheckinStatusInput[]): string | null {
  let latest: string | null = null;
  for (const c of publicCheckins(checkins)) {
    if (c.kind !== "filled") continue;
    if (!latest || c.created_at > latest) latest = c.created_at;
  }
  return latest;
}

export interface LastFillEntry {
  id: string;
  name: string;
  /** `null` (never filled) sorts first. */
  lastFilledAt: string | null;
}

export function rankLongestSinceLastFill(boxes: readonly NeedLoveBox[], limit: number = NEED_LOVE_LIST_SIZE): LastFillEntry[] {
  return boxes
    .filter((b) => !b.archived)
    .map((b) => ({ id: b.id, name: b.name, lastFilledAt: lastFilledAtFor(b.checkins) }))
    .sort((a, b) => {
      if (a.lastFilledAt === null && b.lastFilledAt === null) return a.name.localeCompare(b.name);
      if (a.lastFilledAt === null) return -1;
      if (b.lastFilledAt === null) return 1;
      if (a.lastFilledAt !== b.lastFilledAt) return a.lastFilledAt < b.lastFilledAt ? -1 : 1;
      return a.name.localeCompare(b.name);
    })
    .slice(0, limit);
}

export interface EmptyReportEntry {
  id: string;
  name: string;
  emptyReportCount: number;
}

export function rankMostEmptyReports(boxes: readonly NeedLoveBox[], limit: number = NEED_LOVE_LIST_SIZE): EmptyReportEntry[] {
  return boxes
    .filter((b) => !b.archived)
    .map((b) => ({
      id: b.id,
      name: b.name,
      emptyReportCount: publicCheckins(b.checkins).filter((c) => c.kind === "empty").length,
    }))
    .filter((b) => b.emptyReportCount > 0)
    .sort((a, b) => b.emptyReportCount - a.emptyReportCount || a.name.localeCompare(b.name))
    .slice(0, limit);
}

export interface SlowRefillEntry {
  id: string;
  name: string;
  avgRefillMs: number;
}

export function rankSlowestRefill(boxes: readonly NeedLoveBox[], limit: number = NEED_LOVE_LIST_SIZE): SlowRefillEntry[] {
  return boxes
    .filter((b) => !b.archived)
    .map((b) => ({ id: b.id, name: b.name, avgRefillMs: computePairAverages(b.checkins).emptyToFillMs }))
    .filter((b): b is SlowRefillEntry => b.avgRefillMs !== null)
    .sort((a, b) => b.avgRefillMs - a.avgRefillMs || a.name.localeCompare(b.name))
    .slice(0, limit);
}

export type MilestoneMetric = "fills" | "uses";
const MILESTONE_METRICS: readonly MilestoneMetric[] = ["fills", "uses"];
const MILESTONE_THRESHOLDS: readonly number[] = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000];

export interface Milestone {
  metric: MilestoneMetric;
  threshold: number;
}

/** Returns only the single highest threshold crossed per metric (omitted if below 10). */
export function computeMilestones(totals: { fills: number; uses: number }): Milestone[] {
  const out: Milestone[] = [];
  for (const metric of MILESTONE_METRICS) {
    const value = totals[metric];
    let reached: number | null = null;
    for (const threshold of MILESTONE_THRESHOLDS) {
      if (value >= threshold) reached = threshold;
      else break;
    }
    if (reached !== null) out.push({ metric, threshold: reached });
  }
  return out;
}

export interface StatsBoxMeta {
  id: string;
  name: string;
  archived: boolean;
}

export interface NetworkStatsPhoto {
  venue_id: string;
  created_at: string;
}

export interface NetworkStatsData {
  boxes: StatsBoxMeta[];
  checkins: NetworkStatsCheckin[];
  photos: NetworkStatsPhoto[];
  /**
   * Point-in-time count of approved sponsors across live boxes (period-independent).
   * Optional so degraded/error fallbacks don't need to synthesize it (`useBoxNetworkStats` normalizes missing → 0).
   */
  approvedSponsorCount?: number;
}

const SELECT_ALL_BOX_VENUES_SQL = `
  SELECT v.id, v.name, v.status
  FROM venues v
  JOIN blessing_boxes b ON b.venue_id = v.id
  WHERE v.category = 'blessing_box' AND v.status != 'archived'
  ORDER BY v.name COLLATE NOCASE ASC
`;

const SELECT_ALL_BOX_CHECKINS_SQL = `
  SELECT c.venue_id, c.kind, c.visibility, c.created_at
  FROM box_checkins c
  JOIN venues v ON v.id = c.venue_id AND v.category = 'blessing_box' AND v.status != 'archived'
  WHERE c.visibility = 'visible' AND c.kind != 'problem'
  ORDER BY c.created_at ASC
`;

const SELECT_ALL_BOX_PHOTOS_SQL = `
  SELECT p.venue_id, p.created_at
  FROM box_photos p
  JOIN venues v ON v.id = p.venue_id AND v.category = 'blessing_box' AND v.status != 'archived'
  WHERE p.status = 'approved'
  ORDER BY p.created_at ASC
`;

/** Counts rows rather than distinct emails: adopting two boxes counts once per box. */
const SELECT_APPROVED_SPONSOR_COUNT_SQL = `
  SELECT COUNT(*) as count
  FROM box_adopters a
  JOIN venues v ON v.id = a.venue_id AND v.category = 'blessing_box' AND v.status != 'archived'
  WHERE a.status = 'approved'
`;

interface VenueMetaRow {
  id: string;
  name: string;
  status: string;
}

/**
 * Loads raw network stats data. Boxes/checkins propagate errors; photos and
 * sponsor counts degrade to empty/0 so additive tables cannot break stats.
 * ponytail: unpaginated at Pueblo scale; move aggregation to SQL if volume grows.
 */
export async function loadNetworkStatsData(db: D1Database): Promise<NetworkStatsData> {
  const venuesResult = await db.prepare(SELECT_ALL_BOX_VENUES_SQL).all<VenueMetaRow>();
  const boxes: StatsBoxMeta[] = (venuesResult.results ?? []).map((r) => ({
    id: r.id,
    name: r.name,
    archived: r.status === "archived",
  }));

  const checkinsResult = await db.prepare(SELECT_ALL_BOX_CHECKINS_SQL).all<NetworkStatsCheckin>();
  const checkins = checkinsResult.results ?? [];

  let photos: NetworkStatsPhoto[] = [];
  try {
    const photosResult = await db.prepare(SELECT_ALL_BOX_PHOTOS_SQL).all<NetworkStatsPhoto>();
    photos = photosResult.results ?? [];
  } catch {
    photos = [];
  }

  let approvedSponsorCount = 0;
  try {
    const sponsorResult = await db.prepare(SELECT_APPROVED_SPONSOR_COUNT_SQL).all<{ count: number }>();
    approvedSponsorCount = sponsorResult.results?.[0]?.count ?? 0;
  } catch {
    approvedSponsorCount = 0;
  }

  return { boxes, checkins, photos, approvedSponsorCount };
}

export interface NetworkOverview {
  boxCount: number;
  sponsorCount: number;
  /** `"0"` when `boxCount === 0`, otherwise one decimal (e.g. `"0.4"`). */
  avgSponsorsPerBox: string;
}

export function computeNetworkOverview(boxCount: number, sponsorCount: number): NetworkOverview {
  const avgSponsorsPerBox = boxCount === 0 ? "0" : (sponsorCount / boxCount).toFixed(1);
  return { boxCount, sponsorCount, avgSponsorsPerBox };
}

export interface NetworkNeedTotal {
  key: NeedKey;
  count: number;
}

/** Sums visitor picks network-wide with no min-count floor (1 pick is still signal at dashboard scale). */
export function rankNetworkMostNeeded(rows: readonly NeedCountRow[], limit = 4): NetworkNeedTotal[] {
  const totals = new Map<NeedKey, number>();
  for (const row of rows) {
    if (!NEED_KEY_SET.has(row.key)) continue;
    const key = row.key as NeedKey;
    totals.set(key, (totals.get(key) ?? 0) + row.n);
  }
  return [...totals.entries()]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
    .slice(0, limit);
}

export async function loadNetworkNeedRows(db: D1Database, cutoffIso: string): Promise<NeedCountRow[]> {
  try {
    const result = await db.prepare(SELECT_NEEDED_FROM_VISITORS_SQL).bind(cutoffIso).all<NeedCountRow>();
    return result.results ?? [];
  } catch {
    return [];
  }
}

/** Admin-only problem reports: `visibility = 'hidden'` represents fixed, `'visible'` is open. */
export interface ProblemReportRow {
  visibility: "visible" | "hidden";
  created_at: string;
}

const SELECT_PROBLEM_REPORTS_SQL = `
  SELECT c.visibility, c.created_at
  FROM box_checkins c
  JOIN venues v ON v.id = c.venue_id AND v.category = 'blessing_box' AND v.status != 'archived'
  WHERE c.kind = 'problem'
`;

export async function loadProblemReports(db: D1Database): Promise<ProblemReportRow[]> {
  try {
    const result = await db.prepare(SELECT_PROBLEM_REPORTS_SQL).all<ProblemReportRow>();
    return result.results ?? [];
  } catch {
    return [];
  }
}

export interface ProblemReportCounts {
  open: number;
  fixed: number;
}

export function computeProblemReportCounts(rows: readonly ProblemReportRow[], period: PeriodKey, now: Date): ProblemReportCounts {
  let open = 0;
  let fixed = 0;
  for (const r of filterByPeriod(rows, period, now)) {
    if (r.visibility === "hidden") fixed++;
    else open++;
  }
  return { open, fixed };
}
