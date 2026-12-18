"use client";

/**
 * ReviewQueue — the Places tab's one-screen review list (#992 slice B),
 * shown by VenueListView while the "To review" chip is on. One group per
 * place, one row per pending item, each with its decision buttons, so a run
 * of approvals never leaves the page.
 *
 * Decisions go through useReviewOutbox (src/lib/useReviewOutbox.ts): the row
 * turns into a one-line stub with Undo at once, and the outbox sends the
 * batch a few seconds later. A row decided during this visit stays as a
 * stub after router.refresh() drops it from the props (the "decided"
 * snapshots below), until the admin leaves review mode.
 *
 * A tap anywhere else on a row opens its full detail in place
 * (ProposalDetails / SubmissionDetails, the same blocks the edit page's
 * cards show). Ticked rows get a bottom bar for Approve or Reject together.
 * J/K or the arrows, A, R, U and X work while focus is inside the queue.
 */

import { Fragment, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, ChevronDown } from "lucide-react";
import AdminRowMenu from "@/components/AdminRowMenu";
import { AdminRejectStep, useAdminStep } from "@/components/AdminConfirm";
import { LANE_BADGE, ProposalDetails, SOURCE_BADGE, formatFieldValue } from "@/components/ProposalCard";
import { SubmissionDetails, summarizeSubmissionForRow } from "@/components/SubmissionCard";
import { summarizeProposalForRow } from "@/components/VenueListView";
import { checkboxClass, checkboxRowClass } from "@/components/formClasses";
import {
  cardNameClass,
  dangerButtonClass,
  emptyStateClass,
  failureLineClass,
  focusRingClass,
  keepTogetherClass,
  linkClass,
  primaryButtonClass,
  secondaryButtonClass,
  sectionTitleClass,
  tagClass,
  tapLinkClass,
  type TagTone,
} from "@/lib/adminCardStyles";
import { renameMetaOf, reviewableDiffFields, reviewLaneOf, type ProposalSourceValue, type ProposedDiff } from "@/lib/adminProposals";
import { toVenueLookup } from "@/lib/adminVenueLookup";
import { fieldLabel } from "@/lib/fieldLabels";
import { reviewItemKey, type ReviewItem } from "@/lib/publicSubmissions";
import { useReviewOutbox, type BatchAction, type OutboxEntry, type OutboxState } from "@/lib/useReviewOutbox";
import type { AdminVenueRow } from "@/types/venue";

export interface ReviewGroup {
  /** The venue id, or the item key for a brand-new suggestion. */
  key: string;
  name: string;
  address: string;
  /** Where the place's name links (its edit page, or the prefilled new-place form). */
  href: string;
  /** Undefined for a brand-new suggestion: there is no venue row yet. */
  venue?: AdminVenueRow;
  items: ReviewItem[];
}

interface ReviewQueueProps {
  groups: ReviewGroup[];
  /** A search, category, source or lane filter is on (empty then reads "no match", not "nothing to review"). */
  hasFilters: boolean;
  /** The page's own search and filter test, so a decided row kept as a stub hides like a live one would. */
  matches: (group: ReviewGroup, item: ReviewItem) => boolean;
  /** Arrived with ?show=review: scroll the queue's heading to the top once. */
  scrollOnArrival?: boolean;
  onClearFilters: () => void;
  onShowAll: () => void;
}

type Primary =
  | { type: "decide"; label: string; done: string; action: BatchAction; danger?: boolean }
  | { type: "link"; label: string; href: string };

interface RowModel {
  key: string;
  item: ReviewItem;
  /** One short line naming the change, also used in the buttons' screen reader names. */
  summary: string;
  primary: Primary | null;
  reject: BatchAction;
  menu: { label: string; href?: string; withReason?: true }[];
}

interface QueueRowData {
  group: ReviewGroup;
  model: RowModel;
}

/** A row decided this visit, kept so it still shows after a refresh drops it. */
interface Decided {
  key: string;
  group: ReviewGroup;
  item: ReviewItem;
  groupPos: number;
  itemPos: number;
}

const PUBLIC_TAG: { label: string; tone: TagTone } = { label: "Public", tone: "attention" };
/**
 * The listing an approval also links to this place (applyApprovedProposal
 * records meta.match as an alias), or null when approving links nothing.
 */
