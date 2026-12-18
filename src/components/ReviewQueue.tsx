"use client";

/**
 * ReviewQueue — the Places tab's review deck (#1004, owner's option C;
 * replaces #992's list), shown by VenueListView while the "To review" chip is
 * on: one card at a time, full screen, in a native <dialog> opened with
 * showModal() (as PhotoViewer.tsx). Each card is one pending item, drawn as
 * the place's listing with the change marked (ReviewListing.tsx). Swipe right
 * or the yes button approves, swipe left or Reject rejects, Skip puts the card
 * at the back, Undo takes back the latest decision before it is sent, X (or
 * Escape, or the phone's back gesture) goes back to Places.
 *
 * Decisions go through useReviewOutbox (src/lib/useReviewOutbox.ts), which
 * sends them as one batch a few seconds later; a run of decisions never
 * reloads the page. The deck is the groups' items in order minus what the
 * outbox holds (queued, sending or sent), so router.refresh() dropping a
 * decided item changes nothing on screen; a failed send brings its card back
 * at the front with the server's message. Skip and its Undo are client state
 * only. The drag itself is src/lib/useSwipeCard.ts.
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode, type Ref } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, ChevronDown, X } from "lucide-react";
import { AdminRejectStep, useAdminStep } from "@/components/AdminConfirm";
import { LANE_BADGE, ProposalDetails, SOURCE_BADGE } from "@/components/ProposalCard";
import ReviewListing from "@/components/ReviewListing";
import { SubmissionDetails, summarizeSubmissionForRow } from "@/components/SubmissionCard";
import { summarizeProposalForRow } from "@/components/VenueListView";
import {
  dangerButtonClass,
  emptyStateClass,
  failureLineClass,
  focusRingClass,
  iconButtonClass,
  pageTitleClass,
  primaryButtonClass,
  secondaryButtonClass,
  tagClass,
  tapLinkClass,
  type TagTone,
} from "@/lib/adminCardStyles";
import { renameMetaOf, reviewableDiffFields, reviewLaneOf, type ProposalSourceValue, type ProposedDiff } from "@/lib/adminProposals";
import { toVenueLookup } from "@/lib/adminVenueLookup";
import { useOverlayRegistration, useScrollLock } from "@/lib/overlayRegistry";
import { reviewItemKey, type ReviewItem } from "@/lib/publicSubmissions";
import { prefersReducedMotion } from "@/lib/useMediaQuery";
import { PLACES_REVIEW_HREF } from "@/lib/useReviewLinkJump";
import { useReviewOutbox, type BatchAction, type OutboxState } from "@/lib/useReviewOutbox";
import { useSwipeCard } from "@/lib/useSwipeCard";
import type { AdminVenueRow } from "@/types/venue";

export interface ReviewGroup {
  name: string;
  address: string;
  /** Undefined for a brand-new suggestion: there is no venue row yet. */
  venue?: AdminVenueRow;
  items: ReviewItem[];
}

interface ReviewQueueProps {
  groups: ReviewGroup[];
  /** A search, category, source or lane filter is on (the count says "filtered"; empty reads "no match"). */
  hasFilters: boolean;
  onClearFilters: () => void;
  /** Leaves review mode (back to the Places table). */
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
  /** Links out of the deck, shown under the details (Edit place, Edit first). */
  links: { label: string; href: string }[];
}

interface DeckItem {
  key: string;
  group: ReviewGroup;
  model: RowModel;
}

type Kind = "yes" | "reject" | "skip";

/** One decision (or Skip) made this visit: the status line, Undo and the tally read these. */
interface Decision {
  key: string;
  kind: Kind;
  done: string;
  summary: string;
  /** "New phone number for Eastside Pantry": the end of every spoken name. */
  what: string;
  reason?: true;
}

interface Leaving {
  card: DeckItem;
  kind: Kind;
  dy: number;
  /** How far sideways it flies, read when it left. */
  off: number;
  reduced: boolean;
}

type LeaveTo = (href: string, e?: MouseEvent<HTMLAnchorElement>) => void;

const PUBLIC_TAG: { label: string; tone: TagTone } = { label: "Public", tone: "attention" };
// After a decision the next card needs this long to land; a press before
// that would decide a card nobody has seen (a double tap).
const LAND_MS = 300;
// A yes that archives a place or leaves the page waits longer, so a double
// tap on the card before it can never press it.
const LAND_GUARDED_MS = 800;
const REFUSAL_MS = 3000;
const EASE_OUT_CIRC = "cubic-bezier(0.32, 0.72, 0, 1)";

/**
 * The listing an approval also links to this place (applyApprovedProposal
 * records meta.match as an alias), or null when approving links nothing.
 */
function linkedListingOf(diff: ProposedDiff): string | null {
  const list = diff.meta?.benefit_list as { field?: unknown; finding?: unknown } | undefined;
  if (list?.finding === "maybe_listed") return `${list.field === "accepts_wic" ? "WIC" : "SNAP"} list record`;
  return diff.meta?.match ? "Care and Share listing" : null;
}

