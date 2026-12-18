"use client";

/**
 * VenueListView — the admin's searchable/filterable venue table (read-only
 * list #253; per-row Edit link added #255, moved onto the name itself and
 * the separate Actions column removed #672; single Status column + key
 * added, replacing the old status + "Unpublished changes" pair, #673).
 *
 * #674 ("fold the Data refresh tab into Places"): this file now also owns
 * everything the retired /admin/flags queue used to — a "To review" column
 * per row, quick-filter chips (All / To review / Waiting to publish / Draft
 * / Live / Removed), and the source/AI-lane filters moved over from that
 * queue. Two NEW kinds of row appear alongside plain venue rows:
 *   - an existing venue with pending review items shows them in its own "To
 *     review" cell (one short line + badge per item) — this covers RESTORES
 *     too (an `add` proposal targeting an already-archived venue attaches
 *     to that venue's own row, never a synthetic one).
 *   - a genuinely-new suggestion (no existing venue row to attach to)
 *     renders as its own synthetic "Suggested new place" row — see the Row
 *     union type below.
 * `itemsByVenueId`/`addItems` are grouped server-side
 * (src/app/(site)/admin/places/page.tsx) — this component only renders and
 * filters what it's handed, same "no data fetching here" boundary this
 * file's own header already established for statusByVenueId.
 *
 * #675 ("fold the Review queue into Places"): a pending `public_submissions`
 * row (a public closure/problem report, or a "new_venue" suggestion) is now
 * one more `ReviewItem` (src/lib/publicSubmissions.ts) alongside a
 * `change_proposals` one — everywhere this file used to say "proposal," it
 * now says "item" and branches on `item.kind` only where the two truly
 * differ:
 *   - the source filter gains "The public" ("public"), matching every
 *     submission item regardless of its own `kind` (closure vs new_venue);
 *   - the "To review" cell tags a submission item "Public" instead of a
 *     lane badge — ReviewLane is a change-proposal-only concept (Jev triage
 *     never runs on a public report), so a submission item has no lane to
 *     show;
 *   - a "new_venue" submission becomes its own "Suggested new place" row,
 *     the SAME row shape a genuinely-new `add` proposal already got —
 *     tagged "Public" there too.
 * A closure report against an ARCHIVED venue attaches to that venue's own
 * "Removed" row exactly like a restore proposal does — no separate case
 * needed here, since groupItemsByTarget() (the page) already resolves
 * against a venue of ANY status.
 *
 * Presentational + interactive only: no data fetching (that's the Server
 * Component page, src/app/(site)/admin/places/page.tsx) and no mutation of its
 * own beyond what ProposalCard/SubmissionCard (rendered nowhere in this
 * file directly, but SOURCE_BADGE/LANE_BADGE and
 * summarizeSubmissionForRow are reused from them) already own.
 * `statusByVenueId` is computed there rather than here because it
 * needs src/data/published-venues.ts (the ~2000-entry public-map snapshot)
 * to diff against — importing that file into THIS "use client" component
 * would ship its entire contents to the browser for no reason; the page
 * only ever hands this component the small per-id status strings it needs.
 *
 * #992: while To review is on, the table gives way to ReviewQueue.tsx, a
 * list with each item's decision buttons on it (one group per place, built
 * from the same filtered, sorted rows), so approving never leaves this page.
 *
 * The name links to /admin/venues/[id]/edit (src/app/(site)/admin/venues/[id]/edit/page.tsx),
 * where AddVenueForm and ArchiveVenueButton own the actual mutations. An
 * archived row's name stays plain text UNLESS it has a pending review item
 * to review (#674: a restore's / a public report's "Suggestions to review"
 * box lives on that page — PATCH refusing to SAVE an archived edit, #568,
 * is a different concern from viewing/approving an item there) — see
 * isArchivedRowLinkable below.
 */

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronDown, X } from "lucide-react";
import { categoryLabels } from "@/lib/categories";
import CategoryLabel from "@/components/CategoryLabel";
import { inputClass, searchClearButtonClass, searchInputClass } from "@/components/formClasses";
import {
  cardSlimClass,
  chipClass,
  controlLabelClass,
  emptyStateClass,
  foldSummaryClass,
  linkClass,
  secondaryButtonClass,
  tableCellClass,
  tableHeadCellClass,
  tableHeadRowClass,
  tableLinkRowClass,
  tableRowClass,
  tableWrapClass,
  tagClass,
  tapLinkClass,
  type TagTone,
} from "@/lib/adminCardStyles";
import {
  DISPLAY_STATUS_KEY,
  DISPLAY_STATUS_LABELS,
  formatLastVerified,
  type AdminDisplayStatus,
  type StatusColumnTag,
  type VenueListRow,
} from "@/lib/adminVenues";
import { SOURCE_BADGE, LANE_BADGE } from "@/components/ProposalCard";
import { fieldLabel } from "@/lib/fieldLabels";
import { openRowLink } from "@/lib/rowLinkClick";
import { summarizeSubmissionForRow } from "@/components/SubmissionCard";
import ReviewQueue, { type ReviewGroup } from "@/components/ReviewQueue";
import { renameMetaOf, reviewableDiffFields, reviewLaneOf } from "@/lib/adminProposals";
import type { ProposalSourceValue, ReviewLane } from "@/lib/adminProposals";
import { reviewItemKey, type ReviewItem } from "@/lib/publicSubmissions";
import type { AdminVenueRow, VenueCategory } from "@/types/venue";