function linkedListingOf(diff: ProposedDiff): string | null {
  const list = diff.meta?.benefit_list as { field?: unknown; finding?: unknown } | undefined;
  if (list?.finding === "maybe_listed") return `${list.field === "accepts_wic" ? "WIC" : "SNAP"} list record`;
  return diff.meta?.match ? "Care and Share listing" : null;
}

/** The row's buttons and menu, per the spec's table (#992). */
function modelOf(item: ReviewItem, group: ReviewGroup): RowModel {
  const key = reviewItemKey(item);
  const editPlace = group.venue ? { label: "Edit place", href: `/admin/venues/${group.venue.id}/edit` } : null;
  const withReason = { label: "Reject with a reason", withReason: true as const };
  const menu = (...items: (RowModel["menu"][number] | null)[]) => items.filter((i) => i !== null);

  if (item.kind === "proposal") {
    const p = item.proposal;
    const id = p.row.id;
    const base = { key, item, summary: summarizeProposalForRow(p), reject: { kind: "proposal", id, action: "reject" } as const };
    const approve = (label: string, done: string, danger?: boolean): Primary => ({
      type: "decide",
      label,
      done,
      danger,
      action: { kind: "proposal", id, action: "approve" },
    });
    if (p.parseError) return { ...base, primary: null, menu: [] };
    // Fix link opens the edit page: the edit form owns turning a venue row
    // back into a valid PATCH body (box fields, hours), see the PR's notes.
    if (p.row.source === "link_health") {
      return { ...base, primary: { type: "link", label: "Fix link", href: `/admin/venues/${p.row.target_venue_id}/edit?proposal=${id}` }, menu: [] };
    }
    if (p.row.change_type === "remove") return { ...base, primary: approve("Archive", "Archived", true), menu: menu(editPlace, withReason) };
    if (p.row.change_type === "add") {
      // Same test as ProposalCard's isRestore: an add aimed at an archived row.
      if (group.venue?.status === "archived") {
        return { ...base, summary: "Listed again: put it back on the map", primary: approve("Restore", "Restored"), menu: menu(editPlace, withReason) };
      }
      return {
        ...base,
        primary: approve("Add as draft", "Added as draft"),
        menu: menu({ label: "Edit first", href: `/admin/venues/new?proposal=${id}` }, withReason),
      };
    }
    if (renameMetaOf(p.diff) || reviewableDiffFields(p.diff).length > 0) {
      return { ...base, primary: approve(renameMetaOf(p.diff) ? "Approve rename" : "Approve", "Approved"), menu: menu(editPlace, withReason) };
    }
    // No field to change: approving only stamps the check date (and links a
    // listing when the card asks "same place?"). With no date either the
    // server refuses it (nothing_to_apply), so Reject is the only answer.
    if (!p.diff.fields_changed.includes("last_verified")) return { ...base, primary: null, menu: menu(editPlace, withReason) };
    const yes = linkedListingOf(p.diff) ? approve("Same place", "Linked") : approve("Mark checked", "Marked checked");
    return { ...base, primary: yes, menu: menu(editPlace, withReason) };
  }

  const s = item.submission;
  const base = { key, item, reject: { kind: "submission", id: s.id, action: "reject" } as const };
  if (s.parseError) return { ...base, summary: summarizeSubmissionForRow(s), primary: null, menu: [] };
  if (s.kind === "new_venue") {
    return {
      ...base,
      summary: "Suggested new place",
      primary: { type: "link", label: "Open form", href: `/admin/venues/new?submission=${s.id}` },
      // No menu: it would hold one item, and the row menu is for two or more (DESIGN.md).
      menu: [],
    };
  }
  return {
    ...base,
    summary: `Public report ${summarizeSubmissionForRow(s)}`,
    primary: { type: "decide", label: "Done", done: "Marked done", action: { kind: "submission", id: s.id, action: "done" } },
    menu: menu(editPlace, withReason),
  };
}

function tagsOf(item: ReviewItem): { label: string; tone: TagTone }[] {
  if (item.kind === "submission") return [PUBLIC_TAG];
  const p = item.proposal;
  const source = SOURCE_BADGE[p.row.source as ProposalSourceValue] ?? { label: p.row.source, tone: "quiet" };
  return [source, LANE_BADGE[reviewLaneOf(p.row, p.parseError ? null : p.diff)]];
}