/** The card's yes button and links, per the spec's table (#992). */
function modelOf(item: ReviewItem, group: ReviewGroup): RowModel {
  const key = reviewItemKey(item);
  const editPlace = group.venue ? [{ label: "Edit place", href: `/admin/venues/${group.venue.id}/edit` }] : [];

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
    if (p.parseError) return { ...base, primary: null, links: [] };
    // Fix link opens the edit page: the edit form owns turning a venue row
    // back into a valid PATCH body (box fields, hours), see the PR's notes.
    if (p.row.source === "link_health") {
      return { ...base, primary: { type: "link", label: "Fix link", href: `/admin/venues/${p.row.target_venue_id}/edit?proposal=${id}` }, links: [] };
    }
    if (p.row.change_type === "remove") return { ...base, primary: approve("Archive", "Archived", true), links: editPlace };
    if (p.row.change_type === "add") {
      // Same test as ProposalCard's isRestore: an add aimed at an archived row.
      if (group.venue?.status === "archived") {
        return { ...base, summary: "Listed again: put it back on the map", primary: approve("Restore", "Restored"), links: editPlace };
      }
      return {
        ...base,
        primary: approve("Add as draft", "Added as draft"),
        links: [{ label: "Edit first", href: `/admin/venues/new?proposal=${id}` }],
      };
    }
    if (renameMetaOf(p.diff) || reviewableDiffFields(p.diff).length > 0) {
      return { ...base, primary: approve(renameMetaOf(p.diff) ? "Approve rename" : "Approve", "Approved"), links: editPlace };
    }
    // No field to change: approving only stamps the check date (and links a
    // listing when the card asks "same place?"). With no date either the
    // server refuses it (nothing_to_apply), so Reject is the only answer.
    if (!p.diff.fields_changed.includes("last_verified")) return { ...base, primary: null, links: editPlace };
    const yes = linkedListingOf(p.diff) ? approve("Same place", "Linked") : approve("Mark checked", "Marked checked");
    return { ...base, primary: yes, links: editPlace };
  }

  const s = item.submission;
  const base = { key, item, reject: { kind: "submission", id: s.id, action: "reject" } as const };
  if (s.parseError) return { ...base, summary: summarizeSubmissionForRow(s), primary: null, links: [] };
  if (s.kind === "new_venue") {
    return {
      ...base,
      summary: "Suggested new place",
      primary: { type: "link", label: "Open form", href: `/admin/venues/new?submission=${s.id}` },
      links: [],
    };
  }
  return {
    ...base,
    summary: `Public report ${summarizeSubmissionForRow(s)}`,
    primary: { type: "decide", label: "Done", done: "Marked done", action: { kind: "submission", id: s.id, action: "done" } },
    links: editPlace,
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

/** Why a right swipe does nothing on this card (its yes must be pressed), or null when it may decide. */
function refusalOf(model: RowModel): string | null {
  const p = model.primary;
  if (!p) return "This one can only be rejected.";
  if (p.type === "link") return `This one opens another page. Use the ${p.label} button.`;
  if (p.danger) return `${p.label} takes a place off the map. Use the ${p.label} button.`;
  return null;
}

/**
 * The deck's order, as item keys: cards taken back by Undo first (latest
 * first), then failed sends not skipped since, then the rest in the groups' order with skipped
 * cards moved behind it in the order they were skipped. Leaves out items the
 * outbox holds (queued, sending, sent) and the one whose reason box is open.
 */
export function deckOrder(keys: string[], entries: OutboxState, skipped: string[], front: string[], held: string | null): string[] {
  const live = new Set(keys.filter((k) => k !== held && (!entries[k] || entries[k].status === "failed")));
  const back = new Set(skipped);
  const order = [
    ...front,
    // A failed card the user has since skipped goes to the back like any other.
    ...keys.filter((k) => entries[k]?.status === "failed" && !back.has(k)),
    ...keys.filter((k) => !back.has(k)),
    ...skipped,
  ].filter((k) => live.has(k));
  return [...new Set(order)];
}

function Details({ item, venue }: { item: ReviewItem; venue?: AdminVenueRow }) {
  return item.kind === "proposal" ? (
    <ProposalDetails proposal={item.proposal} venue={venue ? toVenueLookup(venue) : undefined} hidePlace />
  ) : (
    <SubmissionDetails submission={item.submission} hidePlace />
  );
}

/** The visible words, plus the full name for screen readers ("Approve: New phone number for Eastside Pantry"). */
function Named({ shown, full }: { shown: string; full: string }) {
  return (
    <>
      <span aria-hidden="true">{shown}</span>
      <span className="sr-only">{full}</span>
    </>
  );
}

/** Top of `node` inside `box`, which must be its offsetParent chain's end (positioned). */
function offsetIn(node: HTMLElement, box: HTMLElement): number {
  let y = 0;
  let n: HTMLElement | null = node;
  while (n && n !== box) {
    y += n.offsetTop;
    n = n.offsetParent as HTMLElement | null;
  }
  return y;
}

const CARD =
  "absolute inset-x-0 top-0 bottom-4 flex origin-bottom flex-col overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-bone-200)] bg-white " +
  "[touch-action:pan-y_pinch-zoom] transition-[transform,opacity] duration-250 ease-[var(--ease-out-circ)]";
// Cards behind peek out 8 and 16 px lower, smaller, as plain white edges.
const POS_CLASS = {
  0: `z-[3] elevation-2 will-change-transform ${focusRingClass} [@media(hover:hover)_and_(pointer:fine)]:cursor-grab`,
  1: "z-[2] elevation-1 [transform:translate3d(0,8px,0)_scale(0.96)]",
  2: "z-[1] elevation-1 [transform:translate3d(0,16px,0)_scale(0.92)]",
  // Reduced motion: the global rule cuts every transition to 0.01ms; the one
  // fade the deck keeps wins back with a more specific !important.
  leaving: "z-[4] pointer-events-none motion-reduce:[transition-duration:150ms]! motion-reduce:[transition-timing-function:linear]!",
};
const STAMP =
  "pointer-events-none absolute top-4 z-[2] max-w-[60%] truncate rounded-[var(--radius-md)] border-2 px-2.5 py-1 text-base font-semibold opacity-0 " +
  "transition-opacity duration-150";

function leavingStyle(l: Leaving) {
  if (l.reduced) return { opacity: 0 };
  if (l.kind === "skip") return { transform: "translate3d(0,24px,0) scale(0.9)", opacity: 0, transitionDuration: "200ms" };
  const sign = l.kind === "yes" ? 1 : -1;
  return { transform: `translate3d(${sign * l.off}px,${l.dy * 0.15}px,0) rotate(${sign * 10}deg)` };
}

interface DeckCardProps {
  card: DeckItem;
  pos: 0 | 1 | 2 | "leaving";
  leave?: Leaving;
  failure?: string;
  detailsOpen: boolean;
  onToggleDetails: () => void;
  leaveTo: LeaveTo;
  cardRef?: Ref<HTMLDivElement>;
  swipe?: ReturnType<typeof useSwipeCard>;
}

function DeckCard({ card, pos, leave, failure, detailsOpen, onToggleDetails, leaveTo, cardRef, swipe }: DeckCardProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [cue, setCue] = useState<"" | "More below" | "More above" | "More above and below">("");
  const top = pos === 0;
  const { model, group } = card;

  function updateCue() {
    const sc = scrollRef.current;
    if (!sc) return;
    const below = sc.scrollHeight - sc.clientHeight - sc.scrollTop > 4;
    const above = sc.scrollTop > 4;
    setCue(below ? (above ? "More above and below" : "More below") : above ? "More above" : "");
  }

  // The marked line is what the card is for: when a tall card arrives, bring
  // it into view (instantly), but never past the start of the listing, so
  // the words saying what the item is (a check-only card's note, the place's
  // name) stay on screen; only the tags may scroll away. Runs every time the
  // card becomes the top card (after a Skip or an Undo too). Two cards never
  // jump: a failed send's (its red line is at the top and is the point), and
  // a check-only card's (its note already says the date is all that changes;
  // a jump would cost the tags and still cut the date line on a phone).
  useLayoutEffect(() => {
    const sc = scrollRef.current;
    if (!top || !sc) return;
    sc.scrollTop = 0;
    const mark = failure ? null : sc.querySelector<HTMLElement>('[data-mark]:not([data-mark="checked"])');
    const listing = sc.querySelector<HTMLElement>("[data-listing]");
    if (mark) {
      const at = offsetIn(mark, sc);
      const need = at + mark.offsetHeight + 16 - sc.clientHeight;
      const stop = listing ? Math.max(0, offsetIn(listing, sc) - 4) : Infinity;
      if (need > 0) sc.scrollTop = Math.min(need, Math.max(0, at - 8), stop);
    }
    updateCue();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on arrival: a failure line never appears on a card already on top
  }, [top]);

  // Opening the details brings their first lines into view, with the same limit.
  useLayoutEffect(() => {
    const sc = scrollRef.current;
    if (!top || !sc) return;
    const panel = sc.querySelector<HTMLElement>("[data-details]");
    const name = sc.querySelector<HTMLElement>("h3");
    if (detailsOpen && panel) {
      const want = offsetIn(panel, sc) + 64 - sc.clientHeight;
      const stop = name ? Math.max(0, offsetIn(name, sc) - 4) : want;
      sc.scrollTop = Math.max(sc.scrollTop, Math.min(want, stop));
    }
    updateCue();
  }, [top, detailsOpen]);

  // The card's height changes without a scroll (fonts, the window, the reason box).
  useEffect(() => {
    const sc = scrollRef.current;
    if (!top || !sc || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => updateCue());
    ro.observe(sc);
    return () => ro.disconnect();
  }, [top]);

  if (pos === 1 || pos === 2) {
    return <div data-pos={pos} aria-hidden="true" inert className={`${CARD} ${POS_CLASS[pos]}`} />;
  }

  // Whole-card taps (owner's ruling): a tap that is not on a control opens or closes the details.
  function onClick(e: MouseEvent<HTMLDivElement>) {
    if (!top || (e.target as Element).closest("a, button, input, label, textarea, select, summary, [data-no-toggle]")) return;
    if (window.getSelection()?.toString()) return;
    onToggleDetails();
  }

  const yesLabel = model.primary?.label ?? "Approve";
  const detailsId = `deck-details-${card.key}`;
  const { links } = model;
  return (
    <div
      ref={cardRef}
      data-pos={top ? 0 : "leaving"}
      data-key={card.key}
      role={top ? "group" : undefined}
      aria-label={top ? `${group.name}: ${model.summary}` : undefined}
      aria-hidden={top ? undefined : "true"}
      inert={!top}
      tabIndex={top ? 0 : undefined}
      onClick={onClick}
      {...(top ? swipe : undefined)}
      style={leave ? leavingStyle(leave) : undefined}
      className={`${CARD} ${top ? POS_CLASS[0] : POS_CLASS.leaving}`}
    >
      <div data-stamp="yes" aria-hidden="true" className={`${STAMP} left-4 border-[var(--color-sage-600)] bg-[var(--color-sage-100)] text-[var(--color-sage-700)]`}>
        {yesLabel}
      </div>
      <div data-stamp="no" aria-hidden="true" className={`${STAMP} right-4 border-[var(--color-danger)] bg-white text-[var(--color-danger)]`}>
        Reject
      </div>
      <div data-stamp="quiet" aria-hidden="true" className={`${STAMP} left-4 border-[var(--color-bone-300)] bg-[var(--color-bone-100)] text-[var(--color-ink-500)]`}>
        Use the button
      </div>
      {/* relative: the offsetParent for offsetIn, so the card's scale while it lands does not count. */}
      <div
        ref={scrollRef}
        onScroll={updateCue}
        className="relative flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain [touch-action:pan-y_pinch-zoom]"
      >
        <div className="flex-[1_0_auto] p-4 [@media(max-height:600px)]:py-3">
          {failure && (
            <p role="alert" className={`mb-3 ${failureLineClass}`}>
              {failure}
            </p>
          )}
          <div className="mb-3 flex flex-wrap gap-1.5">
            {tagsOf(model.item).map((t) => (
              <span key={t.label} className={tagClass(t.tone)}>
                {t.label}
              </span>
            ))}
          </div>
          <ReviewListing
            item={model.item}
            group={group}
            summary={model.summary}
            linkedListing={model.item.kind === "proposal" && !model.item.proposal.parseError ? linkedListingOf(model.item.proposal.diff) : null}
          />
        </div>
        <div id={detailsId} data-details data-no-toggle hidden={!detailsOpen} className="cursor-auto border-t border-[var(--color-bone-200)] px-4 pb-4">
          {detailsOpen && (
            <>
              <Details item={model.item} venue={group.venue} />
              {links.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-x-4">
                  {links.map((m) => (
                    <Link key={m.label} href={m.href} onClick={(e) => leaveTo(m.href, e)} className={tapLinkClass}>
                      {m.label}
                    </Link>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
      {/* "More below" sits at the right of the pinned Details line, so it never covers words. */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute right-4 bottom-0 z-[1] flex h-12 items-center gap-1 whitespace-nowrap text-xs font-medium text-[var(--color-ink-500)] transition-opacity duration-150 ${cue ? "opacity-100" : "opacity-0"}`}
      >
        <span className="max-[299px]:hidden">{cue}</span>
        <ChevronDown size={16} className={cue === "More above" ? "rotate-180" : undefined} />
      </div>
      <button
        type="button"
        aria-expanded={detailsOpen}
        aria-controls={detailsId}
        onClick={onToggleDetails}
        className={
          "flex min-h-12 w-full flex-none touch-manipulation items-center gap-1.5 border-t border-[var(--color-bone-200)] px-4 text-left text-sm font-medium " +
          "text-[var(--color-sage-700)] transition-colors duration-150 hover:bg-[var(--color-sage-100)] focus-visible:shadow-[inset_0_0_0_2px_var(--color-sage-500)] focus-visible:outline-none"
        }
      >
        Details
        <ChevronDown size={18} aria-hidden="true" className={`shrink-0 transition-transform duration-150 ${detailsOpen ? "rotate-180" : ""}`} />
      </button>
    </div>
  );
}

const SHORTCUTS: [string[], string][] = [
  [["→", "A"], "the yes button (Archive only by its own button)"],
  [["←", "R"], "Reject"],
  [["S"], "Skip"],
  [["U"], "Undo"],
  [["Enter", "Space"], "on the card opens its details"],
];

// One row: Reject and the yes button share it equally, Skip between them.
// The yes button's words stay on one line at 320 wide (tighter under 360);
// at 200% zoom (under 300) the buttons stack, yes first, and may wrap.
const BUTTON_ROW =
  "grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 [&>*]:whitespace-nowrap [&>*]:px-2 " +
  "max-[359px]:gap-1 max-[359px]:[&>*]:px-1 max-[299px]:grid-cols-1 max-[299px]:[&>*]:whitespace-normal";

export default function ReviewQueue({ groups, hasFilters, onClearFilters, onShowAll }: ReviewQueueProps) {
  // Full screen at every width: hides BottomNav, and the shared ref-counted
  // lock stops the page under it scrolling (iOS Safari, AGENTS.md).
  useOverlayRegistration(true);
  useScrollLock(true);
  const router = useRouter();
  const { entries, decide, undo, undoLatest, settle, failedKeys } = useReviewOutbox(() => router.refresh());

  const [skipped, setSkipped] = useState<string[]>([]);
  const [front, setFront] = useState<string[]>([]);
  const [log, setLog] = useState<Decision[]>([]);
  const [leaving, setLeaving] = useState<Leaving[]>([]);
  const [reasonFor, setReasonFor] = useState<{ key: string; action: BatchAction; what: string } | null>(null);
  const [reason, setReason] = useState("");
  const [refusal, setRefusal] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const [openKey, setOpenKey] = useState<string | null>(null);
  // Failed decisions whose card is gone (the server dropped the item, e.g. superseded) already said on the status line.
  const [acked, setAcked] = useState<string[]>([]);
  // The new top card's yes archives or leaves the page and is still inside its landing wait: it shows faded.
  const [guarded, setGuarded] = useState<string | null>(null);
  // A mouse user is told about the keys, not about swiping (set after mount: the server cannot know).
  const [finePointer, setFinePointer] = useState(false);

  const dialogRef = useRef<HTMLDialogElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const doneRef = useRef<HTMLDivElement>(null);
  const changedAt = useRef(0);
  const arrival = useRef<{ key: string; kind: Kind } | null>(null);
  const wantFocus = useRef(false);
  const closing = useRef(false);
  const unmounting = useRef(false);
  const reasonRef = useRef(reasonFor);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const refusalTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastFocus = useRef<Element | null>(null);

  const { open: stepOpen, openStep, closeStep, triggerRef, fieldRef } = useAdminStep({ busy: false, onCancel: cancelReason });

  const cards = useMemo<DeckItem[]>(
    () => groups.flatMap((group) => group.items.map((item) => ({ key: reviewItemKey(item), group, model: modelOf(item, group) }))),
    [groups],
  );
  const deck = useMemo(() => {
    const byKey = new Map(cards.map((c) => [c.key, c]));
    return deckOrder([...byKey.keys()], entries, skipped, front, reasonFor?.key ?? null).map((k) => byKey.get(k)!);
  }, [cards, entries, skipped, front, reasonFor]);
  const top = deck[0] ?? null;

  // The latest decision that failed for an item the refresh has since
  // dropped (the server marked it superseded): its card never comes back, so
  // the status line is the one place left to say it was not done.
  const lostAll = useMemo(() => {
    const live = new Set(cards.map((c) => c.key));
    return log.filter((d) => d.kind !== "skip" && entries[d.key]?.status === "failed" && !live.has(d.key) && !acked.includes(d.key));
  }, [cards, log, entries, acked]);
  const lost = lostAll[lostAll.length - 1] ?? null;
  const lostText = lost ? `Not ${lost.done.toLowerCase()}: ${entries[lost.key]?.message ?? ""}` : "";

  useEffect(() => {
    reasonRef.current = reasonFor;
  });

  function later(fn: () => void, ms: number) {
    const t = setTimeout(() => {
      timers.current.delete(t);
      fn();
    }, ms);
    timers.current.add(t);
  }

  function refuse(text: string) {
    setRefusal(text);
    setSaid(text);
    if (refusalTimer.current) clearTimeout(refusalTimer.current);
    refusalTimer.current = setTimeout(() => setRefusal((r) => (r === text ? null : r)), REFUSAL_MS);
  }

  function clearRefusal() {
    if (refusalTimer.current) clearTimeout(refusalTimer.current);
    setRefusal(null);
  }

  /** Decide, reject or skip the top card. `press` is a button or a key; a swipe needs the card under the finger, so it skips the landing wait. */
  function act(kind: Kind, via: "press" | "swipe", dy = 0): boolean {
    const card = deck[0];
    if (!card || reasonFor) return false;
    const now = Date.now();
    const primary = card.model.primary;
    if (via === "press") {
      const since = now - changedAt.current;
      if (since < LAND_MS) return false;
      if (kind === "yes" && primary && (primary.type === "link" || primary.danger) && since < LAND_GUARDED_MS) return false;
    }
    if (kind === "yes" && !primary) return false;
    if (kind === "yes" && primary?.type === "link") {
      leaveTo(primary.href);
      return false;
    }
    if (kind === "skip" && deck.length < 2) return false;
    changedAt.current = now;

    let done = "Skipped";
    if (kind !== "skip") {
      const action = kind === "yes" && primary?.type === "decide" ? primary.action : card.model.reject;
      decide(action);
      done = doneLabel(card.model, action);
    }
    const what = `${card.model.summary} for ${card.group.name}`;
    const el = topRef.current;
    // The last card: the button row hides with it, so focus goes to the done box.
    wantFocus.current = !!el?.contains(document.activeElement) || deck.length === 1;
    const l: Leaving = { card, kind, dy, off: window.innerWidth / 2 + (el?.offsetWidth ?? 0), reduced: prefersReducedMotion() };
    setLog((d) => [...d, { key: card.key, kind, done, summary: card.model.summary, what }]);
    if (lostAll.length > 0) setAcked((a) => [...a, ...lostAll.map((d) => d.key)]);
    setFront((f) => f.filter((k) => k !== card.key));
    setSkipped((s) => [...s.filter((k) => k !== card.key), ...(kind === "skip" ? [card.key] : [])]);
    setLeaving((ls) => [...ls.filter((x) => x.card.key !== card.key), l]);
    later(() => setLeaving((ls) => ls.filter((x) => x !== l)), l.reduced ? 180 : 280);
    setOpenKey(null);
    clearRefusal();
    setSaid(`${done}: ${what}.`);
    return true;
  }

  const last = log[log.length - 1];
  const lastEntry = last && last.kind !== "skip" ? entries[last.key] : undefined;
  const canUndo = !!last && (last.kind === "skip" || lastEntry?.status === "queued");

  function undoLast() {
    if (!last || !canUndo || reasonFor || Date.now() - changedAt.current < LAND_MS) return;
    changedAt.current = Date.now();
    if (last.kind !== "skip") undoLatest();
    const key = last.key;
    setLog((d) => d.slice(0, -1));
    setSkipped((s) => s.filter((k) => k !== key));
    setFront((f) => [key, ...f.filter((k) => k !== key)]);
    setLeaving((ls) => ls.filter((x) => x.card.key !== key));
    arrival.current = { key, kind: last.kind };
    // The Undo button goes away with its line: focus moves to the card that came back.
    const a = document.activeElement;
    wantFocus.current = !a || a === document.body || !!a.closest("[data-status]") || !!topRef.current?.contains(a);
    setOpenKey(null);
    clearRefusal();
    setSaid(`Undone: ${last.what}.`);
  }

  /** Add a reason: the queued reject comes back out of the outbox, its card stays off the deck, and nothing is sent until Save reason or No reason. */
  function openReason() {
    if (!last || last.kind !== "reject" || lastEntry?.status !== "queued") return;
    const action = lastEntry.action;
    undo(last.key);
    setReasonFor({ key: last.key, action, what: last.what });
    setReason("");
    clearRefusal();
    openStep();
  }

  function finishReason(save: boolean) {
    const r = reasonRef.current;
    if (!r) return;
    const text = reason.trim();
    const withReason = save && text !== "";
    decide(withReason ? { ...r.action, reason: text } : r.action);
    if (withReason) {
      setLog((d) => d.map((x, i) => (i === d.length - 1 && x.key === r.key ? { ...x, done: "Rejected with a reason", reason: true } : x)));
      setSaid(`Rejected with a reason: ${r.what}.`);
    }
    reasonRef.current = null;
    setReasonFor(null);
    setReason("");
    closeStep();
  }

  function cancelReason() {
    finishReason(false);
  }

  /**
   * Sends what is held and waits for the answer; false when that send failed
   * an item that had not failed before. WHY: leaving unmounts the deck and its
   * failure lines, so a refused last decision would look saved. The caller
   * stays instead; the card is back in front with its failure line, and a
   * second press (no new failure) leaves.
   */
  async function settledClean(): Promise<boolean> {
    const before = new Set(failedKeys());
    await settle();
    return failedKeys().every((k) => before.has(k));
  }

  /**
   * Leaves the deck for `href` only after the outbox has sent everything and
   * heard back. WHY: a link fetches the next page before the deck unmounts,
   * so an edit form would load the place as it was before an approval and
   * could save the old value over it.
   */
  const leaveTo: LeaveTo = (href, e) => {
    // A new tab or window keeps this page and its outbox alive: leave those to the browser.
    if (e && (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0)) return;
    e?.preventDefault();
    // An open reason box holds a reject out of the outbox: send it first (the typed reason kept, an empty box a plain reject).
    if (reasonRef.current) finishReason(true);
    void settledClean().then((ok) => {
      if (ok) router.push(href);
    });
  };

  function close() {
    if (closing.current) return;
    closing.current = true;
    // An open reason box still holds a reject: send it first, as leaveTo does
    // (the typed reason kept, an empty box a plain reject), and close the box,
    // so a failed send can bring its card back.
    if (reasonRef.current) finishReason(true);
    void settledClean().then((ok) => {
      if (ok) return onShowAll();
      closing.current = false;
      // A close the browser made itself (see the dialog's close listener) already hid the dialog: show it again.
      const dialog = dialogRef.current;
      if (dialog && !dialog.open) dialog.showModal();
    });
  }

  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });

  function clearFilters() {
    wantFocus.current = true;
    onClearFilters();
  }

  const refusalText = top ? refusalOf(top.model) : null;
  const swipe = useSwipeCard({
    enabled: !!top && !reasonFor,
    right: refusalText ? "refuse" : "decide",
    onRelease: (outcome, dy) => {
      if (outcome === "refused") {
        refuse(refusalText ?? "");
        return false;
      }
      return act(outcome, "swipe", dy);
    },
  });

  // Open as a modal on mount; on unmount close it and hand focus back
  // explicitly (jsdom's dialog polyfill models no focus, see PhotoViewer).
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    unmounting.current = false;
    if (!dialog.open) dialog.showModal();
    (topRef.current ?? doneRef.current)?.focus({ preventScroll: true });
    setFinePointer(!!window.matchMedia?.("(hover: hover) and (pointer: fine)").matches);
    // A close we did not ask for (a second Escape the browser will not let
    // us hold, or jsdom's Escape polyfill) still leaves the same way X does.
    const onClose = () => {
      if (!unmounting.current) closeRef.current();
    };
    dialog.addEventListener("close", onClose);
    const pending = timers.current;
    return () => {
      unmounting.current = true;
      dialog.removeEventListener("close", onClose);
      if (dialog.open) dialog.close();
      for (const t of pending) clearTimeout(t);
      if (refusalTimer.current) clearTimeout(refusalTimer.current);
      // Opened straight from an address (a reload, the Dashboard link) there
      // is no opener: focus goes to "Review N places", the deck's way back in.
      const back = before?.isConnected && before !== document.body ? before : document.querySelector<HTMLElement>(`a[href="${PLACES_REVIEW_HREF}"]`);
      back?.focus({ preventScroll: true });
    };
  }, []);

  // A new top card: clear what a drag left on it, play its arrival, and take
  // focus when the card before it had it.
  useLayoutEffect(() => {
    const el = topRef.current;
    if (el) {
      el.style.transition = "";
      el.style.transform = "";
      el.querySelectorAll<HTMLElement>("[data-stamp]").forEach((s) => {
        s.style.opacity = "";
        s.style.transition = "";
      });
      const a = arrival.current;
      arrival.current = null;
      if (prefersReducedMotion()) {
        // Reduced motion: no tilt, no fly-in; the card fades in.
        el.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 150 });
      } else if (a && a.key === top?.key) {
        // Undo: the card comes back from the side it left.
        const off = window.innerWidth / 2 + el.offsetWidth;
        const from =
          a.kind === "skip" ? "translate3d(0,24px,0) scale(0.9)" : `translate3d(${a.kind === "yes" ? off : -off}px,0,0) rotate(${a.kind === "yes" ? 10 : -10}deg)`;
        el.animate?.([{ transform: from }, { transform: "none" }], { duration: 250, easing: EASE_OUT_CIRC });
      }
    }
    // A press on an Archive or link yes inside its landing wait does nothing
    // (act); fading it for that wait says so instead of looking dead.
    const p = top?.model.primary;
    const wait = LAND_GUARDED_MS - (Date.now() - changedAt.current);
    const guard = !!p && (p.type === "link" || !!p.danger) && wait > 0;
    const key = top?.key ?? null;
    setGuarded(guard ? key : null);
    if (guard) later(() => setGuarded((g) => (g === key ? null : g)), wait);
  }, [top?.key]);

  // The yes control is a button or a link by card, so a new card can replace
  // the element that had focus, dropping it to the page body. Put it back on
  // the new yes (or the top card, or the done box) in the same render. A
  // failed send coming back, or the refresh dropping it again, does the same
  // to a focused card.
  useLayoutEffect(() => {
    const was = lastFocus.current;
    const dialog = dialogRef.current;
    // Inert too: a card pushed back to second place (a failed send coming in
    // front of it) keeps its element, and Chrome then drops its focus.
    if (!was || (was.isConnected && !was.closest("[inert]")) || !dialog?.open) return;
    lastFocus.current = null;
    const a = document.activeElement;
    if (a && a !== document.body && a !== was) return;
    const yes = top && !reasonFor && was.hasAttribute("data-yes") ? dialog.querySelector<HTMLElement>("[data-yes]") : null;
    (yes ?? topRef.current ?? doneRef.current)?.focus({ preventScroll: true });
  });

  useEffect(() => {
    if (!wantFocus.current) return;
    wantFocus.current = false;
    (topRef.current ?? doneRef.current)?.focus({ preventScroll: true });
  });

  function onKeyDown(e: KeyboardEvent<HTMLDialogElement>) {
    // A held key repeats: one decision per press, never one per repeat.
    if (e.repeat || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || reasonFor) return;
    const t = e.target as HTMLElement;
    if (t.closest("textarea, select, input, [contenteditable]")) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if ((k === "Enter" || k === " ") && top && t === topRef.current) setOpenKey((o) => (o === top.key ? null : top.key));
    else if (k === "ArrowRight" || k === "a") {
      // A key is the keyboard's flick: like a swipe, a run of presses never
      // takes a place off the map. Archive needs its own button.
      const yes = top?.model.primary;
      if (yes?.type === "decide" && yes.danger) refuse(refusalText ?? "");
      else act("yes", "press");
    } else if (k === "ArrowLeft" || k === "r") act("reject", "press");
    else if (k === "s") act("skip", "press");
    else if (k === "u") undoLast();
    else return;
    e.preventDefault();
  }

  // Counted per item: a card decided twice (a failed send, decided again) counts once.
  const decided = new Map<string, Kind>();
  for (const d of log) if (d.kind !== "skip" && entries[d.key] && entries[d.key].status !== "failed") decided.set(d.key, d.kind);
  if (reasonFor) decided.set(reasonFor.key, "reject");
  const approved = [...decided.values()].filter((k) => k === "yes").length;
  const progress = decided.size + deck.length > 0 ? decided.size / (decided.size + deck.length) : 1;
  const what = top ? `${top.model.summary} for ${top.group.name}` : "";
  const primary = top?.model.primary ?? null;

  const topKeys = deck.slice(0, 3).map((c) => c.key);
  // Sorted by key, so a card changing role (top, leaving, behind) is never
  // moved in the DOM, which would cut its CSS transition short.
  const rendered = [
    ...leaving.filter((l) => !topKeys.includes(l.card.key)).map((l) => ({ card: l.card, pos: "leaving" as const, leave: l })),
    ...deck.slice(0, 3).map((card, i) => ({ card, pos: i as 0 | 1 | 2, leave: undefined })),
  ].sort((a, b) => (a.card.key < b.card.key ? -1 : 1));

  let status: ReactNode = null;
  if (refusal) {
    status = <span className="min-w-0 flex-1 text-pretty text-[var(--color-ink-500)]">{refusal}</span>;
  } else if (lost) {
    status = <span className={`min-w-0 flex-1 text-pretty ${failureLineClass}`}>{lostText}</span>;
  } else if (!last) {
    if (top) {
      status = (
        <span className="min-w-0 flex-1 text-pretty text-[var(--color-ink-500)]">
          {finePointer
            ? "Drag, or press → to approve and ← to reject"
            : refusalText
              ? "Swipe left to reject, or use the buttons"
              : "Swipe right to approve, left to reject"}
        </span>
      );
    }
  } else if (lastEntry?.status === "failed") {
    // The card is back on top with the server's words in red; this line names what was not done.
    status = (
      <>
        <span aria-hidden="true" className={`min-w-0 truncate ${failureLineClass}`}>
          Not {last.done.toLowerCase()}
          <span className="text-[var(--color-ink-500)]"> · {last.summary}</span>
        </span>
        <span className="sr-only">{`Not ${last.done.toLowerCase()}: ${last.what}`}</span>
      </>
    );
  } else {
    const addReason = canUndo && last.kind === "reject" && !last.reason;
    status = (
      <>
        <Check size={18} aria-hidden="true" className="shrink-0 text-[var(--color-sage-700)]" />
        {/* What was decided, one line, cut with an ellipsis; the full words are in the hidden name. */}
        <span aria-hidden="true" className="min-w-0 truncate">
          {last.done}
          {/* Beside Undo and Add a reason on a narrow phone the summary would read as cut-off words, so it goes. */}
          <span className={`text-[var(--color-ink-500)] ${addReason ? "max-[399px]:hidden" : ""}`}> · {last.summary}</span>
        </span>
        <span className="sr-only">{`${last.done}: ${last.what}`}</span>
      </>
    );
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="review-deck-title"
      onCancel={(e) => {
        // Escape and the phone's back gesture: hold the dialog until the
        // outbox has answered, then leave (or close the reason box first).
        e.preventDefault();
        if (reasonFor) cancelReason();
        else close();
      }}
      onKeyDown={onKeyDown}
      onFocus={(e) => {
        lastFocus.current = e.target;
      }}
      className={
        "fixed inset-0 m-0 h-auto max-h-none w-auto max-w-none overflow-hidden overscroll-contain border-0 bg-[var(--color-bone-50)] p-0 text-sm text-[var(--color-ink-700)] " +
        "backdrop:bg-transparent open:flex open:flex-col [@media(max-height:480px)]:overflow-y-auto"
      }
    >
      <header className="flex-none border-b border-[var(--color-bone-200)] bg-white py-1 pr-4 pl-1">
        <div className="flex min-h-12 items-center gap-1 sm:mx-auto sm:max-w-[492px]">
          <button type="button" aria-label="Back to Places" onClick={close} className={iconButtonClass}>
            <X size={24} aria-hidden="true" />
          </button>
          <h2 id="review-deck-title" className={`${pageTitleClass} min-w-0 flex-1`}>
            To review
          </h2>
          <span className="shrink-0 whitespace-nowrap tabular-nums text-[var(--color-ink-500)]">
            {deck.length} left{hasFilters ? " · filtered" : ""}
          </span>
        </div>
      </header>
      <div aria-hidden="true" className="h-1 flex-none overflow-hidden bg-[var(--color-bone-200)]">
        <div
          className="h-full origin-left bg-[var(--color-sage-600)] transition-transform duration-250 ease-[var(--ease-out-circ)]"
          style={{ transform: `scaleX(${progress})` }}
        />
      </div>

      {/* The stage clips the card that flies off, so nothing ever scrolls sideways. */}
      <div className="relative min-h-0 flex-1 overflow-hidden p-4 [@media(max-height:480px)]:h-[max(60vh,280px)] [@media(max-height:480px)]:flex-none">
        <div className="relative mx-auto h-full max-h-[640px] max-w-[480px]">
          {rendered.map((r) => (
            <DeckCard
              key={r.card.key}
              card={r.card}
              pos={r.pos}
              leave={r.leave}
              failure={entries[r.card.key]?.status === "failed" ? entries[r.card.key].message : undefined}
              detailsOpen={r.pos === 0 && openKey === r.card.key}
              onToggleDetails={() => setOpenKey((o) => (o === r.card.key ? null : r.card.key))}
              leaveTo={leaveTo}
              cardRef={r.pos === 0 ? topRef : undefined}
              swipe={r.pos === 0 ? swipe : undefined}
            />
          ))}
          {!top && (
            <div className="absolute inset-x-0 top-0 bottom-4 flex items-center overflow-y-auto">
              <div ref={doneRef} tabIndex={-1} className={`${emptyStateClass} my-auto w-full outline-none`}>
                {decided.size > 0 ? (
                  <>
                    <p>Nothing left to review.</p>
                    <p className="tabular-nums">{`${approved} approved · ${decided.size - approved} rejected`}</p>
                  </>
                ) : (
                  <p>{hasFilters ? "No places match your search or filters." : "Nothing to review."}</p>
                )}
                <div className="flex flex-wrap justify-center gap-2">
                  {hasFilters && (
                    <button type="button" onClick={clearFilters} className={secondaryButtonClass}>
                      Clear filters
                    </button>
                  )}
                  <button type="button" onClick={close} className={secondaryButtonClass}>
                    Back to Places
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* No card and nothing to say (no match, nothing to review): no bar, not an empty white band. */}
      <footer hidden={!top && !status && !stepOpen} className="elevation-2 relative z-[5] flex-none border-t border-[var(--color-bone-200)] bg-white px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom))]">
        <div className="relative mx-auto max-w-[480px]">
          {/* Always 48 tall, so nothing jumps when it fills. */}
          <div data-status hidden={stepOpen} className="flex min-h-12 items-center gap-2">
            {status}
            {canUndo && !reasonFor && (
              <button type="button" onClick={undoLast} className={`${tapLinkClass} ml-auto min-w-12 shrink-0 justify-center px-1`}>
                <Named shown="Undo" full={`Undo ${last.done.toLowerCase()}: ${last.what}`} />
              </button>
            )}
            {canUndo && last.kind === "reject" && !last.reason && !refusal && (
              <button type="button" onClick={openReason} className={`${tapLinkClass} min-w-12 shrink-0 justify-center px-1`}>
                <Named shown="Add a reason" full={`Add a reason: ${last.what}`} />
              </button>
            )}
          </div>
          <div hidden={stepOpen || !top} className={BUTTON_ROW}>
            <button
              ref={triggerRef}
              type="button"
              aria-disabled={!top || undefined}
              onClick={() => act("reject", "press")}
              className={secondaryButtonClass}
            >
              <Named shown="Reject" full={top ? `Reject: ${what}` : "Reject"} />
            </button>
            <button
              type="button"
              aria-disabled={deck.length < 2 || undefined}
              onClick={() => act("skip", "press")}
              className={`${tapLinkClass} min-w-12 justify-center aria-disabled:cursor-not-allowed aria-disabled:opacity-50`}
            >
              Skip
            </button>
            {primary?.type === "link" ? (
              <Link
                href={primary.href}
                onClick={(e) => {
                  // A new tab keeps the deck; a plain press waits like any other yes.
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  act("yes", "press");
                }}
                data-yes
                aria-disabled={guarded === top?.key || undefined}
                className={primaryButtonClass}
              >
                <Named shown={primary.label} full={`${primary.label}: ${what}`} />
              </Link>
            ) : (
              <button
                type="button"
                data-yes
                aria-disabled={!primary || guarded === top?.key || undefined}
                onClick={() => act("yes", "press")}
                className={primary?.type === "decide" && primary.danger ? dangerButtonClass : primaryButtonClass}
              >
                <Named shown={primary?.label ?? "Approve"} full={top ? `${primary?.label ?? "Approve"}: ${what}` : "Approve"} />
              </button>
            )}
          </div>
          {stepOpen && reasonFor && (
            <div className="[&>div]:mt-0 [&>div]:border-t-0 [&>div]:pt-0">
              <AdminRejectStep
                id="review-deck-reason"
                fieldRef={fieldRef}
                reason={reason}
                onReason={setReason}
                busy={false}
                confirmLabel="Save reason"
                busyLabel="Saving…"
                // The reject is already made: these two only say whether a note goes with it.
                cancelLabel="No reason"
                confirmTone="primary"
                onCancel={cancelReason}
                onConfirm={() => finishReason(true)}
              />
            </div>
          )}
          <details hidden={!top} className="group mt-1 hidden text-[var(--color-ink-500)] sm:block">
            <summary
              className={`-mx-2 inline-flex min-h-12 cursor-pointer list-none items-center gap-1.5 rounded-[var(--radius-sm)] px-2 transition-colors duration-150 hover:bg-[var(--color-sage-100)] [&::-webkit-details-marker]:hidden ${focusRingClass}`}
            >
              Keyboard shortcuts
              <ChevronDown size={16} aria-hidden="true" className="shrink-0 transition-transform duration-150 group-open:rotate-180" />
            </summary>
            {/* Opens upward over the deck, so the bar and the card never jump. */}
            <ul className="elevation-2 absolute bottom-[calc(100%+20px)] left-0 rounded-[var(--radius-md)] border border-[var(--color-bone-200)] bg-white px-4 py-3">
              {SHORTCUTS.map(([keys, does]) => (
                <li key={does}>
                  {keys.map((k, i) => (
                    <span key={k}>
                      {i > 0 && " or "}
                      <kbd className="font-sans font-semibold text-[var(--color-ink-700)]">{k}</kbd>
                    </span>
                  ))}{" "}
                  {does}
                </li>
              ))}
            </ul>
          </details>
        </div>
      </footer>
      <p aria-live="polite" className="sr-only">
        {/* A lost decision is read out until the next decision acknowledges it. */}
        {lostText || said}
      </p>
    </dialog>
  );
}