interface VenueListViewProps {
  /** The list's columns per place (toVenueListRows, adminVenues.ts); a place with pending items arrives as its full row. */
  venues: VenueListRow[];
  /** displayStatusOf() per venue id (adminVenues.ts) — computed server-side; see this file's own header for why. */
  statusByVenueId: Record<string, AdminDisplayStatus>;
  /** Pending review items (proposals + public submissions) grouped by their target venue's id (includes restores and reports against a removed venue) — computed server-side, see this file's own header. */
  itemsByVenueId?: Record<string, ReviewItem[]>;
  /** Genuinely-new suggestions (an `add` proposal or a "new_venue" submission) with no existing venue row — rendered as their own "Suggested new place" rows. */
  addItems?: ReviewItem[];
  /** #674: `?show=review` pre-selects the "To review" chip — set server-side from the URL (src/app/(site)/admin/places/page.tsx). */
  initialShowReview?: boolean;
  /** Optional `?status=` value from the URL (reproduces a shared/back-navigated view). */
  initialStatusFilter?: string;
  /** #675: `?from=` pre-selects a source filter chip (e.g. "public"). */
  initialSourceFilter?: string;
  /** Optional `?category=` value from the URL. */
  initialCategoryFilter?: string;
  /** Optional `?lane=` value from the URL. */
  initialLaneFilter?: string;
  /** Optional `?q=` search string from the URL. */
  initialQuery?: string;
  /** The Publish bar (or the test site line), shown above the filters only while the table is (#992: it describes the table). */
  publishBar?: ReactNode;
}

// A quick-filter chip is either "all", a real AdminDisplayStatus, or the
// cross-cutting "to_review" — a genuinely-new suggestion row has no
// AdminDisplayStatus of its own (it isn't a venue yet), so it can only ever
// match "all" or "to_review".
type QuickFilter = "all" | "to_review" | AdminDisplayStatus;
type CategoryFilter = "all" | VenueCategory;
// "public" matches any submission item (closure or new_venue) regardless of
// source — public reports have no upstream data source the way a proposal
// does, so they get one shared filter value rather than per-issue-type ones.
type SourceFilter = "all" | ProposalSourceValue | "public";
type LaneFilterValue = "all" | ReviewLane;

const QUICK_FILTER_ORDER: QuickFilter[] = ["all", "to_review", "live_edits_waiting", "draft", "live", "removed"];
const QUICK_FILTER_LABELS: Record<QuickFilter, string> = {
  all: "All places",
  to_review: "To review",
  ...DISPLAY_STATUS_LABELS,
};

// Fixed, declared order (not derived from the current venues prop) so the
// select's option list never shifts as search/filter state changes.
const ALL_CATEGORIES = Object.keys(categoryLabels) as VenueCategory[];

// Draft is the yellow caution tag (DESIGN.md "Lists and tables").
const STATUS_TONE: Record<StatusColumnTag, TagTone> = {
  suggested: "attention",
  live: "calm",
  draft: "caution",
  live_edits_waiting: "attention",
  removed: "quiet",
};
const STATUS_TAG_LABELS: Record<StatusColumnTag, string> = { suggested: "Suggested new place", ...DISPLAY_STATUS_LABELS };

// ─── Item helpers — read across the ReviewItem union without callers caring
// which table an item came from ─────────────────────────────────────────────

/** A proposal's real upstream source, or "public" for any submission item — the one dimension the source filter/chips read. */
function itemSourceFilterValue(item: ReviewItem): SourceFilter {
  return item.kind === "proposal" ? (item.proposal.row.source as ProposalSourceValue) : "public";
}

/** null for a submission item — ReviewLane (Jev triage) is a change-proposal-only concept, see this file's own header. */
function itemLane(item: ReviewItem): ReviewLane | null {
  if (item.kind !== "proposal") return null;
  const { row, diff, parseError } = item.proposal;
  return reviewLaneOf(row, parseError ? null : diff);
}

/** What an item needs, as the Needs filter and the "N need a human" line read it: a public report has no lane, so it always needs a human. */
function itemNeeds(item: ReviewItem): ReviewLane {
  return itemLane(item) ?? "needs_human";
}

// ─── Row model: a real venue, or a synthetic "Suggested new place" row ─────

type Row =
  | { kind: "venue"; venue: VenueListRow; items: ReviewItem[] }
  | { kind: "new"; item: ReviewItem };

function newItemName(item: ReviewItem): string {
  if (item.kind === "proposal") {
    const after = !item.proposal.parseError ? item.proposal.diff.after : null;
    return (typeof after?.name === "string" && after.name) || item.proposal.row.target_venue_id;
  }
  return (!item.submission.parseError && item.submission.payload.venueName) || "New place suggestion";
}

function newItemCategory(item: ReviewItem): VenueCategory | null {
  if (item.kind === "proposal") {
    const after = !item.proposal.parseError ? item.proposal.diff.after : null;
    return (after?.category as VenueCategory | undefined) ?? null;
  }
  // A "new" row's submission is always kind="new_venue" (a "closure" report
  // always carries a real target_venue_id, so it can never land in addItems
  // — see groupItemsByTarget() on the Places page) — narrowed explicitly
  // here since ReviewSubmission's payload shape depends on `kind`, not on
  // `parseError` alone.
  return !item.submission.parseError && item.submission.kind === "new_venue"
    ? (item.submission.payload.category as VenueCategory)
    : null;
}

