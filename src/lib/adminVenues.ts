/** Pure status, publish-diff, and attribution helpers for the admin Places view. */

import type { AdminVenueRow } from "@/types/venue";
import type { Venue } from "@/types/venue";
import { validateAndMapRow, type VenueRow } from "@/lib/publishVenues";
import { publishedVenues } from "@/data/published-venues";
import { fieldLabel } from "@/lib/fieldLabels";

export type AdminDisplayStatus = "draft" | "live" | "live_edits_waiting" | "removed";

export const DISPLAY_STATUS_LABELS: Record<AdminDisplayStatus, string> = {
  draft: "Draft",
  live: "Live",
  live_edits_waiting: "Live · edits waiting",
  removed: "Removed",
};

export type StatusColumnTag = AdminDisplayStatus | "suggested";

/** Order matches the Places status filter chips. */
export const DISPLAY_STATUS_KEY: ReadonlyArray<{ status: StatusColumnTag; description: string }> = [
  { status: "suggested", description: "Someone suggested this place. It is not on the map until you add it." },
  { status: "live_edits_waiting", description: "Approved or saved changes the map doesn’t show until Publish." },
  { status: "draft", description: "New, not on the public map yet." },
  { status: "live", description: "On the public map, exactly as shown." },
  { status: "removed", description: "Taken off the map, kept for the record." },
];

/**
 * Public Venue fields diffed against the published snapshot.
 * Deliberately excludes `last_verified` (re-verifying alone must not flag
 * "edits waiting") and admin-only D1 columns.
 */
const COMPARED_VENUE_FIELDS = [
  "name",
  "category",
  "lat",
  "lng",
  "address",
  "hours_weekly",
  "hours_irregular",
  "accepts_snap",
  "accepts_wic",
  "phone",
  "email",
  "url",
  "notes",
  "operator",
  "source",
] as const;

function hasNonTrivialDiff(row: AdminVenueRow, publishedVenue: Venue | undefined): boolean {
  // Missing snapshot entry or invalid row (diffs as `{}`) flags as needing publish.
  return !publishedVenue || diffPublishedFields(row, publishedVenue).length > 0;
}

export interface DisplayStatusOptions {
  /** Staging cannot publish, so suppress "edits waiting" false alarms. */
  isStaging?: boolean;
}

/**
 * Single status for Places and edit views. Blessing boxes come first because
 * they are read live from D1 regardless of their `status` column.
 */
export function displayStatusOf(
  row: AdminVenueRow,
  publishedVenue: Venue | undefined,
  options: DisplayStatusOptions = {},
): AdminDisplayStatus {
  if (row.category === "blessing_box") return "live";
  if (row.status === "archived") return "removed";
  if (row.status === "draft") return "draft";
  if (options.isStaging) return "live";
  return hasNonTrivialDiff(row, publishedVenue) ? "live_edits_waiting" : "live";
}

export function buildPublishedVenueById(): Map<string, Venue> {
  return new Map(publishedVenues.map((v) => [v.id, v]));
}

export interface PublishChangeSummary {
  newDrafts: number;
  editedSincePublish: number;
  archived: number;
}

/**
 * Counts what the next Publish will change, matching `displayStatusOf()` for
 * edits waiting. `archived` counts only previously-published rows archived
 * after their last publish (`promotePublishedDrafts` re-stamps `published_at`
 * on publish so removed rows stop counting once published).
 */
export function summarizePublishChanges(rows: AdminVenueRow[]): PublishChangeSummary {
  let newDrafts = 0;
  let editedSincePublish = 0;
  let archived = 0;
  const publishedById = buildPublishedVenueById();

  for (const row of rows) {
    // Boxes are live (never published) even though created with status='draft'.
    if (row.category === "blessing_box") continue;
    switch (row.status) {
      case "draft":
        newDrafts += 1;
        break;
      case "published":
        if (displayStatusOf(row, publishedById.get(row.id)) === "live_edits_waiting") editedSincePublish += 1;
        break;
      case "archived":
        if (row.published_at !== null && row.updated_at > row.published_at) archived += 1;
        break;
    }
  }

  return { newDrafts, editedSincePublish, archived };
}

