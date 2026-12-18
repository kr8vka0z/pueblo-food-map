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
import { Check } from "lucide-react";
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
  linkClass,
  primaryButtonClass,
  secondaryButtonClass,
  sectionTitleClass,
  tagClass,
  tapLinkClass,
  type TagTone,
} from "@/lib/adminCardStyles";
import { renameMetaOf, reviewableDiffFields, reviewLaneOf, type ProposalSourceValue } from "@/lib/adminProposals";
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

// The batch route caps a reason at 1000 characters too; trimming here keeps
// 100 reasons inside a keepalive request.
const REASON_MAX = 1000;
const PUBLIC_TAG: { label: string; tone: TagTone } = { label: "Public", tone: "attention" };
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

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
      if (group.venue?.status === "archived") return { ...base, primary: approve("Restore", "Restored"), menu: menu(editPlace, withReason) };
      return {
        ...base,
        primary: approve("Add as draft", "Added as draft"),
        menu: menu({ label: "Edit first", href: `/admin/venues/new?proposal=${id}` }, withReason),
      };
    }
    return { ...base, primary: approve(renameMetaOf(p.diff) ? "Approve rename" : "Approve", "Approved"), menu: menu(editPlace, withReason) };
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
 * no longer hold them. Only rows still in the outbox: an undone row is live
 * again, so search and filters decide whether it shows.
 */
function withDecided(groups: ReviewGroup[], decided: Decided[], entries: OutboxState): ReviewGroup[] {
  const out = groups.map((g) => ({ ...g, items: [...g.items] }));
  const present = new Set(out.flatMap((g) => g.items.map(reviewItemKey)));
  const missing = decided.filter((d) => entries[d.key] && !present.has(d.key)).sort((a, b) => a.groupPos - b.groupPos || a.itemPos - b.itemPos);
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
    <span className="block [overflow-wrap:anywhere]">
      {fieldLabel(field)}: <Old>{oldText}</Old>
      <Arrow />
      <New>{newText}</New>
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
    <ProposalDetails proposal={item.proposal} venue={venue ? toVenueLookup(venue) : undefined} />
  ) : (
    <SubmissionDetails submission={item.submission} />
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
}