function newItemAddress(item: ReviewItem): string {
  if (item.kind === "proposal") {
    const after = !item.proposal.parseError ? item.proposal.diff.after : null;
    return typeof after?.address === "string" ? after.address : "";
  }
  return !item.submission.parseError && item.submission.kind === "new_venue" ? item.submission.payload.address : "";
}

/** The href a "Suggested new place" row's name links to — an `add` proposal and a "new_venue" submission both prefill /admin/venues/new, just via a different query param (their own routes already accept it, see AddVenueForm.tsx's own header). */
function newItemHref(item: ReviewItem): string {
  return item.kind === "proposal"
    ? `/admin/venues/new?proposal=${item.proposal.row.id}`
    : `/admin/venues/new?submission=${item.submission.id}`;
}

function rowName(row: Row): string {
  return row.kind === "venue" ? row.venue.name : newItemName(row.item);
}

function rowCategory(row: Row): VenueCategory | null {
  return row.kind === "venue" ? row.venue.category : newItemCategory(row.item);
}

function rowAddress(row: Row): string {
  return row.kind === "venue" ? row.venue.address : newItemAddress(row.item);
}

function rowItems(row: Row): ReviewItem[] {
  return row.kind === "venue" ? row.items : [row.item];
}

function rowNeedsReview(row: Row): boolean {
  return rowItems(row).length > 0;
}

/**
 * A short, human line for one proposal's "To review" cell — the issue's own
 * examples ("Data refresh: new phone number", "looks closed: suggests
 * removal", "website link broken", "listed under a new name") are
 * illustrative, not a literal spec; this covers every change_type/source
 * shape ProposalCard.tsx itself branches on, using the SAME field-label map
 * (fieldLabel, src/lib/fieldLabels.ts) so a field name never reads
 * differently in the two places it's shown.
 */
const REVIEW_FIELD_WORD: Record<string, string> = {
  phone: "phone number",
  url: "website",
  address: "address",
  hours_weekly: "hours",
  hours_irregular: "monthly hours",
  // fieldLabel's "Accepts SNAP" lowercased would read "New accepts snap".
  accepts_snap: "SNAP status",
  accepts_wic: "WIC status",
  category: "category",
  name: "name",
  operator: "operator",
};

export function summarizeProposalForRow(p: Extract<ReviewItem, { kind: "proposal" }>["proposal"]): string {
  if (p.parseError) return "Suggested change: couldn’t read details";
  const { row, diff } = p;
  if (row.source === "link_health") return "Website link broken";
  if (renameMetaOf(diff)) return "Listed under a new name";
  if (row.change_type === "remove") return "Looks closed: suggests removal";
  if (row.change_type === "add") return "Suggested new place";
  const fields = reviewableDiffFields(diff);
  // Care and Share review-only cards (scripts/refresh/careAndShare.ts) — not "still current".
  // SNAP/WIC "not on the list" check (scripts/refresh/benefitLists.ts): it also carries needs_review, so before the hours line.
  const list = diff.meta?.benefit_list as { field?: unknown; finding?: unknown } | undefined;
  if (fields.length === 0 && list?.finding === "not_listed") {
    return `Not on the ${list.field === "accepts_wic" ? "WIC" : "SNAP"} list: please check`;
  }
  // A ticked venue's "maybe" card (a list record that also looks like another of our places) changes no field.
  if (fields.length === 0 && list?.finding === "maybe_listed") return `${list.field === "accepts_wic" ? "WIC" : "SNAP"} list: same place?`;
  if (fields.length === 0 && diff.meta?.match) return "Care and Share listing: same place?";
  if (fields.length === 0 && diff.meta?.needs_review) return "Hours need a look";
  if (fields.length === 0) return "Confirmed still current";
  if (fields.length === 1) return `New ${REVIEW_FIELD_WORD[fields[0]] ?? fieldLabel(fields[0]).toLowerCase()}`;
  return `${fields.length} fields changed`;
}

/**
 * #675: the "To review" cell's per-item summary line — a proposal reads
 * exactly as it did before (summarizeProposalForRow above); a public
 * submission is prefixed "Public:" per the issue's own example ("Public:
 * 'Hours are wrong'"), reusing SubmissionCard.tsx's own summarizer so the
 * text can't drift between the two places it's shown.
 */
function summarizeItemForRow(item: ReviewItem): string {
  return item.kind === "proposal" ? summarizeProposalForRow(item.proposal) : `Public: ${summarizeSubmissionForRow(item.submission)}`;
}

/**
 * #992: one line per row, so rows stay one height and scan: the single
 * change's own summary, or "3 changes · 2 need a human" (a public item always
 * needs one: it has no triage lane). The detail lives on the edit page and in
 * the review queue.
 */
function reviewLine(items: ReviewItem[]): string {
  if (items.length === 1) return summarizeItemForRow(items[0]);
  const human = items.filter((item) => itemNeeds(item) === "needs_human").length;
  return human > 0 ? `${items.length} changes · ${human} ${human === 1 ? "needs" : "need"} a human` : `${items.length} changes`;
}

function ReviewCell({ items }: { items: ReviewItem[] }) {
  // ink 500, not 400: the row's hover tint (sage 100) needs ink 500 or darker.
  // Hidden on a phone row, where it would sit beside the status tag saying nothing.
  if (items.length === 0) return <span className="text-[var(--color-ink-500)] max-[72rem]:hidden">None</span>;
  return <span className="text-[var(--color-ink-700)]">{reviewLine(items)}</span>;
}

