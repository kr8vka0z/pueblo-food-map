"use client";

/**
 * EventsList — the body of /admin/events (#757): "All events", a table of
 * events (name, date in Pueblo time, status, edit link) under a title row
 * with Add event, the "No events yet" empty state
 * with an Add event button, and a "couldn't load" state with Retry.
 *
 * Status chips (#992), like Places and Blessing Boxes: Upcoming, Drafts,
 * Past, Archived, each with its count, any number pressed at once, Upcoming
 * plus Drafts by default. The choice lives in the address (`?show=past,archived`,
 * left out at the default) through history.replaceState, so a link or a
 * reload keeps the view; a navigation that changes the address (the Events
 * tab after pressing chips) resets the chips from it. Past and Upcoming split published and cancelled
 * events on their end time against `now`, which the server passes so the
 * server render and hydration agree.
 *
 * The server page does the read and passes `events` (null when the read
 * failed). A failed read is expected until the `events` migration reaches an
 * environment, so it is a calm in-page message, never a crash. Retry is
 * router.refresh() — it re-runs the server read; useTransition drives the
 * "Loading…" text while it does (the first load is covered by the admin
 * segment's loading.tsx). Not a layout/auth component: it holds no session.
 */

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { formatEventWhen } from "@/lib/eventTime";
import {
  chipClass,
  emptyStateClass,
  failureBoxClass,
  failureLineClass,
  linkClass,
  loadingLineClass,
  secondaryButtonClass,
  sectionTitleClass,
  tableCellClass,
  tableHeadCellClass,
  tableHeadRowClass,
  tableLinkRowClass,
  tableWrapClass,
  tagClass,
  type TagTone,
} from "@/lib/adminCardStyles";
import { ADMIN_PRIMARY_BUTTON } from "@/components/formClasses";
import type { EventListItem } from "@/lib/adminEventReads";
import type { EventStatus } from "@/lib/adminEventValidation";
import { openRowLink } from "@/lib/rowLinkClick";

interface EventsListProps {
  /** null = the read failed. */
  events: EventListItem[] | null;
  /** The server's clock (ISO), splitting Upcoming from Past. */
  now: string;
  /** The address's raw `show` value, if any. */
  initialShow?: string;
  /** Heading for the `events === null` retry panel (edit page passes singular copy). */
  errorTitle?: string;
}

const STATUS_LABEL: Record<EventStatus, string> = {
  draft: "Draft",
  published: "Published",
  cancelled: "Cancelled",
  archived: "Archived",
};

const STATUS_TONE: Record<EventStatus, TagTone> = {
  draft: "neutral",
  published: "calm",
  cancelled: "attention",
  archived: "quiet",
};

/** An event's one status tag: the list's Status column and the edit page's title row. */
export function EventStatusTag({ status }: { status: EventStatus }) {
  return <span className={tagClass(STATUS_TONE[status])}>{STATUS_LABEL[status]}</span>;
}

type EventFilter = "upcoming" | "drafts" | "past" | "archived";

const FILTERS: { key: EventFilter; label: string }[] = [
  { key: "upcoming", label: "Upcoming" },
  { key: "drafts", label: "Drafts" },
  { key: "past", label: "Past" },
  { key: "archived", label: "Archived" },
];
const DEFAULT_FILTERS: EventFilter[] = ["upcoming", "drafts"];
const isFilter = (v: string): v is EventFilter => FILTERS.some((f) => f.key === v);

function filterOf(e: EventListItem, nowMs: number): EventFilter {
  if (e.status === "archived") return "archived";
  if (e.status === "draft") return "drafts";
  return Date.parse(e.ends_at) < nowMs ? "past" : "upcoming";
}

/** `show` from the address: absent or unreadable is the default; "none" is nothing pressed. */
function parseShow(raw: string | undefined): EventFilter[] {
  if (raw === undefined) return DEFAULT_FILTERS;
  if (raw === "none") return [];
  const keys = raw.split(",").filter(isFilter);
  return keys.length > 0 ? keys : DEFAULT_FILTERS;
}

/** The address value for a choice, in chip order; null at the default. */
function showParam(on: EventFilter[]): string | null {
  const keys = FILTERS.map((f) => f.key).filter((k) => on.includes(k));
  if (keys.join() === DEFAULT_FILTERS.join()) return null;
  return keys.length === 0 ? "none" : keys.join(",");
}