function doneLabel(model: RowModel, action: BatchAction): string {
  if (action.action === "reject") return "Rejected";
  return model.primary?.type === "decide" ? model.primary.done : "Done";
}

/**
 * Puts rows decided this visit back where they were once the refreshed props
 * no longer hold them, if they still pass the current search and filters.
 * Only rows still in the outbox: an undone row is live again.
 */
function withDecided(
  groups: ReviewGroup[],
  decided: Decided[],
  entries: OutboxState,
  matches: ReviewQueueProps["matches"],
): ReviewGroup[] {
  const out = groups.map((g) => ({ ...g, items: [...g.items] }));
  const present = new Set(out.flatMap((g) => g.items.map(reviewItemKey)));
  const missing = decided
    .filter((d) => entries[d.key] && !present.has(d.key) && matches(d.group, d.item))
    .sort((a, b) => a.groupPos - b.groupPos || a.itemPos - b.itemPos);
  for (const d of missing) {
    let g = out.find((x) => x.key === d.group.key);
    if (!g) {
      g = { ...d.group, items: [] };
      out.splice(Math.min(d.groupPos, out.length), 0, g);
    }
    g.items.splice(Math.min(d.itemPos, g.items.length), 0, d.item);
  }
  return out;
}

const Old = ({ children }: { children: ReactNode }) => <span className="text-[var(--color-ink-500)]">{children}</span>;
const New = ({ children }: { children: ReactNode }) => <span className="font-medium text-[var(--color-ink-900)]">{children}</span>;
const Arrow = () => (
  <>
    {" "}
    <span aria-hidden="true">→</span>
    <span className="sr-only">to</span>{" "}
  </>
);

/** "Mon: 9am – 5pm, 6pm – 8pm · Tue: …" (formatFieldValue's hours) as day → slots. */
function dayMap(text: string): Map<string, string> {
  const map = new Map<string, string>();
  if (text === "(empty)") return map;
  for (const piece of text.split(" · ")) {
    const at = piece.indexOf(": ");
    if (at > 0) map.set(piece.slice(0, at), piece.slice(at + 2));
  }
  return map;
}

// Each time range stays on one line; a day's line breaks only between ranges.
function Slots({ text }: { text: string }) {
  return text.split(", ").map((slot, i) => (
    <Fragment key={i}>
      {i > 0 && ", "}
      <span className="whitespace-nowrap">{slot}</span>
    </Fragment>
  ));
}

function FieldChange({ field, before, after }: { field: string; before: unknown; after: unknown }) {
  const oldText = formatFieldValue(field, before);
  const newText = formatFieldValue(field, after);
  if (field === "hours_weekly") {
    const o = dayMap(oldText);
    const n = dayMap(newText);
    const days = [...new Set([...o.keys(), ...n.keys()])].filter((d) => o.get(d) !== n.get(d));
    return (
      <span className="block">
        {fieldLabel(field)}:
        {days.map((d) => (
          <span key={d} className="block">
            {d}:{" "}
            <Old>
              <Slots text={o.get(d) ?? "(empty)"} />
            </Old>
            <Arrow />
            <New>
              <Slots text={n.get(d) ?? "(empty)"} />
            </New>
          </span>
        ))}
      </span>
    );
  }
  return (
    <span className="block">
      {fieldLabel(field)}:{" "}
      <span className={keepTogetherClass}>
        <Old>{oldText}</Old>
      </span>
      <Arrow />
      <span className={keepTogetherClass}>
        <New>{newText}</New>
      </span>
    </span>
  );
}

/** The change at a glance: up to three changed fields, else the one-line summary (and a report's own words). */
function Glance({ model }: { model: RowModel }) {
  const { item } = model;
  if (item.kind === "proposal" && !item.proposal.parseError) {
    const { row, diff } = item.proposal;
    const fields = row.source !== "link_health" && row.change_type === "update" ? reviewableDiffFields(diff) : [];
    if (fields.length > 0) {
      const before = (diff.before ?? {}) as Record<string, unknown>;
      const after = (diff.after ?? {}) as Record<string, unknown>;
      return (
        <>
          {renameMetaOf(diff) && <span className="block">{model.summary}</span>}
          {fields.slice(0, 3).map((f) => (
            <FieldChange key={f} field={f} before={before[f]} after={after[f]} />
          ))}
          {fields.length > 3 && <span className="block text-[var(--color-ink-500)]">and {fields.length - 3} more</span>}
          {!renameMetaOf(diff) && linkedListingOf(diff) && <span className="block">Approving also links the {linkedListingOf(diff)}</span>}
        </>
      );
    }
  }
  if (item.kind === "submission" && !item.submission.parseError && item.submission.kind === "closure") {
    return (
      <>
        <span className="block font-medium">{summarizeSubmissionForRow(item.submission)}</span>
        <span className="mt-0.5 line-clamp-3 block whitespace-pre-line">{item.submission.payload.description}</span>
      </>
    );
  }
  return <span className="block">{model.summary}</span>;
}

