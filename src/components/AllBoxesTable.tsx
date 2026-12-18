"use client";

/**
 * AllBoxesTable — the /admin/boxes tab's full box list (#671 rework:
 * status filter buttons with counts, a name/address/sponsor search, a
 * Sponsor filter, a sort control, and a "Showing X of N" count line — this
 * is now the ONLY place on the tab that answers "which boxes need
 * attention", replacing the old "Needs help now" / "Gone quiet" lists and
 * status map). Filtering/sorting happen entirely in the browser on the
 * page's own already-fetched `entries` — at most a few dozen rows, so no
 * extra D1 query is needed; active filters are mirrored into the URL via
 * `history.replaceState` and kept in sync with `useSearchParams()` so links
 * and Back/Forward reproduce the exact view.
 *
 * "use client" (converted from a server component in #671): the filter bar
 * needs real interactive state. Below 72rem the rows stack the same way
 * VenueListView.tsx's do on /admin/places (#992), so no list scrolls sideways.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { NEEDS_HELP_STATUSES, type BoxHealthEntry, type BoxHealthStatus } from "@/lib/boxHealth";
import type { BoxReviewSummary } from "@/lib/adminBoxes";
import {
  chipClass,
  controlLabelClass,
  emptyStateClass,
  linkClass,
  secondaryButtonClass,
  tableCellClass,
  tableHeadCellClass,
  tableHeadRowClass,
  tableLinkRowClass,
  tableWrapClass,
  tagClass,
  tapLinkClass,
  type TagTone,
} from "@/lib/adminCardStyles";
import { inputClass, searchClearButtonClass, searchInputClass } from "@/components/formClasses";
import { X } from "lucide-react";
import AdminSegmented from "@/components/AdminSegmented";
import { openRowLink } from "@/lib/rowLinkClick";

export interface AllBoxesTableProps {
  entries: BoxHealthEntry[];
  /** #677: this venue's pending photo/sponsor-request summary, keyed by venueId — grouped once by adminBoxes.ts's groupBoxReviewItems() from the tab's own already-fetched review queues. Optional/undefined is the same as "nothing to review anywhere" (no venue has an entry). */
  reviewByVenueId?: Record<string, BoxReviewSummary>;
  /** #677: `?show=review` pre-selects the "To review" chip — set server-side from the URL (src/app/(site)/admin/boxes/page.tsx). */
  initialShowReview?: boolean;
  /** Optional `?status=` value from the URL. */
  initialStatusFilter?: string;
  /** Optional `?sponsor=` value from the URL. */
  initialSponsorFilter?: string;
  /** Optional `?sort=` value from the URL. */
  initialSort?: string;
  /** Optional `?q=` search value from the URL. */
  initialSearch?: string;
}

// One label/tag per status — a table row has room to spell the status out.
// WHY Low is "caution" (ink 900 on yellow): the old amber on clay 100 was
// 4.0:1, under the 4.5:1 words need (#926 decision 12).
const STATUS_BADGE: Record<BoxHealthStatus, { label: string; tone: TagTone }> = {
  ok: { label: "OK", tone: "calm" },
  low: { label: "Low", tone: "caution" },
  empty: { label: "Empty", tone: "danger" },
  problem: { label: "Problem", tone: "attention" },
  quiet: { label: "Quiet", tone: "quiet" },
};

// "review" is cross-cutting (a box can be "review" AND "ok" at once — a
// review item says nothing about box health) — same reasoning "needs-help"
// already established as its own filter value alongside the real
// BoxHealthStatus values.
type StatusFilter = "all" | "needs-help" | "review" | BoxHealthStatus;
type SponsorFilter = "any" | "has" | "needs";
type SortKey = "attention" | "oldest" | "newest" | "name";

// Default sort order (task spec): Empty -> Problem -> Low -> Quiet -> OK.
const ATTENTION_PRIORITY: Record<BoxHealthStatus, number> = { empty: 0, problem: 1, low: 2, quiet: 3, ok: 4 };