function QueueRow({ row, nameId, entry, ticked, open, onTick, onToggle, onDecide, onUndo }: QueueRowProps) {
  const router = useRouter();
  const { model, group } = row;
  const [reason, setReason] = useState("");
  const { open: stepOpen, openStep, closeStep, triggerRef, fieldRef } = useAdminStep({ busy: false, onCancel: cancelStep });
  const detailsId = useId();
  // Screen reader end of every button's name: "Approve new phone number for Eastside Pantry".
  const what = `${lowerFirst(model.summary)} for ${group.name}`;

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
        className={`flex min-h-12 items-center gap-2 border-t border-[var(--color-bone-200)] py-1 text-sm text-[var(--color-ink-700)] first:border-t-0 ${focusRingClass}`}
      >
        <Check size={18} aria-hidden="true" className="shrink-0 text-[var(--color-sage-700)]" />
        <span>
          <Named shown={done} full={`${done} ${what}`} />
        </span>
        {entry.status === "queued" && (
          <>
            <span aria-hidden="true" className="text-[var(--color-ink-400)]">
              ·
            </span>
            <button type="button" onClick={() => onUndo(model.key)} className={tapLinkClass}>
              <Named shown="Undo" full={`Undo: ${lowerFirst(done)} ${what}`} />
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
    const r = reason.trim().slice(0, REASON_MAX);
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
        <label className="-my-1 flex size-12 shrink-0 cursor-pointer touch-manipulation items-center justify-center rounded-[var(--radius-md)] transition-colors duration-150 hover:bg-[var(--color-sage-100)]">
          <input type="checkbox" checked={ticked} onChange={() => onTick(model.key)} className={checkboxClass} />
          <span className="sr-only">{`Select ${what}`}</span>
        </label>
        <button
          type="button"
          data-row-focus
          aria-expanded={open}
          aria-controls={detailsId}
          onClick={() => onToggle(model.key)}
          className={`min-w-0 flex-1 basis-[calc(100%-56px)] rounded-[var(--radius-sm)] text-left text-sm text-[var(--color-ink-700)] sm:basis-auto ${focusRingClass}`}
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
        <div className={`grid w-full gap-2 ${cols} sm:flex sm:w-auto sm:shrink-0 sm:items-start`}>
          {primary?.type === "decide" && (
            <button
              type="button"
              data-primary
              onClick={() => onDecide(row, primary.action)}
              className={primary.danger ? dangerButtonClass : primaryButtonClass}
            >
              <Named shown={primary.label} full={`${primary.label} ${what}`} />
            </button>
          )}
          {primary?.type === "link" && (
            <Link href={primary.href} data-primary className={primaryButtonClass}>
              <Named shown={primary.label} full={`${primary.label} ${what}`} />
            </Link>
          )}
          <button ref={triggerRef} type="button" data-reject onClick={() => onDecide(row, model.reject)} className={secondaryButtonClass}>
            <Named shown="Reject" full={`Reject ${what}`} />
          </button>
          {model.menu.length > 0 && (
            <AdminRowMenu
              labelledBy={nameId}
              items={model.menu.map((m) =>
                m.href
                  ? { label: m.label, onSelect: () => router.push(m.href!) }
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

export default function ReviewQueue({ groups, hasFilters, onClearFilters, onShowAll }: ReviewQueueProps) {
  const router = useRouter();
  const { entries, decide, undo, undoLatest } = useReviewOutbox(() => router.refresh());
  const [decided, setDecided] = useState<Decided[]>([]);
  const [ticked, setTicked] = useState<Set<string>>(() => new Set());
  const [openOverride, setOpenOverride] = useState<Record<string, boolean>>({});
  const [said, setSaid] = useState("");
  const [skipped, setSkipped] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Where focus goes after the next render: a row key, or "heading".
  const focusAfter = useRef<string | null>(null);
  const headingId = useId();
  const groupIdBase = useId();

  const shown = useMemo(() => withDecided(groups, decided, entries), [groups, decided, entries]);
  const grouped = useMemo<QueueRowData[][]>(
    () => shown.map((group) => group.items.map((item) => ({ group, model: modelOf(item, group) }))),
    [shown],
  );
  const rows = useMemo(() => grouped.flat(), [grouped]);
  const undecided = (key: string) => !entries[key] || entries[key].status === "failed";
  // Ticks on rows a search or a refresh has hidden do not count: the bar acts on what is shown.
  const tickedShown = rows.filter((r) => ticked.has(r.model.key)).length;

  useEffect(() => {
    const target = focusAfter.current;
    if (!target) return;
    focusAfter.current = null;
    if (target === "heading") {
      headingRef.current?.focus();
      return;
    }
    const li = listRef.current?.querySelector<HTMLElement>(`[data-row-key="${target}"]`);
    (li?.querySelector<HTMLElement>("[data-primary], [data-reject]") ?? li)?.focus();
  });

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
    remember(new Set([key]));
    decide(action);
    setSaid(`${doneLabel(row.model, action)}: ${lowerFirst(row.model.summary)} for ${row.group.name}.`);
    const at = rows.indexOf(row);
    const next = [...rows.slice(at + 1), ...rows.slice(0, at)].find((r) => r.model.key !== key && undecided(r.model.key));
    focusAfter.current = next ? next.model.key : "heading";
  }

  // Names the row, so two undos in a row are both announced (same text is read once).
  const undoneText = (key: string) => {
    const row = rows.find((r) => r.model.key === key);
    return row ? `Undone: ${lowerFirst(row.model.summary)} for ${row.group.name}.` : "Undone.";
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
      return p?.type === "decide" ? [{ key: r.model.key, action: p.action }] : [];
    });
    remember(new Set(actions.map((a) => a.key)));
    for (const a of actions) decide(a.action);
    setSkipped(picked.length - actions.length);
    setSaid(`${actions.length} ${kind === "approve" ? "approved" : "rejected"}.`);
  }

  function toggleTick(key: string) {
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
    <div ref={listRef} onKeyDown={onKeyDown} className={tickedShown > 0 ? "pb-32 sm:pb-24" : undefined}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 ref={headingRef} id={headingId} tabIndex={-1} className={`${sectionTitleClass} outline-none`}>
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
                  <Link href={group.href} className={linkClass}>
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
                  />
                ))}
              </ul>
            </li>
          );
        })}
      </ul>

      <details className="mt-3 hidden text-sm text-[var(--color-ink-500)] sm:block">
        <summary
          className={`-mx-2 inline-flex min-h-12 cursor-pointer items-center rounded-[var(--radius-sm)] px-2 transition-colors duration-150 hover:bg-[var(--color-sage-100)] ${focusRingClass}`}
        >
          Keyboard shortcuts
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
                <span className="text-[var(--color-ink-500)]"> · {skipped} skipped: open those one at a time</span>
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