const VALID_QUICK_FILTERS = new Set<string>(QUICK_FILTER_ORDER);
const VALID_CATEGORIES = new Set<string>(ALL_CATEGORIES);
const VALID_LANES = new Set<string>(Object.keys(LANE_BADGE));
const VALID_SOURCES = new Set<string>(["all", "public", ...Object.keys(SOURCE_BADGE)]);

/** A filter select's options: the values present, plus the current one when an old link names one that is not (so the select still shows what is filtering). */
function withCurrent<T extends string>(present: T[], current: T | "all"): T[] {
  return current === "all" || present.includes(current as T) ? present : [...present, current as T];
}

function parseQuickFilter(initialShowReview: boolean, rawStatus?: string): QuickFilter {
  if (initialShowReview) return "to_review";
  if (rawStatus && VALID_QUICK_FILTERS.has(rawStatus)) return rawStatus as QuickFilter;
  return "all";
}

function parseCategoryFilter(raw?: string): CategoryFilter {
  return raw && VALID_CATEGORIES.has(raw) ? (raw as VenueCategory) : "all";
}

function parseSourceFilter(raw?: string): SourceFilter {
  return raw && VALID_SOURCES.has(raw) ? (raw as SourceFilter) : "all";
}

function parseLaneFilter(raw?: string): LaneFilterValue {
  return raw && VALID_LANES.has(raw) ? (raw as ReviewLane) : "all";
}