export default function EventsList({ events, now, initialShow, errorTitle = "Couldn’t load events." }: EventsListProps) {
  const router = useRouter();
  const [isRetrying, startRetry] = useTransition();
  // Prefix for the per-row ids the Edit links' names point at (above the early returns: hooks rule).
  const rowId = useId();
  const [on, setOn] = useState<EventFilter[]>(() => parseShow(initialShow));
  const chipsRef = useRef<HTMLDivElement>(null);

  // Follow the live address, as AllBoxesTable does: the Events tab (plain
  // /admin/events) after pressing chips keeps this list mounted, so the chips
  // must reset from the address. Our own replaceState comes back here too and
  // parses to the same choice.
  const searchParams = useSearchParams();
  const showKey = searchParams?.get("show") ?? undefined;
  const prevShowKey = useRef(showKey);
  useEffect(() => {
    if (prevShowKey.current === showKey) return;
    prevShowKey.current = showKey;
    setOn(parseShow(showKey));
  }, [showKey]);

  function choose(next: EventFilter[]) {
    setOn(next);
    const params = new URLSearchParams(window.location.search);
    const value = showParam(next);
    if (value) params.set("show", value);
    else params.delete("show");
    const qs = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`);
  }

  if (isRetrying) {
    return (
      <p role="status" className={loadingLineClass}>
        Loading…
      </p>
    );
  }

  if (events === null) {
    return (
      <div role="alert" className={failureBoxClass}>
        <p className={`${failureLineClass} font-medium`}>{errorTitle}</p>
        <p className="mt-1 text-sm text-[var(--color-ink-500)]">Check your connection and try again.</p>
        <button type="button" onClick={() => startRetry(() => router.refresh())} className={`mt-3 ${secondaryButtonClass}`}>
          Retry
        </button>
      </div>
    );
  }

  if (events.length === 0) {
    return (
      <div className={emptyStateClass}>
        <p>No events yet.</p>
        <p>Add a one-day giveaway, a turkey drive or a pop-up distribution.</p>
        <Link href="/admin/events/new" className={ADMIN_PRIMARY_BUTTON}>
          Add event
        </Link>
      </div>
    );
  }

  const nowMs = Date.parse(now);
  const counts = new Map<EventFilter, number>(FILTERS.map((f) => [f.key, 0]));
  for (const e of events) {
    const key = filterOf(e, nowMs);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const shown = events.filter((e) => on.includes(filterOf(e, nowMs)));
  const isDefault = showParam(on) === null;

  return (
    <section aria-labelledby={`${rowId}-heading`}>
      {/* The table's title with Add event at its right, as Blessing Boxes titles
          its table; on a phone the button wraps under the title. */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h3 id={`${rowId}-heading`} className={sectionTitleClass}>
          All events
        </h3>
        <Link href="/admin/events/new" className={ADMIN_PRIMARY_BUTTON}>
          Add event
        </Link>
      </div>
      <div ref={chipsRef} role="group" aria-label="Filter events by status" className="mb-3 flex flex-wrap gap-2">
        {FILTERS.map((f) => {
          const count = counts.get(f.key) ?? 0;
          const pressed = on.includes(f.key);
          return (
            <button
              key={f.key}
              type="button"
              aria-pressed={pressed}
              disabled={count === 0 && !pressed}
              onClick={() => choose(pressed ? on.filter((k) => k !== f.key) : [...on, f.key])}
              className={`${chipClass(pressed)} tabular-nums`}
            >
              {f.label} ({count})
            </button>
          );
        })}
      </div>
      {shown.length === 0 ? (
        <div className={emptyStateClass}>
          {isDefault ? (
            <p>No upcoming events or drafts.</p>
          ) : (
            <>
              <p>No events match these filters.</p>
              {/* The button leaves with the empty box, so focus goes to the first chip. */}
              <button
                type="button"
                onClick={() => {
                  choose(DEFAULT_FILTERS);
                  chipsRef.current?.querySelector("button")?.focus();
                }}
                className={secondaryButtonClass}
              >
                Clear filters
              </button>
            </>
          )}
        </div>
      ) : (
        <div className={tableWrapClass}>
          {/* From 640 a table; the Event column's 240 minimum keeps a name to
              two lines beside the one-line date, and the table scrolls inside
              its box. 600, not 640: just above 640 the box is 634 wide, and a
              640 table scrolled it 6 px for nothing. WHY a two-line row under 640 (#992): at 360 the sticky
              name column filled the scroll box and hid Starts and Status
              behind it. Each row becomes the name, then the start and the
              tag; the column headings stay for screen readers. */}
          <table className="w-full text-left text-sm max-sm:block sm:min-w-[600px]">
            <thead className="max-sm:sr-only">
              <tr className={tableHeadRowClass}>
                <th scope="col" className={`${tableHeadCellClass} min-w-[240px]`}>
                  Event
                </th>
                <th scope="col" className={tableHeadCellClass}>Starts (Pueblo time)</th>
                <th scope="col" className={tableHeadCellClass}>Status</th>
              </tr>
            </thead>
            <tbody className="max-sm:block">
              {shown.map((e) => (
                // Name IS the edit link (matching Places and Blessing Boxes); a
                // click anywhere on the row opens it too (src/lib/rowLinkClick.ts).
                <tr
                  key={e.id}
                  className={`${tableLinkRowClass} max-sm:flex max-sm:flex-wrap max-sm:items-center max-sm:gap-x-3 max-sm:gap-y-1 max-sm:px-4 max-sm:py-3`}
                  onClick={openRowLink}
                >
                  <td className={`${tableCellClass} font-medium max-sm:basis-full max-sm:p-0`}>
                    <Link href={`/admin/events/${e.id}/edit`} data-row-link className={linkClass}>
                      {e.name}
                    </Link>
                  </td>
                  <td className={`${tableCellClass} whitespace-nowrap tabular-nums text-[var(--color-ink-700)] max-sm:p-0`}>
                    {formatEventWhen(e.starts_at)}
                  </td>
                  <td className={`${tableCellClass} max-sm:p-0`}>
                    <EventStatusTag status={e.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
