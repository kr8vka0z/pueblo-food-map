"use client";

/**
 * ProposalCard — one `change_proposals` row's review card: source/lane
 * badges, a per-change_type detail renderer, the right-hand public-card
 * preview, and the Approve/Reject actions. Extracted from
 * ProposalsReviewView.tsx (issue #674, "fold the Data refresh tab into
 * Places") — that component owned both this card AND the /admin/flags
 * queue's filter chips/bulk-approve UI; the queue itself is gone (its
 * chips/filters/bulk-approve moved into the Places tab's VenueListView +
 * ToReviewSummaryBox), but the SAME card renders in two places now: the
 * venue edit page's "Suggestions to review" box (SuggestionsBox.tsx, one
 * venue's own pending proposals) and, for a brand-new `add` proposal with
 * no existing venue row to attach to, above the prefilled
 * /admin/venues/new form.
 *
 * Prop shape changed from ProposalsReviewView's `venueLookup: Record<string,
 * VenueLookup>` map to a single, optional `venue` — every call site here
 * already knows exactly which one venue (if any) this card's proposal
 * targets, so a full lookup map was only ever needed by the old queue's
 * mixed list of many venues at once.
 *
 * Behavior change from the original card (issue #674's own spec): a
 * genuinely-new `add` proposal (no existing venue row — `venue` is
 * undefined) no longer shows a one-click Approve button here. Approving a
 * brand-new place now means opening it in the real "Add a venue" form first
 * (/admin/venues/new?proposal=<id>, prefilled via
 * adminVenueForm.ts's mapAddProposalToFormValues) so the admin can review
 * and fix fields before it's created — the old one-click Approve applied
 * `diff.after` completely unedited. This card still offers Reject for a bad
 * suggestion without opening the form. A RESTORE (`add` targeting an
 * existing archived venue — `venue.status === "archived"`) is unaffected:
 * the venue row already exists, so Approve here still works exactly as
 * before (POST .../approve, applyApprovedProposal's isRestore branch).
 */

import { busyButtonProps } from "@/components/formClasses";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { categoryLabels } from "@/lib/categories";
import { formatLastVerified } from "@/lib/adminVenues";
import { fieldLabel } from "@/lib/fieldLabels";
import { describeIrregularSchedule, formatSlot } from "@/lib/hours";
import { t } from "@/lib/i18n";
import { safeUrl } from "@/lib/safeUrl";
import VenueCard from "@/components/VenueCard";
import type { IrregularSchedule, Venue, VenueCategory, WeeklyHours } from "@/types/venue";
import { renameMetaOf, reviewableDiffFields, reviewLaneOf } from "@/lib/adminProposals";
import type {
  ChangeProposalRow,
  ParsedProposal,
  ProposalChangeType,
  ProposalSourceValue,
  ProposedDiff,
  ReviewLane,
} from "@/lib/adminProposals";
import type { VenueLookup } from "@/lib/adminVenueLookup";
import AdminConfirm, { AdminRejectStep, useAdminConfirm, useAdminStep } from "@/components/AdminConfirm";
import {
  cardClass,
  cardNameClass,
  dangerButtonClass,
  failureLineClass,
  fieldLabelClass,
  formatSubmittedAt,
  keepTogetherClass,
  linkClass,
  primaryButtonClass,
  secondaryButtonClass,
  tagClass,
  type TagTone,
} from "@/lib/adminCardStyles";

// ─── Shared styling (tags go through tagClass; tones carry the meaning) ────

// Exported: VenueListView.tsx reuses this SAME label map for its own source
// display, rather than a second copy that could drift from this one.
// calm = an ordinary data source; attention = needs a look (a broken link).
export const SOURCE_BADGE: Record<ProposalSourceValue, { label: string; tone: TagTone }> = {
  osm: { label: "OpenStreetMap", tone: "calm" },
  plentiful: { label: "Plentiful", tone: "calm" },
  link_health: { label: "Broken link", tone: "attention" },
  care_and_share: { label: "Care and Share", tone: "calm" },
  website: { label: "Venue website", tone: "calm" },
  usda_snap: { label: "USDA SNAP list", tone: "calm" },
  cdphe_wic: { label: "Colorado WIC list", tone: "calm" },
};

// Triage lanes (#543): needs a look, calm, or quiet.
export const LANE_BADGE: Record<ReviewLane, { label: string; tone: TagTone }> = {
  needs_human: { label: "Needs a human", tone: "attention" },
  likely_rename: { label: "Likely rename", tone: "calm" },
  likely_noise: { label: "Likely noise", tone: "quiet" },
};

const REMOVE_REASON_LABEL: Record<string, string> = {
  gone: "closed",
  temporarily_missing: "a scrape gap, still open",
  renamed_or_moved: "renamed or moved",
  unclear: "unclear",
};

const pct = (p: number) => `${Math.round(p * 100)}%`;

/**
 * One plain sentence from the stored Jev answers (triage_json), or null
 * when the row was never triaged.
 */