function Details({ item, venue }: { item: ReviewItem; venue?: AdminVenueRow }) {
  return item.kind === "proposal" ? (
    <ProposalDetails proposal={item.proposal} venue={venue ? toVenueLookup(venue) : undefined} hidePlace />
  ) : (
    <SubmissionDetails submission={item.submission} hidePlace />
  );
}

/** The visible words, plus the full name for screen readers ("Approve new phone number for Eastside Pantry"). */
function Named({ shown, full }: { shown: string; full: string }) {
  return (
    <>
      <span aria-hidden="true">{shown}</span>
      <span className="sr-only">{full}</span>
    </>
  );
}

/**
 * Leaves the queue for `href` only after the outbox has sent everything and
 * heard back. WHY: a link fetches the next page before the queue unmounts,
 * so an edit form would load the place as it was before an approval and
 * could save the old value over it.
 */
type LeaveTo = (href: string, e?: MouseEvent<HTMLAnchorElement>) => void;

interface QueueRowProps {
  row: QueueRowData;
  nameId: string;
  entry: OutboxEntry | undefined;
  ticked: boolean;
  open: boolean;
  onTick: (key: string) => void;
  onToggle: (key: string) => void;
  onDecide: (row: QueueRowData, action: BatchAction) => void;
  onUndo: (key: string) => void;
  onLeave: LeaveTo;
  menuBottomEdge: () => number;
}