export default function VenueListView({
  venues,
  statusByVenueId,
  itemsByVenueId = {},
  addItems = [],
  initialShowReview = false,
  initialStatusFilter,
  initialSourceFilter = "all",
  initialCategoryFilter,
  initialLaneFilter,
  initialQuery = "",
  publishBar,
}: VenueListViewProps) {
  const [query, setQuery] = useState(initialQuery);
  const [quickFilter, setQuickFilter] = useState<QuickFilter>(() =>
    parseQuickFilter(initialShowReview, initialStatusFilter),
  );
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>(() =>
    parseCategoryFilter(initialCategoryFilter),
  );
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>(() => parseSourceFilter(initialSourceFilter));
  const [laneFilter, setLaneFilter] = useState<LaneFilterValue>(() => parseLaneFilter(initialLaneFilter));
  const searchRef = useRef<HTMLInputElement>(null);
  const countRef = useRef<HTMLParagraphElement>(null);

  // Sync when client-side navigation changes the live URL query (e.g. clicking
  // "Review N places" -> /admin/places?show=review or the Places nav tab ->
  // /admin/places after changing filters locally).
  const searchParams = useSearchParams();
  const searchKey = searchParams ? searchParams.toString() : null;
  const prevSearchKey = useRef(searchKey);
  const pendingWrittenSearch = useRef<string | null>(null);
  const didInteract = useRef(false);
  const focusQueue = useRef(false);
  const [jumpTick, setJumpTick] = useState(0);
  const queueRef = useRef<HTMLDivElement>(null);
  // The ?show=review arrival jump happens once per page load: the queue jumps
  // when it mounts, and a later To review chip press remounts it, so every
  // filter change turns the jump off for good.
  const [arrivalJump, setArrivalJump] = useState(initialShowReview);

  // The summary box's Review link lives outside this component, and pressed
  // while To review is already on it leads to the same address, which changes
  // nothing this list can see. So a press on it (one the link handles itself,
  // hence defaultPrevented) asks for the jump directly.
  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (!e.defaultPrevented || !(e.target instanceof Element)) return;
      if (!e.target.closest('a[href="/admin/places?show=review"]')) return;
      focusQueue.current = true;
      setJumpTick((n) => n + 1);
    }
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  useEffect(() => {
    if (!searchParams || searchKey === null || prevSearchKey.current === searchKey) return;
    prevSearchKey.current = searchKey;
    if (pendingWrittenSearch.current === searchKey) {
      pendingWrittenSearch.current = null;
      return;
    }
    pendingWrittenSearch.current = null;
    didInteract.current = false;
    setArrivalJump(false);
    const nextQuick = parseQuickFilter(searchParams.get("show") === "review", searchParams.get("status") ?? undefined);
    // Arriving in To review from a link on this page (the summary box's
    // Review button): focus goes to the queue's heading once it shows.
    focusQueue.current = nextQuick === "to_review" && (focusQueue.current || quickFilter !== "to_review");
    setQuickFilter(nextQuick);
    setSourceFilter(parseSourceFilter(searchParams.get("from") ?? undefined));
    setCategoryFilter(parseCategoryFilter(searchParams.get("category") ?? undefined));
    setLaneFilter(parseLaneFilter(searchParams.get("lane") ?? undefined));
    setQuery(searchParams.get("q") ?? "");
  }, [searchKey, searchParams, quickFilter]);

  useEffect(() => {
    if (quickFilter !== "to_review" || !focusQueue.current) return;
    focusQueue.current = false;
    // Scrolled here, not by the link: on a phone the queue starts a screen
    // below the box (the links pass scroll={false} so the framework's own
    // scroll to the top doesn't undo this). Instant, never animated.
    const heading = queueRef.current?.querySelector<HTMLElement>("h3");
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView?.({ block: "start" });
  }, [quickFilter, jumpTick]);

  // Mirror user filter changes into the URL so Back and shared links reproduce
  // the exact view without triggering a server round-trip on every click/keystroke.
  useEffect(() => {
    if (!didInteract.current || typeof window === "undefined") return;
    const params = new URLSearchParams();
    if (quickFilter === "to_review") params.set("show", "review");
    else if (quickFilter !== "all") params.set("status", quickFilter);
    if (sourceFilter !== "all") params.set("from", sourceFilter);
    if (categoryFilter !== "all") params.set("category", categoryFilter);
    if (laneFilter !== "all") params.set("lane", laneFilter);
    if (query.trim()) params.set("q", query.trim());
    const qs = params.toString();
    const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ""}`;
    if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
      pendingWrittenSearch.current = qs;
      window.history.replaceState(null, "", nextUrl);
    }
  }, [quickFilter, sourceFilter, categoryFilter, laneFilter, query]);

  const hasFilters =
    query.trim() !== "" || quickFilter !== "all" || categoryFilter !== "all" || sourceFilter !== "all" || laneFilter !== "all";

  function resetFilters() {
    didInteract.current = true;
    setArrivalJump(false);
    setQuery("");
    setQuickFilter("all");
    setCategoryFilter("all");
    setSourceFilter("all");
    setLaneFilter("all");
  }

  // Clear filters (DESIGN.md Patterns, empty after a filter): resets the
  // search box too, then puts focus on it, since the button itself goes away.
  function clearFilters() {
    resetFilters();
    searchRef.current?.focus();
  }

  // Reset goes away too, but focus lands on the count line beside it: in the
  // search box it would open the phone keyboard over the list.
  function resetFromCountLine() {
    resetFilters();
    countRef.current?.focus();
  }

  function handleQuickFilter(value: QuickFilter) {
    didInteract.current = true;
    setArrivalJump(false);
    setQuickFilter(value);
    // Leaving To review clears review-only subfilters so rows aren't hidden by invisible chips.
    if (value !== "to_review") {
      setSourceFilter("all");
      setLaneFilter("all");
    }
  }

  function handleSourceFilter(value: SourceFilter) {
    didInteract.current = true;
    setSourceFilter(value);
  }

  function handleLaneFilter(value: LaneFilterValue) {
    didInteract.current = true;
    setLaneFilter(value);
  }

  function handleCategoryFilter(value: CategoryFilter) {
    didInteract.current = true;
    setCategoryFilter(value);
  }

  function handleQueryChange(value: string) {
    didInteract.current = true;
    setQuery(value);
  }

  // The clear x empties the box and leaves the cursor in it, ready to type.
  function clearSearch() {
    handleQueryChange("");
    searchRef.current?.focus();
  }

  const rows: Row[] = useMemo(() => {
    const venueRows: Row[] = venues.map((venue) => ({
      kind: "venue",
      venue,
      items: itemsByVenueId[venue.id] ?? [],
    }));
    const newRows: Row[] = addItems.map((item) => ({ kind: "new", item }));
    // Alphabetical by display name first (matches the page's own `ORDER BY
    // name` for plain venues) — the default "review first" sort below is a
    // stable re-partition ON TOP of this order, not a replacement for it.
    return [...venueRows, ...newRows].sort((a, b) => rowName(a).localeCompare(rowName(b)));
  }, [venues, itemsByVenueId, addItems]);

  const allItems = useMemo(() => rows.flatMap(rowItems), [rows]);

  const presentSources = useMemo(
    () => [...new Set(allItems.map(itemSourceFilterValue))],
    [allItems],
  );
  const presentLanes = useMemo(
    () => [...new Set(allItems.map(itemNeeds))],
    [allItems],
  );

  const quickFilterCounts = useMemo(() => {
    const counts: Record<QuickFilter, number> = {
      all: rows.length,
      to_review: 0,
      draft: 0,
      live: 0,
      live_edits_waiting: 0,
      removed: 0,
    };
    for (const row of rows) {
      if (rowNeedsReview(row)) counts.to_review += 1;
      if (row.kind === "venue") counts[statusByVenueId[row.venue.id]] += 1;
    }
    return counts;
  }, [rows, statusByVenueId]);

  // One test for the table's rows and the review queue's stubs (#992), so a
  // decided row obeys search and filters exactly like a live one.
  const rowMatches = useCallback(
    (row: Row) => {
      const q = query.trim().toLowerCase();
      if (quickFilter === "to_review" && !rowNeedsReview(row)) return false;
      if (quickFilter !== "all" && quickFilter !== "to_review") {
        if (row.kind !== "venue" || statusByVenueId[row.venue.id] !== quickFilter) return false;
      }
      if (categoryFilter !== "all" && rowCategory(row) !== categoryFilter) return false;
      if (sourceFilter !== "all" && !rowItems(row).some((item) => itemSourceFilterValue(item) === sourceFilter)) return false;
      if (laneFilter !== "all" && !rowItems(row).some((item) => itemNeeds(item) === laneFilter)) return false;
      if (q) {
        const name = rowName(row).toLowerCase();
        const address = rowAddress(row).toLowerCase();
        if (!name.includes(q) && !address.includes(q)) return false;
      }
      return true;
    },
    [quickFilter, categoryFilter, sourceFilter, laneFilter, query, statusByVenueId],
  );
  const filtered = useMemo(() => rows.filter(rowMatches), [rows, rowMatches]);
  // A queue row passes when its place, holding only that item, would pass.
  const reviewItemMatches = useCallback(
    (group: ReviewGroup, item: ReviewItem) =>
      rowMatches(group.venue ? { kind: "venue", venue: group.venue, items: [item] } : { kind: "new", item }),
    [rowMatches],
  );

  // Default sort: something-to-review rows first — Array.prototype.sort is
  // stable (guaranteed since ES2019), so this is a partition on top of
  // `filtered`'s existing alphabetical order, not a re-sort of it.
  const sorted = useMemo(
    () => [...filtered].sort((a, b) => Number(rowNeedsReview(b)) - Number(rowNeedsReview(a))),
    [filtered],
  );

  const showReviewSubfilters = quickFilter === "to_review" || sourceFilter !== "all" || laneFilter !== "all";

  // #992: under To review the list is the review queue, one group per place
  // holding only the items the source and lane filters let through.
  const reviewGroups = useMemo<ReviewGroup[]>(
    () =>
      quickFilter !== "to_review"
        ? []
        : sorted.map((row) => ({
            key: row.kind === "venue" ? row.venue.id : reviewItemKey(row.item),
            name: rowName(row),
            address: rowAddress(row),
            href: row.kind === "venue" ? `/admin/venues/${row.venue.id}/edit` : newItemHref(row.item),
            // Only places with pending items reach the queue, and the page
            // sends those as full rows (toVenueListRows).
            venue: row.kind === "venue" ? (row.venue as AdminVenueRow) : undefined,
            items: rowItems(row).filter(
              (item) =>
                (sourceFilter === "all" || itemSourceFilterValue(item) === sourceFilter) &&
                (laneFilter === "all" || itemNeeds(item) === laneFilter),
            ),
          }))
            // A place can pass the row filters through two different items
            // while no single item passes both; it then has nothing to show.
            .filter((g) => g.items.length > 0),
    [quickFilter, sorted, sourceFilter, laneFilter],
  );

  return (
    <div>
      {/* The Publish bar describes the table, so it hides with it (#992).
          Hidden, not unmounted: PublishPanel holds its in-flight guard and
          result line in its own state, which a remount would lose. */}
      {publishBar && (
        <div hidden={quickFilter === "to_review"} className="mb-5">
          {publishBar}
        </div>
      )}

      {/* Quick-filter chips (#674, moved the concept of a filter row up from
          the old /admin/flags queue's source/change-type chips). */}
      <div role="group" aria-label="Filter places by status" className="mb-3 flex flex-wrap items-center gap-2">
        {QUICK_FILTER_ORDER.map((value) => {
          const count = quickFilterCounts[value];
          const isActive = quickFilter === value;
          const isDisabled = value !== "all" && count === 0 && !isActive;
          return (
            <button
              key={value}
              type="button"
              disabled={isDisabled}
              onClick={() => handleQuickFilter(value)}
              aria-pressed={isActive}
              className={`${chipClass(isActive)} tabular-nums`}
            >
              {QUICK_FILTER_LABELS[value]} ({count})
            </button>
          );
        })}
      </div>

      {/* Search, Category and, while reviewing, Source and Needs: labelled
          selects, not two more rows of unlabelled chips (#992). A select is
          also shown whenever its filter is on, so no filter is ever hidden.
          Below 1024 the search takes its own row and the selects share the
          next: beside three selects at 640 it shrank to 160 and cut its hint. */}
      <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="min-w-0 flex-1 sm:basis-full lg:basis-0">
          <label htmlFor="venue-search" className={controlLabelClass}>
            Search
          </label>
          <div className="relative">
            <input
              ref={searchRef}
              id="venue-search"
              name="q"
              type="search"
              value={query}
              onChange={(e) => handleQueryChange(e.target.value)}
              placeholder="Search by name or address"
              className={searchInputClass}
            />
            {query && (
              <button type="button" aria-label="Clear search" onClick={clearSearch} className={searchClearButtonClass}>
                <X size={20} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
        <div>
          <label htmlFor="venue-category-filter" className={controlLabelClass}>
            Category
          </label>
          <select
            id="venue-category-filter"
            name="category"
            value={categoryFilter}
            onChange={(e) => handleCategoryFilter(e.target.value as CategoryFilter)}
            className={inputClass}
          >
            <option value="all">All</option>
            {ALL_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {categoryLabels[cat]}
              </option>
            ))}
          </select>
        </div>
        {showReviewSubfilters && (presentSources.length > 1 || sourceFilter !== "all") && (
          <div>
            <label htmlFor="venue-source-filter" className={controlLabelClass}>
              Source
            </label>
            <select
              id="venue-source-filter"
              name="from"
              value={sourceFilter}
              onChange={(e) => handleSourceFilter(e.target.value as SourceFilter)}
              className={inputClass}
            >
              <option value="all">All</option>
              {withCurrent(presentSources, sourceFilter).map((source) => (
                <option key={source} value={source}>
                  {source === "public" ? "The public" : (SOURCE_BADGE[source as ProposalSourceValue]?.label ?? source)}
                </option>
              ))}
            </select>
          </div>
        )}
        {showReviewSubfilters && (presentLanes.length > 1 || laneFilter !== "all") && (
          <div>
            <label htmlFor="venue-lane-filter" className={controlLabelClass}>
              Needs
            </label>
            <select
              id="venue-lane-filter"
              name="lane"
              value={laneFilter}
              onChange={(e) => handleLaneFilter(e.target.value as LaneFilterValue)}
              className={inputClass}
            >
              <option value="all">All</option>
              {withCurrent(presentLanes, laneFilter).map((lane) => (
                <option key={lane} value={lane}>
                  {LANE_BADGE[lane].label}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* One count above the list in both modes, and one Reset that puts the
          search and every filter back (#992). The line is a fixed 24 tall
          (h-5 in this theme) either way: Reset's 48 tap area overhangs it
          instead of pushing the list down when it appears. */}
      <div className="mb-3 flex h-5 items-center gap-x-4">
        <p
          ref={countRef}
          tabIndex={-1}
          aria-live="polite"
          className="text-sm tabular-nums text-[var(--color-ink-500)] outline-none"
        >
          Showing {sorted.length} of {rows.length} {rows.length === 1 ? "place" : "places"}
        </p>
        {hasFilters && (
          <button type="button" onClick={resetFromCountLine} className={`${tapLinkClass} min-w-12 justify-center text-sm`}>
            Reset
          </button>
        )}
      </div>

      {quickFilter === "to_review" ? (
        <div ref={queueRef}>
          <ReviewQueue
            groups={reviewGroups}
            matches={reviewItemMatches}
            scrollOnArrival={arrivalJump}
            hasFilters={query.trim() !== "" || categoryFilter !== "all" || sourceFilter !== "all" || laneFilter !== "all"}
            onClearFilters={() => {
              clearFilters();
              setQuickFilter("to_review");
            }}
            onShowAll={() => handleQuickFilter("all")}
          />
        </div>
      ) : sorted.length === 0 ? (
        <div className={emptyStateClass}>
          <p>{hasFilters ? "No places match your search or filters." : "No places yet."}</p>
          {hasFilters && (
            <button type="button" onClick={clearFilters} className={secondaryButtonClass}>
              Clear filters
            </button>
          )}
        </div>
      ) : (
        <div className={tableWrapClass}>
          {/* The table shows only where it fits (#992): from 72rem (1152). Below
              that it scrolled sideways with To review off screen and the name
              scrolled away, so the rows stack instead (ROW_CLASS below). WHY
              220 for To review and 240 for Address: at 136 and 200 most review
              lines wrapped to three or four lines and addresses ended on the ZIP
              alone; the width comes out of Name's share. */}
          <table className="w-full text-left text-sm max-[72rem]:block">
            <thead className="max-[72rem]:hidden">
              <tr className={tableHeadRowClass}>
                <th scope="col" className={`${tableHeadCellClass} w-[22%] min-w-[200px]`}>
                  Name
                </th>
                <th scope="col" className={tableHeadCellClass}>
                  Category
                </th>
                <th scope="col" className={tableHeadCellClass}>
                  Status
                </th>
                <th scope="col" className={`${tableHeadCellClass} min-w-[220px]`}>
                  To review
                </th>
                <th scope="col" className={`${tableHeadCellClass} min-w-[240px]`}>
                  Address
                </th>
                <th scope="col" className={tableHeadCellClass}>
                  Last verified
                </th>
              </tr>
            </thead>
            <tbody className="max-[72rem]:block">
              {sorted.map((row) => (
                <VenueRow key={row.kind === "venue" ? row.venue.id : reviewItemKey(row.item)} row={row} statusByVenueId={statusByVenueId} />
              ))}
            </tbody>
          </table>
        </div>
      )}


      {/* Below the list, folded (#992): used less than daily. It describes
          the table's Status column, so it hides with the table. */}
      {quickFilter !== "to_review" && <StatusKey />}
    </div>
  );
}

/** The kind of place in its public colored words (CategoryLabel, R3); SNAP and WIC only when the row says so. */
function CategoryCell({ category, snap = false, wic = false }: { category: VenueCategory | null; snap?: boolean; wic?: boolean }) {
  if (!category) return <span className="text-[var(--color-ink-500)]">Not set</span>;
  const benefits = [snap && "SNAP", wic && "WIC"].filter((b): b is string => typeof b === "string");
  return <CategoryLabel category={category} label={categoryLabels[category]} benefits={benefits} className={CATEGORY_ON_ROW_CLASS} />;
}

// While the row is tinted sage 100 under the pointer (tableLinkRowClass is a
// `group`), every word in the label turns ink 700 (10.2 to 1) and returns to
// its colour when the pointer leaves, at the row's own 150 ms. WHY: on sage
// 100 the category colours fall to 3.4-4.1 to 1 and the ink 400 dots to 4.2
// (DESIGN.md Colors: category words never sit on the hover fill). WHY `!`:
// CategoryLabel sets the category colour as an inline style, which only an
// important rule beats; `*:` reaches its spans, which are direct children.
// WHY the zero-width space after each dot: the label's spans touch with no
// space between them, so "Supermarket · SNAP · WIC" could not wrap and held
// the column at 237, leaving the name 114 wide at 72rem; now a line may end
// after a dot, never start with one. String.raw keeps one backslash in both
// the source Tailwind scans and the class the browser gets.
const CATEGORY_ON_ROW_CLASS = String.raw`text-sm *:transition-colors *:duration-150 group-hover:*:text-[var(--color-ink-700)]! [&>[aria-hidden]]:after:content-['\200b']`;

// #992: under 72rem a row is a stack, not a table row, so nothing scrolls
// sideways: the name, the address under it, then the status tag and the
// to-review line on one line. Category and Last verified wait for the edit
// page. Only classes change between the two layouts, so the row keeps one
// link and its whole-row tap. WHY 66 px: content-visibility sizes an unseen
// row by this estimate plus its padding; a stacked row renders about 90 tall,
// and the table row's 56 made the page grow while scrolling.
const ROW_CLASS = "[content-visibility:auto] [contain-intrinsic-size:auto_56px] max-[72rem]:[contain-intrinsic-size:auto_66px] max-[72rem]:grid max-[72rem]:grid-cols-[auto_minmax(0,1fr)] max-[72rem]:items-center max-[72rem]:gap-x-2 max-[72rem]:gap-y-1 max-[72rem]:px-4 max-[72rem]:py-3";
const NAME_CELL = `${tableCellClass} font-medium text-balance max-[72rem]:col-span-2 max-[72rem]:p-0`;
const CATEGORY_CELL = `${tableCellClass} text-[var(--color-ink-700)] max-[72rem]:hidden`;
const STATUS_CELL = `${tableCellClass} max-[72rem]:order-2 max-[72rem]:p-0`;
const REVIEW_CELL = `${tableCellClass} text-balance max-[72rem]:order-3 max-[72rem]:p-0 max-[72rem]:text-xs`;
const ADDRESS_CELL = `${tableCellClass} text-balance text-[var(--color-ink-500)] max-[72rem]:order-1 max-[72rem]:col-span-2 max-[72rem]:p-0 max-[72rem]:text-xs`;
const VERIFIED_CELL = `${tableCellClass} whitespace-nowrap tabular-nums text-[var(--color-ink-500)] max-[72rem]:hidden`;

function VenueRow({ row, statusByVenueId }: { row: Row; statusByVenueId: Record<string, AdminDisplayStatus> }) {
  if (row.kind === "new") {
    const { item } = row;
    return (
      <tr className={`${tableLinkRowClass} ${ROW_CLASS}`} onClick={openRowLink}>
        <td className={NAME_CELL}>
          <Link href={newItemHref(item)} data-row-link className={linkClass}>
            {rowName(row)}
          </Link>
        </td>
        <td className={CATEGORY_CELL}>
          <CategoryCell category={rowCategory(row)} />
        </td>
        <td className={STATUS_CELL}>
          <StatusBadge status="suggested" />
        </td>
        <td className={REVIEW_CELL}>
          {/* The tag already says "Suggested new place" (D2-14), so the line says where it came from. */}
          <span className="text-[var(--color-ink-700)]">
            {item.kind === "proposal" ? `From ${SOURCE_BADGE[item.proposal.row.source as ProposalSourceValue]?.label ?? item.proposal.row.source}` : "From the public"}
          </span>
        </td>
        <td className={ADDRESS_CELL}>{rowAddress(row) || "Not set"}</td>
        <td className={VERIFIED_CELL}>Not yet</td>
      </tr>
    );
  }

  const { venue, items } = row;
  // #674: an archived venue's name is normally plain text (#568 review
  // finding — PATCH refuses to SAVE an archived edit with a 409, so a link
  // that always dead-ends there isn't a real action) — UNLESS it has a
  // pending review item, in which case the edit page's own "Suggestions to
  // review" box (SuggestionsBox.tsx) IS a real, independent action
  // (approve/reject a restore, mark done/reject a report — a totally
  // different write path from the PATCH that box's own save button would
  // 409 on).
  const isArchivedRowLinkable = venue.status !== "archived" || items.length > 0;

  return (
    // The row tint, and a click anywhere on the row, only where the name
    // links somewhere (#926 decision 1; src/lib/rowLinkClick.ts).
    <tr
      className={`${isArchivedRowLinkable ? tableLinkRowClass : tableRowClass} ${ROW_CLASS}`}
      onClick={isArchivedRowLinkable ? openRowLink : undefined}
    >
      <td className={NAME_CELL}>
        {isArchivedRowLinkable ? (
          <Link href={`/admin/venues/${venue.id}/edit`} data-row-link className={linkClass}>
            {venue.name}
          </Link>
        ) : (
          <span className="text-[var(--color-ink-700)]">{venue.name}</span>
        )}
      </td>
      <td className={CATEGORY_CELL}>
        <CategoryCell category={venue.category} snap={venue.accepts_snap === 1} wic={venue.accepts_wic === 1} />
      </td>
      <td className={STATUS_CELL}>
        <StatusBadge status={statusByVenueId[venue.id]} />
      </td>
      <td className={REVIEW_CELL}>
        <ReviewCell items={items} />
      </td>
      <td className={ADDRESS_CELL}>{venue.address}</td>
      <td className={VERIFIED_CELL}>{formatLastVerified(venue.last_verified)}</td>
    </tr>
  );
}

/** #673 pt.2: one line per Status tag, folded behind a disclosure under the list (#992). */
function StatusKey() {
  return (
    // The slim card, like the summary box and the Automatic data updates
    // fold, so their text edges line up (#992 D2-17).
    <details className={`${cardSlimClass} group mt-5`}>
      <summary className={foldSummaryClass}>
        <span>Status key</span>
        <ChevronDown
          size={18}
          aria-hidden="true"
          className="shrink-0 text-[var(--color-ink-500)] transition-transform duration-150 group-open:rotate-180"
        />
      </summary>
      {/* Two columns (tag, words) so every description starts on one edge. */}
      <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-1.5 border-t border-[var(--color-bone-200)] pt-3 text-xs text-[var(--color-ink-500)]">
        {DISPLAY_STATUS_KEY.map(({ status, description }) => (
          <div key={status} className="contents">
            <dt>
              <StatusBadge status={status} />
            </dt>
            <dd className="text-pretty">{description}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

function StatusBadge({ status }: { status: StatusColumnTag }) {
  return <span className={tagClass(STATUS_TONE[status])}>{STATUS_TAG_LABELS[status]}</span>;
}