function triageSummary(row: Pick<ChangeProposalRow, "triage_json">): string | null {
  if (!row.triage_json) return null;
  type Answer = { noul?: number; choice?: string; probabilities?: Record<string, number> };
  let parsed: { answers?: Record<string, Answer> };
  try {
    parsed = JSON.parse(row.triage_json);
  } catch {
    return null;
  }
  const a = parsed.answers ?? {};
  if (typeof a.same_place?.noul === "number") return `Jev: ${pct(a.same_place.noul)} likely the same place under a new listing.`;
  if (typeof a.same_value?.noul === "number")
    return `Jev: ${pct(a.same_value.noul)} likely the same value, only written differently.`;
  const reason = a.remove_reason;
  if (reason?.choice) {
    const p = reason.probabilities?.[reason.choice];
    return `Jev's best guess: ${REMOVE_REASON_LABEL[reason.choice] ?? reason.choice}${typeof p === "number" ? ` (${pct(p)})` : ""}.`;
  }
  return null;
}

const CHANGE_TYPE_LABEL: Record<ProposalChangeType, string> = {
  add: "New venue",
  update: "Field update",
  remove: "Remove",
};

function capitalizeDay(day: string): string {
  return day.charAt(0).toUpperCase() + day.slice(1);
}

/**
 * Per-day hours summary shared by formatFieldValue (update diffs) and
 * AddDetails (new-venue proposals) — routes every slot through
 * @/lib/hours' formatSlot so an admin reads "9am – 5pm," never a raw
 * "09:00-17:00"/"9:00 AM - 5:00 PM" string or a dumped JSON object. Empty
 * (no days with slots) returns "(empty)", same convention as
 * formatFieldValue's other empty values.
 */
function formatHoursSummary(hours: WeeklyHours): string {
  const entries = Object.entries(hours).filter(([, slots]) => (slots ?? []).length > 0);
  if (entries.length === 0) return "(empty)";
  return entries
    .map(([day, slots]) => `${capitalizeDay(day)}: ${(slots ?? []).map(formatSlot).join(", ")}`)
    .join(" · ");
}

/** Renders one Venue field's value for the diff view — hours_weekly gets a compact per-day summary, everything else stringifies plainly. Empty/null/undefined renders as an explicit "(empty)" so a real value clearing to nothing reads clearly, not as a blank cell. Exported for the same reuse reason as SOURCE_BADGE above. */
export function formatFieldValue(field: string, value: unknown): string {
  // The tri-state columns (NULL unknown, 0 no, 1 yes) arrive in column form
  // from the SNAP/WIC list cards (scripts/refresh/benefitLists.ts).
  if (field === "accepts_snap" || field === "accepts_wic") {
    return value === 1 || value === true ? "Yes" : value === 0 || value === false ? "No" : "Not known";
  }
  if (value === null || value === undefined || value === "") return "(empty)";
  // The refresh pipeline stores hours in proposed_diff as D1's JSON text
  // (diffEngine's normalizers), hand-loaded proposals as parsed objects —
  // parse the text form so both read as a schedule, never raw JSON or
  // "[object Object]".
  if ((field === "hours_weekly" || field === "hours_irregular") && typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return value as string;
    }
  }
  if (field === "hours_weekly" && typeof value === "object") {
    return formatHoursSummary(value as WeeklyHours);
  }
  if (field === "hours_irregular" && Array.isArray(value)) {
    const lines = (value as IrregularSchedule[]).map((entry) => describeIrregularSchedule(entry, "en", t)).filter(Boolean);
    return lines.length > 0 ? lines.join(" · ") : "(empty)";
  }
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return String(value);
}

// ─── Component ──────────────────────────────────────────────────────────────

type ActionState = { status: "idle" } | { status: "submitting" } | { status: "error"; message: string };

export interface ProposalCardProps {
  proposal: ParsedProposal;
  /** The proposal's current target venue, or undefined for a genuinely-new `add` with no existing row. */
  venue?: VenueLookup;
}