function QueueRow({ row, nameId, entry, ticked, open, onTick, onToggle, onDecide, onUndo, onLeave, menuBottomEdge }: QueueRowProps) {
  const { model, group } = row;
  const [reason, setReason] = useState("");
  const { open: stepOpen, openStep, closeStep, triggerRef, fieldRef } = useAdminStep({ busy: false, onCancel: cancelStep });
  const detailsId = useId();
  // Screen reader end of every button's name: "Approve: New phone number for Eastside Pantry".
  // Joined with a colon, not lowercased, so SNAP and WIC keep their capitals.
  const what = `${model.summary} for ${group.name}`;

  function cancelStep() {
    setReason("");
    closeStep();
  }

  if (entry && entry.status !== "failed") {
    const done = doneLabel(model, entry.action);
    return (
      <li
        data-row-key={model.key}
        tabIndex={-1}
        // One height with or without Undo (its 48 tap area fits inside), so the rows below never jump at the send.
        className={`flex min-h-14 items-center gap-2 border-t border-[var(--color-bone-200)] text-sm text-[var(--color-ink-700)] first:border-t-0 ${focusRingClass}`}
      >
        <Check size={18} aria-hidden="true" className="shrink-0 text-[var(--color-sage-700)]" />
        {/* What was decided, one line, cut with an ellipsis; the full words are in the hidden name. */}
        <span aria-hidden="true" className="min-w-0 truncate">
          <span>{done}</span>
          <span className="text-[var(--color-ink-500)]"> · {model.summary}</span>
        </span>
        <span className="sr-only">{`${done}: ${what}`}</span>
        {entry.status === "queued" && (
          <>
            <span aria-hidden="true" className="text-[var(--color-ink-400)]">
              ·
            </span>
            <button type="button" onClick={() => onUndo(model.key)} className={`shrink-0 ${tapLinkClass}`}>
              <Named shown="Undo" full={`Undo ${done.toLowerCase()}: ${what}`} />
            </button>
          </>
        )}
      </li>
    );
  }

  const { primary } = model;
  const cols = primary
    ? model.menu.length > 0
      ? "grid-cols-[1fr_auto_auto]"
      : "grid-cols-[1fr_auto]"
    : model.menu.length > 0
      ? "grid-cols-[1fr_auto]"
      : "grid-cols-1";

  // Whole-row taps (owner's ruling): a tap anywhere that is not a control opens or closes the detail.
  function onRowClick(e: MouseEvent<HTMLLIElement>) {
    if ((e.target as Element).closest("a, button, input, label, textarea, select, [role=menu], [data-no-toggle]")) return;
    if (window.getSelection()?.toString()) return;
    onToggle(model.key);
  }

  function confirmReject() {
    const r = reason.trim();
    cancelStep();
    onDecide(row, r ? { ...model.reject, reason: r } : model.reject);
  }

  return (
    <li
      data-row-key={model.key}
      onClick={onRowClick}
      className="cursor-pointer border-t border-[var(--color-bone-200)] py-3 first:border-t-0"
    >
      <div className="flex flex-wrap items-start gap-2 sm:flex-nowrap">
        {/* -ml-3.5 puts the drawn box, not its 48 tap area, on the card's text edge. */}
        <label className="-my-1 -ml-3.5 flex size-12 shrink-0 cursor-pointer touch-manipulation items-center justify-center rounded-[var(--radius-md)] transition-colors duration-150 hover:bg-[var(--color-sage-100)]">
          <input type="checkbox" checked={ticked} onChange={() => onTick(model.key)} className={checkboxClass} />
          <span className="sr-only">{`Select: ${what}`}</span>
        </label>
        <button
          type="button"
          data-row-focus
          aria-expanded={open}
          aria-controls={detailsId}
          onClick={() => onToggle(model.key)}
          className={`min-w-0 flex-1 basis-[calc(100%-42px)] rounded-[var(--radius-sm)] text-left text-sm text-[var(--color-ink-700)] transition-colors duration-150 hover:bg-[var(--color-sage-100)] sm:basis-auto ${focusRingClass}`}
        >
          <span className="flex flex-wrap gap-1.5">
            {tagsOf(model.item).map((t) => (
              <span key={t.label} className={tagClass(t.tone)}>
                {t.label}
              </span>
            ))}
          </span>
          <span className="mt-1.5 block">
            <Glance model={model} />
          </span>
        </button>
        {/* Hidden, not removed, while the reason step is open: it opens in place of the buttons, and Cancel hands focus back to Reject. */}
        <div hidden={stepOpen} className={`grid w-full gap-2 ${cols} sm:flex sm:w-auto sm:shrink-0 sm:items-start`}>
          {primary?.type === "decide" && (
            <button
              type="button"
              data-primary
              onClick={() => onDecide(row, primary.action)}
              className={`${primary.danger ? dangerButtonClass : primaryButtonClass} whitespace-nowrap`}
            >
              <Named shown={primary.label} full={`${primary.label}: ${what}`} />
            </button>
          )}
          {primary?.type === "link" && (
            <Link href={primary.href} data-primary onClick={(e) => onLeave(primary.href, e)} className={`${primaryButtonClass} whitespace-nowrap`}>
              <Named shown={primary.label} full={`${primary.label}: ${what}`} />
            </Link>
          )}
          <button ref={triggerRef} type="button" data-reject onClick={() => onDecide(row, model.reject)} className={secondaryButtonClass}>
            <Named shown="Reject" full={`Reject: ${what}`} />
          </button>
          {model.menu.length > 0 && (
            <AdminRowMenu
              labelledBy={nameId}
              bottomEdge={menuBottomEdge}
              items={model.menu.map((m) =>
                m.href
                  ? { label: m.label, onSelect: () => onLeave(m.href!) }
                  : { label: m.label, onSelect: openStep, danger: true },
              )}
            />
          )}
        </div>
      </div>
      {entry?.status === "failed" && (
        <p role="alert" className={`mt-2 ${failureLineClass}`}>
          {entry.message}
        </p>
      )}
      {stepOpen && (
        <div data-no-toggle className="cursor-auto">
          <AdminRejectStep
            id={`${detailsId}-reason`}
            fieldRef={fieldRef}
            reason={reason}
            onReason={setReason}
            busy={false}
            confirmLabel="Confirm reject"
            busyLabel="Rejecting…"
            onCancel={cancelStep}
            onConfirm={confirmReject}
          />
        </div>
      )}
      <div id={detailsId} data-no-toggle hidden={!open} className="cursor-auto">
        {open && <Details item={model.item} venue={group.venue} />}
      </div>
    </li>
  );
}