function formatFieldValue(field: string, value: unknown): string {
  // Published Venue omits `accepts_snap`/`accepts_wic` when false, so undefined means "No".
  if (field === "accepts_snap" || field === "accepts_wic") return value ? "Yes" : "No";
  if (value === undefined || value === null || value === "") return "(not set)";
  if (field === "hours_weekly" || field === "hours_irregular") return JSON.stringify(value);
  return String(value);
}

export interface FieldDiff {
  field: (typeof COMPARED_VENUE_FIELDS)[number];
  label: string;
  onMapNow: string;
  afterPublish: string;
}

/** Normalizes `row` via `validateAndMapRow` before diffing so it matches `publishedVenue`'s serialization. */
export function diffPublishedFields(row: AdminVenueRow, publishedVenue: Venue | undefined): FieldDiff[] {
  const mapped = validateAndMapRow(row as VenueRow);
  const current = (mapped.ok ? mapped.venue : {}) as Record<string, unknown>;
  const before = (publishedVenue ?? {}) as Record<string, unknown>;
  const diffs: FieldDiff[] = [];
  for (const field of COMPARED_VENUE_FIELDS) {
    if (JSON.stringify(before[field]) === JSON.stringify(current[field])) continue;
    diffs.push({
      field,
      label: fieldLabel(field),
      onMapNow: formatFieldValue(field, before[field]),
      afterPublish: formatFieldValue(field, current[field]),
    });
  }
  return diffs;
}

export interface VenueAuditEntry {
  actor_email: string;
  before_json: string | null;
  after_json: string;
  timestamp: string;
}

export interface ApprovedProposalMark {
  actor_email: string;
  applied_at: string;
}

// Mirrors `AUTO_APPLY_ACTOR` / `AI_AUTO_APPLY_ACTOR` in scripts/refresh/proposalSql.ts (Node-only).
const AUTO_REFRESH_ACTORS = new Set(["refresh-pipeline", "refresh-pipeline-ai"]);

/**
 * Attributes a field diff from newest-first `auditEntries`, matching
 * `(actor_email, timestamp)` against `approvedProposalMarks` to distinguish
 * proposal approvals from manual edits. Falls back to `fallbackActorEmail`.
 */
export function attributeFieldChange(
  field: string,
  auditEntries: VenueAuditEntry[],
  approvedProposalMarks: ApprovedProposalMark[],
  viewerEmail: string,
  fallbackActorEmail: string,
): string {
  const changingEntry = auditEntries.find((entry) => {
    if (!entry.before_json) return false;
    try {
      const before = JSON.parse(entry.before_json) as Record<string, unknown>;
      const after = JSON.parse(entry.after_json) as Record<string, unknown>;
      return JSON.stringify(before[field]) !== JSON.stringify(after[field]);
    } catch {
      return false;
    }
  });

  const actorEmail = changingEntry?.actor_email ?? fallbackActorEmail;
  if (AUTO_REFRESH_ACTORS.has(actorEmail)) return "Automatic data refresh";
  if (
    changingEntry &&
    approvedProposalMarks.some((mark) => mark.actor_email === actorEmail && mark.applied_at === changingEntry.timestamp)
  ) {
    return `Approved from Data refresh by ${actorEmail}`;
  }
  if (actorEmail.toLowerCase() === viewerEmail.toLowerCase()) return "You";
  return actorEmail;
}

/** Pinned to UTC so date-only `YYYY-MM-DD` strings don't roll back a day in negative-offset timezones. */
export function formatLastVerified(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}

export type VenueListRow = Pick<
  AdminVenueRow,
  "id" | "name" | "category" | "address" | "status" | "accepts_snap" | "accepts_wic" | "last_verified"
>;

/** Slims list rows to 8 columns except for places with pending review items, whose preview needs the full row. */
export function toVenueListRows(
  venues: AdminVenueRow[],
  itemsByVenueId: Record<string, readonly unknown[]>,
): (VenueListRow | AdminVenueRow)[] {
  return venues.map((v) =>
    itemsByVenueId[v.id]?.length
      ? v
      : {
          id: v.id,
          name: v.name,
          category: v.category,
          address: v.address,
          status: v.status,
          accepts_snap: v.accepts_snap,
          accepts_wic: v.accepts_wic,
          last_verified: v.last_verified,
        },
  );
}