const STATUS_FILTERS: { key: StatusFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "review", label: "To review" },
  { key: "needs-help", label: "Needs help" },
  { key: "empty", label: "Empty" },
  { key: "problem", label: "Problem" },
  { key: "low", label: "Low" },
  { key: "quiet", label: "Quiet" },
  { key: "ok", label: "OK" },
];

const SORT_OPTIONS: { key: SortKey; label: string }[] = [
  { key: "attention", label: "Needs attention first" },
  { key: "oldest", label: "Last report: oldest first" },
  { key: "newest", label: "Last report: newest first" },
  { key: "name", label: "Name A to Z" },
];

// Three choices, so a slider (#926 decision 10). Labels stay short: the
// slider never wraps, and all three must fit a 360 px phone. The visible
// "Sponsor" caption above gives them their context.
const SPONSOR_OPTIONS: { value: SponsorFilter; label: string }[] = [
  { value: "any", label: "Any" },
  { value: "has", label: "Has one" },
  { value: "needs", label: "Needs one" },
];

function formatLastReport(entry: BoxHealthEntry): string {
  if (entry.health.daysSinceLastReport === null) return "No reports yet";
  if (entry.health.daysSinceLastReport === 0) return "Today";
  if (entry.health.daysSinceLastReport === 1) return "1 day ago";
  return `${entry.health.daysSinceLastReport} days ago`;
}

/**
 * Public-card sponsor-band format ("A", "A, B", "A, B, +N more" — task
 * spec), as plain text: this is a table cell, not the card's bolded/"and"-
 * joined JSX (src/components/BoxCardBody.tsx's own formatSponsorNames),
 * which has no plain-text equivalent worth importing for one word's
 * difference ("and" vs a comma for exactly two names).
 */
function formatSponsors(names: string[]): string {
  if (names.length === 0) return "Needs a sponsor";
  if (names.length <= 2) return names.join(", ");
  return `${names[0]}, ${names[1]}, +${names.length - 2} more`;
}