const SHORTCUTS: [string, string][] = [
  ["J or Down arrow", "next row"],
  ["K or Up arrow", "previous row"],
  ["A", "the row’s main button (Approve, Archive, Done…)"],
  ["R", "reject"],
  ["U", "undo the latest decision not sent yet"],
  ["X", "tick or untick the row"],
  ["Enter or Space", "open or close the details"],
];

export default function ReviewQueue({ groups, hasFilters, matches, scrollOnArrival = false, onClearFilters, onShowAll }: ReviewQueueProps) {
  const router = useRouter();
  const { entries, decide, undo, undoLatest, settle } = useReviewOutbox(() => router.refresh());
  const leaveTo: LeaveTo = (href, e) => {
    // A new tab or window keeps this page and its outbox alive: leave those to the browser.
    if (e && (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0)) return;
    e?.preventDefault();
    void settle().then(() => router.push(href));
  };
  const [decided, setDecided] = useState<Decided[]>([]);
  const [ticked, setTicked] = useState<Set<string>>(() => new Set());
  const [openOverride, setOpenOverride] = useState<Record<string, boolean>>({});
  const [said, setSaid] = useState("");
  const [skipped, setSkipped] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Where focus goes after the next render: a row key, or "heading".
  const focusAfter = useRef<string | null>(null);
  // Viewport top of the decided row's buttons, so the next row's land there (no thumb travel).
  const buttonsTop = useRef<number | null>(null);
  const barRef = useRef<HTMLElement>(null);
  const headingId = useId();
  const groupIdBase = useId();

  const shown = useMemo(() => withDecided(groups, decided, entries, matches), [groups, decided, entries, matches]);
  const grouped = useMemo<QueueRowData[][]>(
    () => shown.map((group) => group.items.map((item) => ({ group, model: modelOf(item, group) }))),
    [shown],
  );
  const rows = useMemo(() => grouped.flat(), [grouped]);
  const undecided = (key: string) => !entries[key] || entries[key].status === "failed";
  // Only ticks the bar can still act on: shown (not hidden by a search or a
  // refresh) and not yet decided.
  const tickedShown = rows.filter((r) => ticked.has(r.model.key) && undecided(r.model.key)).length;

  useEffect(() => {
    // Instant on purpose: an arrival jump, never an animation.
    if (scrollOnArrival) headingRef.current?.scrollIntoView?.({ block: "start" });
    // Once, on arrival only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const target = focusAfter.current;
    if (!target) return;
    focusAfter.current = null;
    if (target === "heading") {
      headingRef.current?.focus();
      return;
    }
    const li = listRef.current?.querySelector<HTMLElement>(`[data-row-key="${target}"]`);
    const button = li?.querySelector<HTMLElement>("[data-primary], [data-reject]");
    const was = buttonsTop.current;
    buttonsTop.current = null;
    if (button && was !== null) {
      const shift = button.getBoundingClientRect().top - was;
      if (shift !== 0) window.scrollBy(0, shift);
    }
    (button ?? li)?.focus({ preventScroll: was !== null });
  });

  const buttonsTopOf = (key: string) =>
    listRef.current?.querySelector(`[data-row-key="${key}"]`)?.querySelector("[data-primary], [data-reject]")?.getBoundingClientRect().top ?? null;

  function remember(keys: Set<string>) {
    const add: Decided[] = [];
    shown.forEach((group, groupPos) =>
      group.items.forEach((item, itemPos) => {
        const key = reviewItemKey(item);
        if (keys.has(key)) add.push({ key, group, item, groupPos, itemPos });
      }),
    );
    setDecided((d) => [...d.filter((x) => !keys.has(x.key)), ...add]);
    // A decided row closes; if it fails it comes back open (see isOpen).
    setOpenOverride((o) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.has(k))));
  }

  function onDecide(row: QueueRowData, action: BatchAction) {
    const key = row.model.key;
    // Measured before the row shrinks to a stub.
    const top = buttonsTopOf(key);
    remember(new Set([key]));
    decide(action);
    setSaid(`${doneLabel(row.model, action)}: ${row.model.summary} for ${row.group.name}.`);
    const at = rows.indexOf(row);
    const next = [...rows.slice(at + 1), ...rows.slice(0, at)].find((r) => r.model.key !== key && undecided(r.model.key));
    focusAfter.current = next ? next.model.key : "heading";
    buttonsTop.current = next ? top : null;
  }

  // Names the row, so two undos in a row are both announced (same text is read once).
  const undoneText = (key: string) => {
    const row = rows.find((r) => r.model.key === key);
    return row ? `Undone: ${row.model.summary} for ${row.group.name}.` : "Undone.";
  };

  function onUndo(key: string) {
    undo(key);
    focusAfter.current = key;
    setSaid(undoneText(key));
  }

  function bulk(kind: "approve" | "reject") {
    const picked = rows.filter((r) => ticked.has(r.model.key) && undecided(r.model.key));
    const actions = picked.flatMap((r) => {
      if (kind === "reject") return [{ key: r.model.key, action: r.model.reject }];
      const p = r.model.primary;
      // Archive takes a place off the public map: never from a button that reads Approve.
      return p?.type === "decide" && !p.danger ? [{ key: r.model.key, action: p.action }] : [];
    });
    remember(new Set(actions.map((a) => a.key)));
    for (const a of actions) decide(a.action);
    const skip = picked.length - actions.length;
    setSkipped(skip);
    setSaid(`${actions.length} ${kind === "approve" ? "approved" : "rejected"}${skip > 0 ? `, ${skip} skipped` : ""}.`);
  }

  // The three-dot menu opens upward when it would run under the bulk bar or off the screen.
  const menuBottomEdge = () => barRef.current?.getBoundingClientRect().top ?? window.innerHeight;

  function toggleTick(key: string) {
    // The skipped note is about the last bar action; a new pick starts fresh.
    setSkipped(0);
    setTicked((t) => {
      const next = new Set(t);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }

  const tickable = rows.filter((r) => undecided(r.model.key)).map((r) => r.model.key);
  const allTicked = tickable.length > 0 && tickable.every((k) => ticked.has(k));
  function toggleAll() {
    setTicked((t) => {
      const next = new Set(t);
      for (const k of tickable) {
        if (allTicked) next.delete(k);
        else next.add(k);
      }
      return next;
    });
  }

  function clearTicks() {
    setTicked(new Set());
    setSkipped(0);
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const target = e.target as HTMLElement;
    if (target.closest("textarea, select, [role=menu], [contenteditable]")) return;
    if (target instanceof HTMLInputElement && target.type !== "checkbox") return;
    const rowEls = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-row-key]") ?? [])];
    const li = target.closest<HTMLElement>("[data-row-key]");
    const at = li ? rowEls.indexOf(li) : -1;
    const focusRow = (el: HTMLElement | undefined) => el && (el.querySelector<HTMLElement>("[data-row-focus]") ?? el).focus();
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const isArrow = key === "ArrowDown" || key === "ArrowUp";
    // The three-dot button opens its menu on the arrows; leave them to it.
    if (isArrow && target.hasAttribute("aria-haspopup")) return;
    if (key === "j" || key === "ArrowDown") focusRow(rowEls[Math.min(at + 1, rowEls.length - 1)]);
    else if (key === "k" || key === "ArrowUp") focusRow(rowEls[Math.max(at - 1, 0)]);
    else if (key === "u") {
      const undone = undoLatest();
      if (undone) {
        focusAfter.current = undone;
        setSaid(undoneText(undone));
      }
    } else if (li && key === "a") li.querySelector<HTMLElement>("[data-primary]")?.click();
    else if (li && key === "r") li.querySelector<HTMLElement>("[data-reject]")?.click();
    else if (li && key === "x") li.querySelector<HTMLElement>("input[type=checkbox]")?.click();
    else return;
    e.preventDefault();
  }

  const liveRegion = (
    <p aria-live="polite" className="sr-only">
      {said}
    </p>
  );

  if (shown.length === 0) {
    return (
      <div className={emptyStateClass}>
        {hasFilters ? (
          <>
            <p>No places match your search or filters.</p>
            <button type="button" onClick={onClearFilters} className={secondaryButtonClass}>
              Clear filters
            </button>
          </>
        ) : (
          <>
            <p>Nothing to review.</p>
            <button type="button" onClick={onShowAll} className={secondaryButtonClass}>
              All places
            </button>
          </>
        )}
        {liveRegion}
      </div>
    );
  }

  return (
    // The keyboard helpers listen on the queue only, so typing in the search box never triggers them.
    // max-w-4xl keeps the buttons near the words they act on, on a wide screen.
    <div ref={listRef} onKeyDown={onKeyDown} className={`max-w-4xl ${tickedShown > 0 ? "pb-32 sm:pb-24" : ""}`}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 ref={headingRef} id={headingId} tabIndex={-1} className={`${sectionTitleClass} scroll-mt-4 outline-none`}>
          To review
        </h3>
        <label className={checkboxRowClass}>
          <input type="checkbox" checked={allTicked} onChange={toggleAll} disabled={tickable.length === 0} className={checkboxClass} />
          Select all
        </label>
      </div>
      <ul aria-labelledby={headingId} className="flex flex-col gap-3">
        {shown.map((group, gi) => {
          const nameId = `${groupIdBase}-${gi}`;
          return (
            <li
              key={group.key}
              // content-visibility keeps a long queue cheap like the table's rows; it clips,
              // so it is switched off while a row's three-dot menu is open inside.
              className={
                "elevation-1 rounded-[var(--radius-lg)] border border-[var(--color-bone-200)] bg-white " +
                "[content-visibility:auto] [contain-intrinsic-size:auto_160px] has-[[role=menu]]:[content-visibility:visible]"
              }
            >
              <div className="px-4 pt-3">
                <h4 id={nameId} className={cardNameClass}>
                  <Link href={group.href} onClick={(e) => leaveTo(group.href, e)} className={linkClass}>
                    {group.name}
                  </Link>
                </h4>
                {group.address && <p className="text-sm text-[var(--color-ink-500)]">{group.address}</p>}
              </div>
              <ul className="px-4 pb-1">
                {grouped[gi].map((r) => (
                  <QueueRow
                    key={r.model.key}
                    row={r}
                    nameId={nameId}
                    entry={entries[r.model.key]}
                    ticked={ticked.has(r.model.key)}
                    open={openOverride[r.model.key] ?? entries[r.model.key]?.status === "failed"}
                    onTick={toggleTick}
                    onToggle={(key) =>
                      setOpenOverride((o) => ({ ...o, [key]: !(o[key] ?? entries[key]?.status === "failed") }))
                    }
                    onDecide={onDecide}
                    onUndo={onUndo}
                    onLeave={leaveTo}
                    menuBottomEdge={menuBottomEdge}
                  />
                ))}
              </ul>
            </li>
          );
        })}
      </ul>

      <details className="group mt-3 hidden text-sm text-[var(--color-ink-500)] sm:block">
        <summary
          className={`-mx-2 inline-flex min-h-12 cursor-pointer list-none items-center gap-1.5 rounded-[var(--radius-sm)] px-2 transition-colors duration-150 hover:bg-[var(--color-sage-100)] [&::-webkit-details-marker]:hidden ${focusRingClass}`}
        >
          Keyboard shortcuts
          <ChevronDown size={18} aria-hidden="true" className="shrink-0 transition-transform duration-150 group-open:rotate-180" />
        </summary>
        <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          {SHORTCUTS.map(([keys, what]) => (
            <Fragment key={keys}>
              <dt className="font-medium text-[var(--color-ink-700)]">{keys}</dt>
              <dd>{what}</dd>
            </Fragment>
          ))}
        </dl>
      </details>

      {liveRegion}

      {tickedShown > 0 && (
        <section
          ref={barRef}
          aria-label="Selected items"
          className={
            "elevation-2 fixed inset-x-0 bottom-0 z-30 border-t border-[var(--color-bone-200)] bg-white px-4 pt-3 sm:px-6 " +
            "pb-[max(12px,env(safe-area-inset-bottom))]"
          }
        >
          <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-2 sm:flex-row sm:items-center">
            <p className="text-sm text-[var(--color-ink-700)] sm:mr-auto">
              <span className="font-medium tabular-nums">{tickedShown} selected</span>
              {skipped > 0 && (
                <span className="text-[var(--color-ink-500)]"> · {skipped} skipped: archive or open those one at a time</span>
              )}
            </p>
            <div className="grid grid-cols-3 gap-2 sm:flex">
              <button type="button" onClick={() => bulk("approve")} className={primaryButtonClass}>
                Approve
              </button>
              <button type="button" onClick={() => bulk("reject")} className={secondaryButtonClass}>
                Reject
              </button>
              <button type="button" onClick={clearTicks} className={secondaryButtonClass}>
                Clear
              </button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