export default function ProposalCard({ proposal, venue }: ProposalCardProps) {
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [rejectState, setRejectState] = useState<ActionState>({ status: "idle" });
  // Focus goes to the reason box on open and back to the button on Cancel
  // (#926); Escape does what Cancel does, except while the reject is being sent.
  const { open: rejectOpen, openStep: openReject, closeStep: closeReject, triggerRef: rejectRef, fieldRef: reasonRef } =
    useAdminStep({ busy: rejectState.status === "submitting", onCancel: cancelReject });
  const [approveState, setApproveState] = useState<ActionState>({ status: "idle" });
  // The removal approve asks on the page first (#926 decision 7): nothing is
  // posted until the confirm's own "Archive this venue" is pressed.
  const { asking, ask, cancel, triggerRef } = useAdminConfirm();

  const { row } = proposal;
  const { source, changeType, sourceBadge, venueName, isRestore, rename } = proposalFacts(proposal, venue);
  const reasonFieldId = `proposal-reject-reason-${row.id}`;
  // A brand-new `add` (no existing row at all) routes through the "Add a
  // venue" form instead of a one-click Approve here — see this file's own
  // header for why.
  const isNewPlace = changeType === "add" && !isRestore;
  const lane = reviewLaneOf(row, proposal.parseError ? null : proposal.diff);
  const laneBadge = LANE_BADGE[lane];

  async function postAction(path: "approve" | "reject", body?: unknown) {
    return fetch(`/api/admin/proposals/${row.id}/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
    });
  }

  // One body for Approve and Reject: the two differ only in path, request
  // body, which state they drive and the failure sentence.
  async function act(path: "approve" | "reject", body: unknown, setState: (s: ActionState) => void, failMessage: string) {
    // WHY both states: Approve and the Reject step each have their own, and
    // both stay pressable while the other runs (#926), so one decision at a
    // time is enforced here, not by the buttons.
    if (approveState.status === "submitting" || rejectState.status === "submitting") return;
    setState({ status: "submitting" });
    try {
      const res = await postAction(path, body);
      if (res.status === 200) {
        router.refresh();
        return;
      }
      const data = (await res.json().catch(() => null)) as { message?: string; handled?: boolean } | null;
      // handled: already approved, rejected, superseded or already on the
      // map — not a failure, so drop the card like a success would.
      if (data?.handled) {
        setState({ status: "idle" });
        router.refresh();
        return;
      }
      setState({ status: "error", message: data?.message ?? failMessage });
    } catch {
      setState({ status: "error", message: failMessage });
    }
  }

  async function handleApprove(failMessage = "This change was not applied. Try again.") {
    await act("approve", undefined, setApproveState, failMessage);
  }

  function cancelReject() {
    setReason("");
    setRejectState({ status: "idle" });
    closeReject();
  }

  async function handleConfirmReject() {
    // #675 fix: this used to post an empty {} body, silently dropping the
    // reason typed into the textarea just above — SubmissionCard.tsx's own
    // reject already sends { reason }; this card fell out of sync when it
    // was extracted from the old /admin/flags queue.
    await act("reject", { reason }, setRejectState, "This suggestion was not rejected. Try again.");
  }

  return (
    <div className={cardClass}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className={tagClass(sourceBadge.tone)}>{sourceBadge.label}</span>
          <span className={tagClass("quiet")}>
            {isRestore ? "Restore" : rename ? "Rename / move" : CHANGE_TYPE_LABEL[changeType] ?? changeType}
          </span>
          <span className={tagClass(laneBadge.tone)}>{laneBadge.label}</span>
        </div>
        {/* created_at + run_id — a reviewer working a real queue needs to know
            whether a card is from last night's run or one from weeks ago. */}
        <p className="text-xs text-[var(--color-ink-400)]">
          {formatSubmittedAt(row.created_at)} · run {row.run_id}
        </p>
      </div>

      <ProposalDetails proposal={proposal} venue={venue} />

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {!proposal.parseError && source === "link_health" && (
          <Link href={`/admin/venues/${row.target_venue_id}/edit?proposal=${row.id}`} className={primaryButtonClass}>
            Review &amp; fix link
          </Link>
        )}
        {!proposal.parseError && isNewPlace && (
          <Link href={`/admin/venues/new?proposal=${row.id}`} className={primaryButtonClass}>
            Review as new place
          </Link>
        )}
        {!proposal.parseError && source !== "link_health" && !isNewPlace && changeType !== "remove" && (
          <button
            type="button"
            onClick={() => handleApprove()}
            {...busyButtonProps(approveState.status === "submitting")}
            className={primaryButtonClass}
          >
            {approveState.status === "submitting" ? "Applying…" : rename ? "Approve rename" : "Approve"}
          </button>
        )}
        {!proposal.parseError && changeType === "remove" && (
          <>
            <button
              ref={triggerRef}
              type="button"
              hidden={asking}
              onClick={ask}
              disabled={approveState.status === "submitting"}
              className={dangerButtonClass}
            >
              Archive this venue
            </button>
            {asking && (
              <div className="w-full">
                <AdminConfirm
                  title={`Archive ${venueName}?`}
                  confirmLabel="Archive this venue"
                  busyLabel="Archiving…"
                  tone="danger"
                  busy={approveState.status === "submitting"}
                  error={approveState.status === "error" ? approveState.message : null}
                  onConfirm={() => handleApprove("The place was not archived. Try again.")}
                  onCancel={() => {
                    setApproveState({ status: "idle" });
                    cancel();
                  }}
                >
                  It stops showing on the public map at the next publish. Its record is kept, not deleted.
                </AdminConfirm>
              </div>
            )}
          </>
        )}
        {/* Hidden while the archive confirm is open: one decision at a time. */}
        <button ref={rejectRef} type="button" hidden={rejectOpen || asking} onClick={openReject} className={secondaryButtonClass}>
          Reject
        </button>
      </div>

      {/* The removal's own failure shows inside its confirm instead. */}
      {approveState.status === "error" && !asking && (
        <p role="alert" className={`mt-2 ${failureLineClass}`}>
          {approveState.message}
        </p>
      )}

      {rejectOpen && (
        <AdminRejectStep
          id={reasonFieldId}
          fieldRef={reasonRef}
          reason={reason}
          onReason={setReason}
          busy={rejectState.status === "submitting"}
          confirmLabel="Confirm reject"
          busyLabel="Rejecting…"
          onCancel={cancelReject}
          onConfirm={handleConfirmReject}
          error={rejectState.status === "error" ? rejectState.message : null}
        />
      )}
    </div>
  );
}

/** What ProposalCard and ProposalDetails both read off one proposal. */
function proposalFacts(proposal: ParsedProposal, venue: VenueLookup | undefined) {
  const { row } = proposal;
  const source = row.source as ProposalSourceValue;
  const changeType = row.change_type as ProposalChangeType;
  const sourceBadge = SOURCE_BADGE[source] ?? { label: row.source, tone: "quiet" as const };
  const afterName = !proposal.parseError && typeof proposal.diff.after?.name === "string" ? proposal.diff.after.name : undefined;
  const beforeName = !proposal.parseError && typeof proposal.diff.before?.name === "string" ? proposal.diff.before.name : undefined;
  const venueName = venue?.name ?? afterName ?? beforeName ?? row.target_venue_id;
  const isRestore = changeType === "add" && venue?.status === "archived";
  const rename = proposal.parseError ? null : renameMetaOf(proposal.diff);
  return { source, changeType, sourceBadge, venueName, isRestore, rename };
}

/**
 * The card's full detail (field diff, source notes, triage sentence, public
 * card preview) without its tags or buttons. Exported for the Places review
 * queue (ReviewQueue.tsx), which opens it in place under a row (#992).
 */
export function ProposalDetails({ proposal, venue, hidePlace = false }: ProposalCardProps & { hidePlace?: boolean }) {
  const { row } = proposal;
  const { source, changeType, sourceBadge, venueName, isRestore, rename } = proposalFacts(proposal, venue);
  const summary = triageSummary(row);
  // Container-aware layout: inside formPageBodyClass (672px) the preview
  // stacks below details with full width; inside wider containers (>=768px)
  // the two columns sit side-by-side without squeezing details.
  return (
    <div className="@container mt-3">
      <div className="flex flex-col gap-4 @3xl:flex-row @3xl:items-start">
        {/* data-testid: the preview column intentionally re-renders the
            venue's name/address/category via the real VenueCard — tests
            need to scope queries to one column or the other rather than
            asserting on now-legitimately-duplicated text. */}
        <div data-testid="proposal-detail" className="min-w-0 flex-1">
          {/* hidePlace: the review queue's card heading already shows the place. */}
          {!hidePlace && (
            <>
              <p className={cardNameClass}>{venueName}</p>
              {/* Address alongside the name — recognising the actual place, not just
                  matching an id, is what lets an admin judge the change at all. */}
              {venue?.address && <p className="text-sm text-[var(--color-ink-500)]">{venue.address}</p>}
              <p className="text-xs text-[var(--color-ink-400)]">{row.target_venue_id}</p>
            </>
          )}
          {rename && (
            <p className="mt-2 text-sm text-[var(--color-ink-700)]">
              {sourceBadge.label} stopped listing this place and started listing <span className="[overflow-wrap:anywhere]">{rename.to_id}</span> at
              the same spot or phone. Approving updates this venue in place, on the same page and link, with the new details below.
            </p>
          )}
          {summary && <p className="mt-2 text-xs text-[var(--color-ink-500)]">{summary}</p>}

          {proposal.parseError ? (
            <p className="mt-2 text-sm text-[var(--color-clay-700)]">
              Couldn&rsquo;t read details for this proposal. The stored data may be malformed. You can still
              reject it below.
            </p>
          ) : source === "link_health" ? (
            <LinkHealthDetails diff={proposal.diff} />
          ) : changeType === "remove" ? (
            <RemoveDetails name={venueName} venue={venue} sourceLabel={sourceBadge.label} reason={metaSummaryOf(proposal.diff)} />
          ) : changeType === "add" ? (
            <AddDetails diff={proposal.diff} sourceLabel={sourceBadge.label} isRestore={isRestore} />
          ) : (
            <FieldDiff diff={proposal.diff} sourceLabel={sourceBadge.label} />
          )}
          {!proposal.parseError && (
            <ProposalSourceNotes diff={proposal.diff} showSummary={changeType !== "remove"} sourceLabel={sourceBadge.label} />
          )}
        </div>

        {!proposal.parseError && source !== "link_health" && (
          <div data-testid="proposal-preview" className="min-w-0 @3xl:w-[320px] @3xl:shrink-0">
            <ProposalPreview changeType={changeType} diff={proposal.diff} venue={venue} venueId={row.target_venue_id} />
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Per-change_type detail rows ────────────────────────────────────────────

/**
 * Renders one already-formatted field value inline — the ONE shared place
 * every field value in this queue routes through, so a `url`/`phone` field
 * reads as a real link everywhere it's shown, not just the one call site
 * Kyle happened to review (staging review: a Website value rendered as
 * inert plain text). `url` reuses `safeUrl` (src/lib/safeUrl.ts) rather
 * than a fresh regex check — the same http(s)-only allowlist guard
 * BottomSheet/DesktopVenueWindow already apply to `venue.url`, since this
 * data comes from the exact same untrusted OSM/Plentiful sources. `phone`
 * is skipped when the value is the "(empty)" sentinel formatFieldValue
 * produces for a null/undefined/empty field — a `tel:(empty)` link would be
 * worse than no link. A web address may wrap anywhere (it has no spaces),
 * so it never blows out the card width; overflow-wrap:anywhere, not
 * break-all, so ordinary words beside it are not broken mid-word (#926).
 * The phone value is kept whole when it fits (keepTogetherClass) but may
 * wrap: the field is free text and can hold several numbers.
 */
function renderFieldValue(field: string | undefined, formatted: string): React.ReactNode {
  if (field === "url") {
    const href = safeUrl(formatted);
    if (href) {
      return (
        <a href={href} target="_blank" rel="noopener noreferrer" className={`${linkClass} [overflow-wrap:anywhere]`}>
          {formatted}
        </a>
      );
    }
  }
  if (field === "phone" && formatted !== "(empty)") {
    return (
      <a href={`tel:${formatted}`} className={`${linkClass} ${keepTogetherClass}`}>
        {formatted}
      </a>
    );
  }
  return formatted;
}

/** Plain "Label: value" row — same shape SubmissionsReviewView's own DetailRow uses, kept local since that file doesn't export it. `field` (optional) routes the value through renderFieldValue's url/phone link treatment. */
function DetailRow({ label, value, field }: { label: string; value: string; field?: string }) {
  return (
    <p className="text-sm text-[var(--color-ink-700)]">
      <span className={fieldLabelClass}>{label}: </span>
      {renderFieldValue(field, value)}
    </p>
  );
}

/**
 * `venue` (the current D1 row) is normally present — a remove proposal
 * targets a venue that still exists (that's the point) — but stays optional
 * so this never throws on a stray lookup miss. Address is NOT repeated here
 * — the card header (above this component) already shows it for every
 * non-`add` card, same source, so a second copy would just be visual noise
 * on the one card type that most needs its message to stand out. Names
 * `sourceLabel` explicitly ("OpenStreetMap no longer lists...") instead of
 * the old source-less "this source" — a reviewer with several sources in
 * the queue at once needs to know which one dropped it.
 */
function RemoveDetails({
  name,
  venue,
  sourceLabel,
  reason,
}: {
  name: string;
  venue: VenueLookup | undefined;
  sourceLabel: string;
  /** meta.summary, when the proposal says WHY (a hand-checked 'website' fix) instead of "no longer listed". */
  reason?: string;
}) {
  return (
    <div className="mt-2 space-y-1">
      {venue && <DetailRow label="Category" value={categoryLabels[venue.category as VenueCategory] ?? venue.category} />}
      <p className="text-sm text-[var(--color-ink-700)]">
        {reason ?? <>{sourceLabel} no longer lists &ldquo;{name}&rdquo;.</>} Archiving keeps its record: it stops
        appearing on the public map but is never deleted.
      </p>
    </div>
  );
}

/**
 * No address row for the same reason RemoveDetails drops it — the card
 * header already shows it. The dead URL still renders as a real link (via
 * renderFieldValue) rather than plain text — a 404 at the last scheduled
 * check doesn't mean the site is down right now, and letting the reviewing
 * admin click through to verify before fixing anything is exactly the
 * judgment call this queue exists for.
 */
function LinkHealthDetails({ diff }: { diff: ProposedDiff }) {
  const deadUrl = typeof diff.before?.url === "string" ? diff.before.url : null;
  const httpStatus = typeof diff.meta?.http_status === "number" ? diff.meta.http_status : null;
  const checkedAt = typeof diff.meta?.checked_at === "string" ? diff.meta.checked_at : null;
  return (
    <p className="mt-2 text-sm text-[var(--color-ink-700)]">
      {deadUrl ? (
        <>
          This place&rsquo;s website ({renderFieldValue("url", deadUrl)}) returned{" "}
          {httpStatus ?? "an error"} on the last check
          {checkedAt ? `, ${formatSubmittedAt(checkedAt)}` : ""}.
        </>
      ) : (
        "This place’s website was flagged as unreachable on the last check."
      )}
    </p>
  );
}

/**
 * `add` proposals (diffEngine.ts's buildProposal) always carry `before:
 * null` — there is no existing D1 row to diff against, so a before/after
 * table has nothing on the "before" side to show. The full proposed record
 * lives entirely in `diff.after`; this renders it directly, explicitly
 * marked as not yet on the public map, rather than routing it through
 * FieldDiff (which would render every field as "(empty) → value," reading
 * like a diff of a blank record instead of a new venue to review).
 */
function AddDetails({ diff, sourceLabel, isRestore }: { diff: ProposedDiff; sourceLabel: string; isRestore: boolean }) {
  const after = (diff.after ?? {}) as Partial<Venue>;
  const categoryLabel = after.category ? (categoryLabels[after.category as VenueCategory] ?? after.category) : undefined;
  const hoursSummary =
    after.hours_weekly && Object.keys(after.hours_weekly).length > 0 ? formatHoursSummary(after.hours_weekly) : undefined;

  return (
    <div className="mt-2 space-y-1">
      <p className="text-sm font-medium text-[var(--color-clay-700)]">
        {isRestore
          ? `${sourceLabel} lists this place again. It is not currently shown on the map.`
          : `Found by ${sourceLabel}. Not currently on the map.`}
      </p>
      {after.address && <DetailRow label="Address" value={after.address} />}
      {categoryLabel && <DetailRow label="Category" value={categoryLabel} />}
      {after.phone && <DetailRow label="Phone" value={after.phone} field="phone" />}
      {after.url && <DetailRow label="Website" value={after.url} field="url" />}
      {hoursSummary && <DetailRow label="Hours" value={hoursSummary} />}
    </div>
  );
}

function FieldDiff({ diff, sourceLabel }: { diff: ProposedDiff; sourceLabel: string }) {
  // last_verified is a pure freshness stamp, not a field an admin needs to
  // eyeball in a before/after table — every add/update proposal carries it,
  // so showing it as a full diff row would visually bury the field that
  // actually matters. A freshness-only proposal (fields_changed ===
  // ["last_verified"]) gets its own short-circuit message instead. `id` is
  // excluded too (an `add` proposal's fields_changed always includes it,
  // straight off Object.keys(incoming venue) in diffEngine.ts) — the card
  // header already shows the target id directly under the venue name.
  // reviewableDiffFields (adminProposals.ts) is the shared selection —
  // VenueListView.tsx's compact diff summary reads the same set.
  const reviewFields = reviewableDiffFields(diff);

  // A Care and Share review-only card says what it's asking in
  // ProposalSourceNotes; "no other details changed" would read as a plain
  // confirmation.
  if (reviewFields.length === 0 && (diff.meta?.match || diff.meta?.needs_review)) return null;
  if (reviewFields.length === 0) {
    // WHY name the source and date rather than the old source-less
    // "Confirmed still present at the source": that sentence is this
    // card's ENTIRE information content on a freshness-only proposal (the
    // common case in a real run) — omitting who checked and when left
    // nothing for a reviewer to actually verify.
    const verifiedAt = typeof diff.after?.last_verified === "string" ? diff.after.last_verified : undefined;
    return (
      <p className="mt-2 text-sm text-[var(--color-ink-500)]">
        Confirmed still present by {sourceLabel}
        {verifiedAt ? ` on ${formatLastVerified(verifiedAt)}` : ""}. No other details changed.
      </p>
    );
  }

  const before = (diff.before ?? {}) as Record<string, unknown>;
  const after = (diff.after ?? {}) as Record<string, unknown>;

  return (
    <dl className="mt-2 space-y-1.5">
      {reviewFields.map((field) => (
        <div key={field} className="text-sm">
          <dt className={fieldLabelClass}>{fieldLabel(field)}</dt>
          <dd className="text-[var(--color-ink-700)]">
            {/* Only the "after" (resulting) value becomes a link — the
                struck-through "before" value is being replaced, not
                something worth clicking through to. */}
            <span className="text-[var(--color-clay-700)] line-through decoration-1">
              {formatFieldValue(field, before[field])}
            </span>{" "}
            <span aria-hidden>→</span>{" "}
            <span className="font-medium text-[var(--color-sage-700)]">
              {renderFieldValue(field, formatFieldValue(field, after[field]))}
            </span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

// ─── Source notes + venue pins (Venue Data Rebuild step 1) ─────────────────

/** meta.summary as a string, or undefined. */
function metaSummaryOf(diff: ProposedDiff): string | undefined {
  return typeof diff.meta?.summary === "string" ? diff.meta.summary : undefined;
}

interface PinNote {
  field: string;
  pinned_at: string;
  note: string | null;
  age_days: number;
  stale: boolean;
}

/** meta.pins (scripts/refresh/proposalSql.ts's PinMeta), defensively read: a malformed entry is skipped, never thrown on. */
function pinsOf(diff: ProposedDiff): PinNote[] {
  const raw = diff.meta?.pins;
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (p): p is PinNote => !!p && typeof p.field === "string" && typeof p.pinned_at === "string" && typeof p.age_days === "number",
  );
}

/**
 * Why this change was proposed (meta.summary + meta.source_url, on
 * hand-checked fixes) and, more importantly, any detail the venue itself
 * told us that this change would overwrite (meta.pins) — shown beside the
 * change so Kyle weighs the venue's word against the source's.
 */
function ProposalSourceNotes({ diff, showSummary, sourceLabel }: { diff: ProposedDiff; showSummary: boolean; sourceLabel: string }) {
  const summary = showSummary ? metaSummaryOf(diff) : undefined;
  const sourceUrl = typeof diff.meta?.source_url === "string" ? diff.meta.source_url : undefined;
  const pins = pinsOf(diff);
  // A SNAP/WIC list card has its own sentence; the Care and Share notes
  // would read its needs_review as "we couldn't read their hours".
  const list = benefitListNotesOf(diff, sourceLabel);
  const cas = list ? null : careAndShareNotesOf(diff);
  if (!summary && !sourceUrl && pins.length === 0 && !cas && !list) return null;
  return (
    <div className="mt-2 space-y-1.5">
      {list}
      {cas}
      {summary && <p className="text-sm text-[var(--color-ink-700)]">{summary}</p>}
      {sourceUrl && (
        <p className="text-xs text-[var(--color-ink-500)]">
          Source: {renderFieldValue("url", sourceUrl)}
        </p>
      )}
      {pins.map((p) => (
        <p
          key={p.field}
          className="rounded-[var(--radius-md)] bg-[var(--color-clay-100)] px-2 py-1.5 text-sm text-[var(--color-clay-700)]"
        >
          {/* The field's own label leads, as written ("Accepts SNAP", "Phone"), so the
              sentence reads the same for every field (#926). */}
          <span className="font-medium">{fieldLabel(p.field)}</span>: the venue told us this itself on{" "}
          {formatLastVerified(p.pinned_at.slice(0, 10))}
          {p.note ? ` (${p.note})` : ""}.
          {/* A "not on the list" card changes nothing, so there is no source-over-venue choice to warn about. */}
          {(diff.meta?.benefit_list as { finding?: unknown } | undefined)?.finding === "not_listed"
            ? ""
            : p.stale
              ? " That was over a year ago, so this change may be right; renew the pin if the venue confirms again."
              : " Approve only if you trust this source over the venue."}
        </p>
      ))}
    </div>
  );
}

/** meta.benefit_list, as scripts/refresh/benefitLists.ts writes it. */
interface BenefitListNote {
  field?: string;
  finding?: string;
  entry?: { name?: string; address?: string; name_score?: number; same_street?: boolean; distance_m?: number | null };
}

/**
 * SNAP/WIC list cards (Venue Data Rebuild step 4): which list said what, and
 * the date of the download, so Kyle can check the same list himself. Null
 * for every other card. Defensive reads, like careAndShareNotesOf.
 */
function benefitListNotesOf(diff: ProposedDiff, sourceLabel: string): React.ReactNode {
  const b = (diff.meta?.benefit_list ?? null) as BenefitListNote | null;
  if (!b || typeof b.finding !== "string" || typeof b.field !== "string") return null;
  const fetched = typeof diff.meta?.fetched_at === "string" ? diff.meta.fetched_at.slice(0, 10) : null;
  const list = `${sourceLabel}${fetched ? `, downloaded ${formatLastVerified(fetched)}` : ""}`;
  const tick = fieldLabel(b.field);
  const changesTick = diff.fields_changed.includes(b.field);
  const e = b.entry;
  const evidence = e
    ? [
        typeof e.distance_m === "number" ? `${e.distance_m} m away` : null,
        typeof e.name_score === "number" ? `name match ${e.name_score}` : null,
        e.same_street ? "same street number" : null,
      ].filter(Boolean)
    : [];
  const listing = e?.name ? `"${e.name}"${e.address ? `, ${e.address}` : ""}${evidence.length ? ` (${evidence.join(", ")})` : ""}` : "this place";
  return (
    <p className="text-sm text-[var(--color-ink-700)]">
      {b.finding === "listed" && <>The {list}, has this place as {listing}. Approving sets {tick} to Yes.</>}
      {b.finding === "maybe_listed" && !changesTick && (
        <>
          Not sure this is the same place: the {list}, has {listing}, and it also looks like another of our places. The map already says
          {" "}{tick}: Yes, and approving changes nothing but links this listing to this place. If it isn&apos;t this place, check with the
          store and reject. Either way this card won&apos;t come back.
        </>
      )}
      {b.finding === "maybe_listed" && changesTick && (
        <>
          Not sure this is the same place: the {list}, has {listing}. Approve only if it is, which sets {tick} to Yes. Rejecting means
          this match isn&apos;t asked again.
        </>
      )}
      {b.finding === "not_listed" && (
        <>
          This place isn&apos;t on the {list}, but the map says {tick}: Yes. Nothing has changed. Check with the store, approve if it
          still does, and if it doesn&apos;t, edit the venue to untick it and reject this. Either way this card won&apos;t come back.
        </>
      )}
    </p>
  );
}

/** One unconfirmed Care and Share listing, as careAndShare.ts writes it into meta.match. */
interface CasListing {
  upstream_id?: string;
  name?: string;
  address?: string;
  distance_m?: number;
  name_score?: number;
  same_phone?: boolean;
}

function describeListing(l: CasListing): string {
  const parts = [
    typeof l.distance_m === "number" ? `${l.distance_m} m away` : null,
    typeof l.name_score === "number" ? `name match ${l.name_score}` : null,
    l.same_phone === true ? "same phone" : l.same_phone === false ? "phone doesn't match or isn't listed" : null,
  ].filter(Boolean);
  return `"${l.name ?? l.upstream_id ?? "a listing"}"${l.address ? `, ${l.address}` : ""}${parts.length ? ` (${parts.join(", ")})` : ""}`;
}

/**
 * Care and Share (Venue Data Rebuild step 2) review notes: which listing the
 * pipeline wasn't sure is this venue (meta.match), why it couldn't read the
 * schedule (meta.needs_review), and the schedule in Care and Share's own
 * words (meta.schedule_text). Defensive reads — a malformed meta shows less,
 * never throws.
 */
function careAndShareNotesOf(diff: ProposedDiff): React.ReactNode {
  const meta = diff.meta ?? {};
  const match = (meta.match ?? null) as (CasListing & { listings?: CasListing[] }) | null;
  const newAlias = (meta.new_alias ?? null) as CasListing | null;
  const reasons = Array.isArray(meta.needs_review) ? meta.needs_review.filter((r): r is string => typeof r === "string") : [];
  const scheduleText = typeof meta.schedule_text === "string" && meta.schedule_text ? meta.schedule_text : null;
  if (!match && !newAlias && reasons.length === 0 && !scheduleText) return null;
  const listings = match && Array.isArray(match.listings) ? match.listings : null;
  return (
    <>
      {match && listings && (
        <div className="text-sm text-[var(--color-ink-700)]">
          <p>
            Care and Share lists {listings.length} places that look like this one. Approve if they are all this venue. Rejecting means
            neither listing is proposed again, so if one is really a separate place, add it by hand.
          </p>
          <ul className="ml-4 list-disc">
            {listings.map((l, i) => (
              <li key={l.upstream_id ?? i}>{describeListing(l)}</li>
            ))}
          </ul>
        </div>
      )}
      {match && !listings && (
        <p className="text-sm text-[var(--color-ink-700)]">
          Is this Care and Share&apos;s listing {describeListing(match)}? Approve to link them; this change applies too.
        </p>
      )}
      {newAlias && (
        <p className="text-sm text-[var(--color-ink-700)]">
          <span className="font-medium">New link:</span> matched to Care and Share&apos;s listing {describeListing(newAlias)} for the
          first time. Rejecting this also removes the link.
        </p>
      )}
      {reasons.length > 0 && (
        <p className="text-sm text-[var(--color-ink-700)]">
          We couldn&apos;t read their hours exactly ({reasons.join("; ")}), so no hours change is proposed. Update the hours by hand
          if needed. Approve or reject, and this won&apos;t come back until their schedule changes.
        </p>
      )}
      {scheduleText && (
        <div className="text-xs text-[var(--color-ink-500)]">
          <p className={fieldLabelClass}>Care and Share&apos;s hours, in their words</p>
          <p className="whitespace-pre-line">{scheduleText}</p>
        </div>
      )}
    </>
  );
}

// ─── Right-hand preview: the real public venue card, fed proposed data ────

/**
 * Builds the Venue object handed to the real VenueCard for the preview
 * column — `after` merged OVER the current venue so an `update` proposal
 * shows the RESULTING card, not today's. `add` proposals carry a full
 * `after` record already (diffEngine.ts's buildProposal never emits a
 * partial add); `remove` calls this with `after: null` (a remove proposal
 * carries no field diff — diffEngine always writes `fields_changed: []` for
 * it) to preview today's card unmodified, with the "will disappear" framing
 * handled entirely by the caller, not here.
 *
 * Only `name`/`category`/`address` are required to return a real Venue —
 * the three fields VenueCard actually renders. `lat`/`lng`/`source`/
 * `last_verified` are required by the Venue TYPE but never read by
 * VenueCard's own render, so a missing value there defaults rather than
 * blocking the whole preview — an `add` proposal's diff, for instance,
 * doesn't carry `source` (only `change_proposals.source`, a different
 * column, does), and there's no existing venue row for a brand-new venue to
 * fall back to.
 *
 * Returns null when even that minimum isn't met (a stray lookup miss on an
 * `update`/`remove`, or a malformed proposal) — same fail-soft posture as
 * this file's other per-row defensive branches (parseError, RemoveDetails'
 * optional venue) rather than crashing the card on bad data.
 */
function buildPreviewVenue(venue: VenueLookup | undefined, after: Partial<Venue> | null | undefined, id: string): Venue | null {
  const base: Partial<Venue> = venue
    ? {
        id,
        name: venue.name,
        category: venue.category as VenueCategory,
        lat: venue.lat,
        lng: venue.lng,
        address: venue.address,
        hours_weekly: venue.hours_weekly ?? undefined,
        hours_irregular: venue.hours_irregular ?? undefined,
        accepts_snap: venue.accepts_snap,
        accepts_wic: venue.accepts_wic,
        phone: venue.phone ?? undefined,
        url: venue.url ?? undefined,
        source: venue.source,
        last_verified: venue.last_verified,
      }
    : {};
  const merged: Partial<Venue> = { ...base, ...(after ?? {}), id };
  // The refresh pipeline stores proposed hours as D1's JSON text (see
  // formatValue above); VenueCard needs the parsed shape (#940). Text that
  // isn't JSON, or empty text, previews as no hours rather than crashing.
  for (const field of ["hours_weekly", "hours_irregular"] as const) {
    const value: unknown = merged[field];
    if (typeof value !== "string") continue;
    try {
      merged[field] = value ? JSON.parse(value) : undefined;
    } catch {
      merged[field] = undefined;
    }
  }

  if (!merged.name || !merged.category || !merged.address) return null;

  return {
    ...merged,
    name: merged.name,
    category: merged.category,
    address: merged.address,
    lat: merged.lat ?? 0,
    lng: merged.lng ?? 0,
    source: merged.source ?? "",
    last_verified: merged.last_verified ?? "",
  } as Venue;
}

/**
 * Right-hand preview panel — Kyle's staging review: "it would be nice if
 * there was a full preview on the right hand side that showed what the new
 * venue card was going to look like. easier to catch errors that way."
 * Renders the SAME public VenueCard component src/components/ListView.tsx
 * uses for the real /list row, fed buildPreviewVenue()'s merged data — not
 * a hand-rolled lookalike, so what an admin sees here is exactly what the
 * public map renders once approved.
 *
 * `inert` (not just visual dimming) on the wrapping `<ul>`: VenueCard's
 * root is a real focusable `<button>` — leaving it focusable while visually
 * inert would be a keyboard trap to a control that does nothing, and
 * `aria-hidden` on a focusable descendant is the WCAG anti-pattern the
 * native `inert` attribute exists specifically to avoid (it removes the
 * subtree from focus AND the accessibility tree together). This preview is
 * context, not a second set of controls — Approve/Reject below stay the
 * card's only actions.
 */
function ProposalPreview({
  changeType,
  diff,
  venue,
  venueId,
}: {
  changeType: ProposalChangeType;
  diff: ProposedDiff;
  venue: VenueLookup | undefined;
  venueId: string;
}) {
  const isRemove = changeType === "remove";
  const previewVenue = buildPreviewVenue(venue, isRemove ? null : diff.after, venueId);

  return (
    <div>
      <p className={`${fieldLabelClass} mb-2`}>Preview on the public map</p>
      {previewVenue ? (
        <ul
          inert
          className={
            "overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-bone-200)] bg-white " +
            (isRemove ? "opacity-50 grayscale" : "")
          }
        >
          <VenueCard venue={previewVenue} isSelected={false} onClick={() => {}} headingLevel={4} />
        </ul>
      ) : (
        <p className="text-sm text-[var(--color-ink-500)]">Not enough data to preview this change.</p>
      )}
      {isRemove && previewVenue && (
        <p className="mt-2 text-sm font-medium text-[var(--color-clay-700)]">
          This place will no longer appear on the public map.
        </p>
      )}
    </div>
  );
}