/** Days-since comparator, ascending (least-stale/most-recent first) — "no reports yet" (null) sorts LAST here, since it's the opposite of "newest". */
function compareDaysAsc(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

/** Descending: most-stale first, "no reports yet" (null) sorting as the OLDEST possible value — same null convention src/lib/boxHealth.ts's rankQuiet used before #671 removed it. Exactly the ascending order reversed. */
const compareDaysDesc = (a: number | null, b: number | null): number => compareDaysAsc(b, a);

function sortEntries(
  entries: BoxHealthEntry[],
  sort: SortKey,
  reviewByVenueId: Record<string, BoxReviewSummary>,
): BoxHealthEntry[] {
  const sorted = [...entries];
  switch (sort) {
    case "attention":
      // #677: a box with something to review sorts first, ahead of even an
      // "empty"/"problem" health status — a review item is admin-actionable
      // right now, where a health status might just mean "wait for the next
      // report." Ties within the review tier (and the no-review tier) fall
      // through to the existing health-status/staleness ordering unchanged.
      return sorted.sort((a, b) => {
        const aReview = reviewByVenueId[a.venueId] ? 0 : 1;
        const bReview = reviewByVenueId[b.venueId] ? 0 : 1;
        return (
          aReview - bReview ||
          ATTENTION_PRIORITY[a.health.status] - ATTENTION_PRIORITY[b.health.status] ||
          compareDaysDesc(a.health.daysSinceLastReport, b.health.daysSinceLastReport)
        );
      });
    case "oldest":
      return sorted.sort((a, b) => compareDaysDesc(a.health.daysSinceLastReport, b.health.daysSinceLastReport));
    case "newest":
      return sorted.sort((a, b) => compareDaysAsc(a.health.daysSinceLastReport, b.health.daysSinceLastReport));
    case "name":
      return sorted.sort((a, b) => a.name.localeCompare(b.name));
  }
}

function matchesStatus(
  entry: BoxHealthEntry,
  filter: StatusFilter,
  reviewByVenueId: Record<string, BoxReviewSummary>,
): boolean {
  if (filter === "all") return true;
  if (filter === "review") return reviewByVenueId[entry.venueId] !== undefined;
  if (filter === "needs-help") return NEEDS_HELP_STATUSES.has(entry.health.status);
  return entry.health.status === filter;
}

function matchesSponsor(entry: BoxHealthEntry, filter: SponsorFilter): boolean {
  if (filter === "any") return true;
  return filter === "has" ? entry.sponsors.length > 0 : entry.sponsors.length === 0;
}

function matchesSearch(entry: BoxHealthEntry, query: string): boolean {
  if (!query) return true;
  const haystack = `${entry.name} ${entry.address} ${entry.sponsors.join(" ")}`.toLowerCase();
  return haystack.includes(query);
}

/**
 * The "To review" column cell (#677): a small thumbnail + "New photo"
 * (pending) or "Photo reported (N×)" (flagged), and/or "Sponsor request" +
 * the applicant's public name — the two lines stack when a venue has both.
 * "None" in ink 500 when there's nothing to review, like Places (DESIGN.md
 * Lists and tables); hidden on a stacked row, where it would say nothing.
 */
function ReviewCell({ summary }: { summary: BoxReviewSummary | undefined }) {
  if (!summary) return <span className="text-[var(--color-ink-500)] max-[72rem]:hidden">None</span>;
  return (
    <div className="flex flex-col gap-1.5">
      {summary.photo && (
        <div className="flex items-center gap-1.5">
          {/* eslint-disable-next-line @next/next/no-img-element -- admin-only preview of a runtime R2 object, same reasoning PhotoReviewCard.tsx's own header gives */}
          <img
            src={`/api/admin/box-photos/${summary.photo.id}/preview`}
            alt=""
            width={32}
            height={32}
            loading="lazy"
            className="h-8 w-8 flex-none rounded-[var(--radius-sm)] object-cover border border-[var(--color-bone-200)]"
          />
          <span className="text-xs font-medium text-[var(--color-ink-700)]">
            {summary.photo.status === "flagged" ? `Photo reported (${summary.photo.flagCount}×)` : "New photo"}
          </span>
        </div>
      )}
      {summary.sponsorRequest && (
        <p className="text-xs text-[var(--color-ink-700)]">
          <span className="font-medium">Sponsor request:</span> {summary.sponsorRequest.displayName}
        </p>
      )}
    </div>
  );
}

const VALID_BOX_STATUSES = new Set<string>(STATUS_FILTERS.map((f) => f.key));
const VALID_BOX_SORTS = new Set<string>(SORT_OPTIONS.map((o) => o.key));

function parseBoxStatus(initialShowReview: boolean, rawStatus?: string): StatusFilter {
  if (initialShowReview) return "review";
  if (rawStatus && VALID_BOX_STATUSES.has(rawStatus)) return rawStatus as StatusFilter;
  return "all";
}

function parseBoxSponsor(raw?: string): SponsorFilter {
  return raw === "has" || raw === "needs" ? raw : "any";
}

function parseBoxSort(raw?: string): SortKey {
  return raw && VALID_BOX_SORTS.has(raw) ? (raw as SortKey) : "attention";
}

const EMPTY_REVIEWS: Record<string, BoxReviewSummary> = {};

// Below 72rem a row is a stack (#992, like Places): the Box cell (name link,
// address) on its own line, then the status tag, last report, sponsor and to
// review on one line, wrapping only when a phone runs out of room.
const BOX_ROW =
  "max-[72rem]:flex max-[72rem]:flex-wrap max-[72rem]:items-center max-[72rem]:gap-x-3 max-[72rem]:gap-y-1 max-[72rem]:px-4 max-[72rem]:py-3";
const BOX_CELL = `${tableCellClass} max-[72rem]:p-0 max-[72rem]:text-xs`;

export default function AllBoxesTable({
  entries,
  reviewByVenueId = EMPTY_REVIEWS,
  initialShowReview = false,
  initialStatusFilter,
  initialSponsorFilter,
  initialSort,
  initialSearch = "",
}: AllBoxesTableProps) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(() =>
    parseBoxStatus(initialShowReview, initialStatusFilter),
  );
  const [sponsorFilter, setSponsorFilter] = useState<SponsorFilter>(() => parseBoxSponsor(initialSponsorFilter));
  const [sort, setSort] = useState<SortKey>(() => parseBoxSort(initialSort));
  const [search, setSearch] = useState(initialSearch);
  const searchRef = useRef<HTMLInputElement>(null);
  const countRef = useRef<HTMLParagraphElement>(null);

  const searchParams = useSearchParams();
  const searchKey = searchParams ? searchParams.toString() : null;
  const prevSearchKey = useRef(searchKey);
  const pendingWrittenSearch = useRef<string | null>(null);
  const didInteract = useRef(false);
  const focusList = useRef(false);
  const [jumpTick, setJumpTick] = useState(0);

  // Sync when client-side navigation changes the live URL query (e.g. clicking
  // "Review N boxes" -> /admin/boxes?show=review or the Blessing Boxes nav tab
  // -> /admin/boxes after changing filters locally).
  useEffect(() => {
    if (!searchParams || searchKey === null || prevSearchKey.current === searchKey) return;
    prevSearchKey.current = searchKey;
    if (pendingWrittenSearch.current === searchKey) {
      pendingWrittenSearch.current = null;
      return;
    }
    pendingWrittenSearch.current = null;
    didInteract.current = false;
    const nextStatus = parseBoxStatus(searchParams.get("show") === "review", searchParams.get("status") ?? undefined);
    // Arriving in To review from the summary box's Review link: the list
    // jumps into view once it shows (the effect below).
    focusList.current = nextStatus === "review" && (focusList.current || statusFilter !== "review");
    setStatusFilter(nextStatus);
    setSponsorFilter(parseBoxSponsor(searchParams.get("sponsor") ?? undefined));
    setSort(parseBoxSort(searchParams.get("sort") ?? undefined));
    setSearch(searchParams.get("q") ?? "");
  }, [searchKey, searchParams, statusFilter]);

  // The Review link lives outside this component, and pressed while To review
  // is already on it leads to the same address, which changes nothing this
  // list can see. So a press on it (one the link handles itself, hence
  // defaultPrevented) asks for the jump directly.
  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (!e.defaultPrevented || !(e.target instanceof Element)) return;
      if (!e.target.closest('a[href="/admin/boxes?show=review"]')) return;
      focusList.current = true;
      setJumpTick((n) => n + 1);
    }
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  // On a phone the list starts a screen below the summary box: the count line
  // goes to the top of the screen and takes focus. Instant, never animated;
  // the link passes scroll={false} so the framework doesn't undo it.
  useEffect(() => {
    if (statusFilter !== "review" || !focusList.current) return;
    focusList.current = false;
    countRef.current?.focus({ preventScroll: true });
    countRef.current?.scrollIntoView?.({ block: "start" });
  }, [statusFilter, jumpTick]);

  useEffect(() => {
    if (!didInteract.current || typeof window === "undefined") return;
    const params = new URLSearchParams();
    if (statusFilter === "review") params.set("show", "review");
    else if (statusFilter !== "all") params.set("status", statusFilter);
    if (sponsorFilter !== "any") params.set("sponsor", sponsorFilter);
    if (sort !== "attention") params.set("sort", sort);
    if (search.trim()) params.set("q", search.trim());
    const qs = params.toString();
    const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ""}`;
    if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
      pendingWrittenSearch.current = qs;
      window.history.replaceState(null, "", nextUrl);
    }
  }, [statusFilter, sponsorFilter, sort, search]);

  // DESIGN.md "Empty states" step 3 / "Search and filter" step 6: Clear
  // filters clears the filters and the search words (not the sort). The
  // button unmounts once rows come back, so focus moves to the search box,
  // a control that stays.
  function resetFilters() {
    didInteract.current = true;
    setStatusFilter("all");
    setSponsorFilter("any");
    setSearch("");
  }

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

  function handleStatusFilter(next: StatusFilter) {
    didInteract.current = true;
    setStatusFilter(next);
  }

  function handleSponsorFilter(next: SponsorFilter) {
    didInteract.current = true;
    setSponsorFilter(next);
  }

  function handleSort(next: SortKey) {
    didInteract.current = true;
    setSort(next);
  }

  function handleSearch(next: string) {
    didInteract.current = true;
    setSearch(next);
  }

  // The clear x empties the box and leaves the cursor in it, ready to type.
  function clearSearch() {
    handleSearch("");
    searchRef.current?.focus();
  }

  const hasFilters = statusFilter !== "all" || sponsorFilter !== "any" || search.trim() !== "";

  const statusCounts = useMemo(() => {
    const counts = new Map<StatusFilter, number>();
    for (const filter of STATUS_FILTERS) {
      counts.set(filter.key, entries.filter((e) => matchesStatus(e, filter.key, reviewByVenueId)).length);
    }
    return counts;
  }, [entries, reviewByVenueId]);

  const query = search.trim().toLowerCase();
  const filtered = sortEntries(
    entries.filter(
      (e) =>
        matchesStatus(e, statusFilter, reviewByVenueId) && matchesSponsor(e, sponsorFilter) && matchesSearch(e, query),
    ),
    sort,
    reviewByVenueId,
  );

  if (entries.length === 0) {
    return (
      <div className={emptyStateClass}>
        <p>No blessing boxes yet.</p>
        <p>Add a place with the category Blessing Box and it shows up here.</p>
      </div>
    );
  }

  return (
    <div>
      <div
        role="group"
        aria-label="Filter boxes by status"
        className="mb-3 flex flex-wrap gap-2"
      >
        {STATUS_FILTERS.map((filter) => {
          const count = statusCounts.get(filter.key) ?? 0;
          const isActive = statusFilter === filter.key;
          const isDisabled = filter.key !== "all" && count === 0 && !isActive;
          return (
            <button
              key={filter.key}
              type="button"
              aria-pressed={isActive}
              disabled={isDisabled}
              onClick={() => handleStatusFilter(filter.key)}
              className={`${chipClass(isActive)} tabular-nums`}
            >
              {filter.label} ({count})
            </button>
          );
        })}
      </div>

      <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="min-w-0 flex-1 sm:max-w-xs">
          <label htmlFor="boxes-search" className={controlLabelClass}>
            Search boxes
          </label>
          <div className="relative">
            <input
              ref={searchRef}
              type="search"
              id="boxes-search"
              name="q"
              value={search}
              onChange={(e) => handleSearch(e.target.value)}
              placeholder="Name, address or sponsor"
              className={searchInputClass}
            />
            {search && (
              <button type="button" aria-label="Clear search" onClick={clearSearch} className={searchClearButtonClass}>
                <X size={20} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
        <div>
          <AdminSegmented
            name="boxes-sponsor-filter"
            legend="Sponsor"
            legendClass={controlLabelClass}
            options={SPONSOR_OPTIONS}
            value={sponsorFilter}
            onChange={(v) => handleSponsorFilter(v === "has" || v === "needs" ? v : "any")}
          />
        </div>
        <div>
          <label htmlFor="boxes-sort" className={controlLabelClass}>
            Sort
          </label>
          <select
            id="boxes-sort"
            name="sort"
            value={sort}
            onChange={(e) => handleSort(e.target.value as SortKey)}
            className={inputClass}
          >
            {SORT_OPTIONS.map((option) => (
              <option key={option.key} value={option.key}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* The same count line and Reset as Places (#992): Reset puts the
          search and every filter back, not the sort. The line is a fixed 24
          tall (h-5 in this theme) either way: Reset's 48 tap area overhangs it
          instead of pushing the list down when it appears. */}
      <div className="mb-3 flex h-5 items-center gap-x-4">
        <p
          ref={countRef}
          tabIndex={-1}
          aria-live="polite"
          className="scroll-mt-4 text-sm tabular-nums text-[var(--color-ink-500)] outline-none"
        >
          Showing {filtered.length} of {entries.length} {entries.length === 1 ? "box" : "boxes"}
        </p>
        {hasFilters && (
          <button type="button" onClick={resetFromCountLine} className={`${tapLinkClass} min-w-12 justify-center text-sm`}>
            Reset
          </button>
        )}
      </div>

      {/* Nothing matches: its own box, not a cell of the 720-wide table, so
          the message and Clear filters are never cut off on a phone. */}
      {filtered.length === 0 ? (
        <div className={emptyStateClass}>
          <p>No boxes match these filters.</p>
          <button type="button" onClick={clearFilters} className={secondaryButtonClass}>
            Clear filters
          </button>
        </div>
      ) : (
        <div className={tableWrapClass}>
          {/* The table only from 72rem, like Places (#992): on a phone it was
              800 wide in a 326 box with only the status tag in view, so below
              72rem each row stacks (BOX_ROW below). 240 for Box keeps a name
              to two lines; 160 for Sponsor holds "Needs a sponsor" on one. */}
          <table className="w-full text-left text-sm max-[72rem]:block">
            <thead className="max-[72rem]:hidden">
              <tr className={tableHeadRowClass}>
                <th scope="col" className={`${tableHeadCellClass} min-w-[240px]`}>
                  Box
                </th>
                <th scope="col" className={tableHeadCellClass}>
                  Status
                </th>
                <th scope="col" className={tableHeadCellClass}>
                  Last report
                </th>
                <th scope="col" className={`${tableHeadCellClass} min-w-[160px]`}>
                  Sponsor
                </th>
                <th scope="col" className={tableHeadCellClass}>
                  To review
                </th>
              </tr>
            </thead>
            <tbody className="max-[72rem]:block">
              {filtered.map((entry) => {
                const badge = STATUS_BADGE[entry.health.status];
                const review = reviewByVenueId[entry.venueId];
                return (
                  <tr key={entry.venueId} className={`${tableLinkRowClass} ${BOX_ROW}`} onClick={openRowLink}>
                    <td className={`${tableCellClass} text-balance max-[72rem]:basis-full max-[72rem]:p-0`}>
                      {/* Box name IS the edit link (#671, same "name = edit link"
                          change #672 made to the Places tab) — the separate
                          trailing Edit column/link is gone. A click anywhere
                          on the row opens it too (src/lib/rowLinkClick.ts). */}
                      <Link href={`/admin/venues/${entry.venueId}/edit`} data-row-link className={linkClass}>
                        {entry.name}
                      </Link>
                      <p className="text-xs text-[var(--color-ink-500)]">{entry.address}</p>
                      {entry.removedOn && (
                        <p className="text-xs font-medium text-[var(--color-clay-700)]">Removed from service</p>
                      )}
                    </td>
                    <td className={BOX_CELL}>
                      <span className={tagClass(badge.tone)}>{badge.label}</span>
                    </td>
                    <td className={`${BOX_CELL} whitespace-nowrap tabular-nums text-[var(--color-ink-700)]`}>{formatLastReport(entry)}</td>
                    {/* "Needs a sponsor" stays on one line; a list of names may wrap. */}
                    <td className={`${BOX_CELL} text-[var(--color-ink-700)] ${entry.sponsors.length === 0 ? "whitespace-nowrap" : ""}`}>
                      {formatSponsors(entry.sponsors)}
                    </td>
                    <td className={BOX_CELL}>
                      <ReviewCell summary={review} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
