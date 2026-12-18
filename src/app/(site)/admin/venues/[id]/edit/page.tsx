/**
 * /admin/venues/[id]/edit — admin-gated "Edit a venue" page,
 * plus the "Remove from map" (archive) action (#255); `?proposal=<id>`
 * link_health review context added #390.
 *
 * Same auth chain as /admin and /admin/venues/new (AGENTS.md "Admin
 * authentication"): getAdminDb() verifies the caller's Better Auth session
 * before this page renders anything, failing closed on AccessDeniedError
 * (handlePageAuthError: login redirect or Next's forbidden()). Unlike the create
 * page, this one DOES have something to SELECT — the existing venue row —
 * so getAdminDb() here serves both the auth gate AND the read, same shape
 * as /admin's own list query. A missing/unknown id calls Next's notFound()
 * (a real 404), same control-flow convention as /venue/[id]/page.tsx.
 *
 * Renders AddVenueForm in edit mode (venueId + the row mapped to
 * initialValues via src/lib/adminVenueForm.ts's mapVenueRowToFormValues) and
 * ArchiveVenueButton underneath in a "Danger zone" section — two independent
 * Client Components, each owning its own mutation (PATCH vs. archive POST)
 * and its own success/error/redirect handling; this Server Component's only
 * job is the auth gate, the row fetch, and page chrome.
 *
 * params and searchParams are both Promises in Next.js 16 App Router — must
 * be awaited (same convention as /venue/[id]/page.tsx and
 * /admin/venues/new/page.tsx).
 *
 * #390: `?proposal=<id>` is a link_health hand-off (originally from the now-
 * folded-into-Places /admin/flags queue, #674) — a link_health proposal
 * intentionally has no Approve button on its ProposalCard (a dead-URL
 * observation isn't safe to blindly apply; see ProposalCard.tsx's own
 * header), only a "Review & fix link" navigation link. That card is one of
 * potentially several this page's own SuggestionsBox renders below (#674:
 * every pending proposal targeting this venue, not just a link_health one);
 * resolveLinkHealthProposalContext() below is a SEPARATE, narrower resolver
 * that only powers the banner + AddVenueForm's `proposalId` prop for the
 * ONE proposal `?proposal=` names — matched against THIS venue
 * (`target_venue_id === id`), any failure degrading to the plain page —
 * and when accepted threads the proposal id
 * through as AddVenueForm's `proposalId` prop (that component's header
 * explains the PATCH-time approval), plus renders the dead URL + last-seen
 * HTTP status in a banner so the admin has context before editing.
 *
 * #674: SuggestionsBox (rendered below, right under the page title) shows
 * EVERY pending change_proposals row targeting this venue as its own card —
 * see resolvePendingProposals() below and SuggestionsBox.tsx's own header.
 *
 * #675 ("fold the Review queue into Places"): resolvePendingSubmissions()
 * below adds every pending `public_submissions` "closure" row targeting
 * this venue to the SAME box, as its own ReviewItem — a "new_venue"
 * submission never targets an existing venue (target_venue_id is NULL for
 * that kind) so it can never appear here; it keeps its own
 * /admin/venues/new?submission=<id> hand-off unchanged (VenueListView.tsx's
 * "Suggested new place" row). A closure report is resolved from its own
 * card in this box (SubmissionCard's "Mark done"); removing the place, if
 * the report says it's really gone, is the plain "Remove from map" below.
 *
 * #265: passes `venue.updated_at` straight through to AddVenueForm's
 * `expectedUpdatedAt` prop — the optimistic-concurrency precondition PATCH
 * /api/admin/venues/[id] checks on save (see that route's + AddVenueForm's
 * own headers). This SELECT above is the ONLY place that value is read, so
 * it's always exactly what PATCH itself will re-check against.
 *
 * Blessing Boxes slice 2: when `venue.category === 'blessing_box'`,
 * loadAllCheckinsForBox() loads every check-in for this box (visible, hidden,
 * and 'problem' reports alike — see that function's own header) and
 * renders BoxCheckinsAdminPanel beside the form from 1024 (under it on a
 * narrower screen, with jump links under the title; #992), so hide/unhide and
 * 'problem' report review live on the same screen as the rest of a box's
 * admin data. It degrades to [] like the other resolvers — a D1 read
 * failure here must never take down the whole edit page.
 *
 * #677: for the same `blessing_box` check, resolveBoxReviewItems() loads
 * this box's own pending/flagged photos and pending sponsor requests, shown
 * right under the title in BoxReviewBox.tsx's "Things to review" box. See
 * that resolver's own
 * header for why this reuses the tab's existing loaders rather than a new
 * query.
 *
 * #673 pt.3: resolveWaitingToPublishChanges() renders the "Waiting to
 * publish" box (WaitingToPublishBox.tsx) right under the page title for a
 * place displayStatusOf() (src/lib/adminVenues.ts) reads as
 * `live_edits_waiting` — never for a draft, an unedited live place, an
 * archived place, a blessing box, or (on staging) anything at all, since
 * those are exactly the states that function returns for. Field-level
 * diffs come from diffPublishedFields() (compares this D1 row against its
 * src/data/published-venues.ts entry); "who changed it" comes from
 * attributeFieldChange() reading audit_log + change_proposals — see both
 * functions' own headers in adminVenues.ts for the exact rules. Same
 * degrade-to-empty shape as the other resolvers on this page: any D1
 * failure here must never take down the rest of the edit page, so it falls
 * back to naming the venue's own `updated_by` for every field rather than
 * throwing.
 */

import { cache } from "react";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import Link from "next/link";
import { getCloudflareContext } from "@/lib/cloudflareContext";
import { getAdminDb } from "@/lib/adminDb";
import { handlePageAuthError } from "@/lib/adminAuthErrors";
import { loadAdminNavCounts } from "@/lib/adminNavCounts";
import AdminNav from "@/components/AdminNav";
import AddVenueForm from "@/components/AddVenueForm";
import ArchiveVenueButton from "@/components/ArchiveVenueButton";
import BoxCheckinsAdminPanel from "@/components/BoxCheckinsAdminPanel";
import HostAlertsAdminPanel from "@/components/HostAlertsAdminPanel";
import WaitingToPublishBox, { type WaitingToPublishChange } from "@/components/WaitingToPublishBox";
import {
  adminShellWidthClass,
  clayNoticeClass,
  formPageBodyClass,
  formWithSidePanelBodyClass,
  pageTitleClass,
  sectionDividerClass,
  sectionTitleClass,
  tagClass,
  tapLinkClass,
  type TagTone,
} from "@/lib/adminCardStyles";
import SuggestionsBox from "@/components/SuggestionsBox";
import BoxReviewBox from "@/components/BoxReviewBox";
import { mapVenueRowToFormValues } from "@/lib/adminVenueForm";
import { parseProposalRow, type ChangeProposalRow, type ParsedProposal } from "@/lib/adminProposals";
import { parseSubmissionRow, type ReviewItem } from "@/lib/publicSubmissions";
import { loadAllCheckinsForBox, type AdminCheckinRow } from "@/lib/blessingBoxes";
import { loadHostSubscriptions } from "@/lib/boxAlerts";
import { loadReviewQueue, type AdminBoxPhotoRow } from "@/lib/boxPhotos";
import { loadPendingAdopters, type AdminBoxAdopterRow } from "@/lib/boxAdopters";
import { toVenueLookup } from "@/lib/adminVenueLookup";
import {
  buildPublishedVenueById,
  DISPLAY_STATUS_LABELS,
  displayStatusOf,
  diffPublishedFields,
  attributeFieldChange,
  type VenueAuditEntry,
  type AdminDisplayStatus,
  type ApprovedProposalMark,
} from "@/lib/adminVenues";
import { isProductionWorker } from "@/lib/publishVenues";
import type { AdminVenueRow, Venue } from "@/types/venue";
import type { PublicSubmissionRow } from "@/lib/publicSubmissions";
import { adminPageMetadata } from "@/lib/site";

interface LinkHealthProposalContext {
  proposalId: number;
  /** null when the stored diff failed to parse, or carried no url/http_status — the banner falls back to generic copy. */
  deadUrl: string | null;
  httpStatus: number | null;
}

/**
 * Resolves `?proposal=<id>` to a link_health review context, or null on ANY
 * failure mode: param absent/non-integer, no matching pending link_health row, a
 * `target_venue_id` that doesn't match THIS venue, or a D1 read failure
 * (wrapped so it degrades to the plain edit page rather than 500ing it).
 */
async function resolveLinkHealthProposalContext(
  db: D1Database,
  venueId: string,
  rawProposalParam: string | undefined,
): Promise<LinkHealthProposalContext | null> {
  if (!rawProposalParam) return null;

  const proposalId = Number(rawProposalParam);
  if (!Number.isInteger(proposalId) || proposalId <= 0) return null;

  try {
    const row = await db
      .prepare("SELECT * FROM change_proposals WHERE id = ? AND source = 'link_health' AND status = 'pending'")
      .bind(proposalId)
      .first<ChangeProposalRow>();
    if (!row || row.target_venue_id !== venueId) return null;

    const parsed = parseProposalRow(row);
    if (parsed.parseError) return { proposalId, deadUrl: null, httpStatus: null };

    const httpStatus = typeof parsed.diff.meta?.http_status === "number" ? parsed.diff.meta.http_status : null;
    const deadUrl = typeof parsed.diff.before?.url === "string" ? parsed.diff.before.url : null;
    return { proposalId, deadUrl, httpStatus };
  } catch {
    return null; // a D1 failure here must never crash the edit page itself
  }
}

/**
 * #677: this box's own pending/flagged photos and pending sponsor requests,
 * for the "Things to review" box (BoxReviewBox.tsx). Reuses the SAME
 * loaders the /admin/boxes tab's summary and column read
 * (loadReviewQueue/loadPendingAdopters), filtered client-side to this one
 * venue — no new SQL, same "ponytail" reasoning as adminBoxes.ts's own
 * D1_MAX_BOUND_PARAMS note: this app's real box/queue volume never
 * approaches the size where "filter the full queue in memory" would cost
 * anything over a dedicated WHERE clause, so a second dedicated query isn't
 * worth adding. Same degrade-to-empty shape as this file's other optional
 * resolvers — a D1 failure here must never take down the rest of the edit
 * page.
 */
async function resolveBoxReviewItems(
  db: D1Database,
  venueId: string,
): Promise<{ photos: AdminBoxPhotoRow[]; adopters: AdminBoxAdopterRow[] }> {
  try {
    const [allPhotos, allAdopters] = await Promise.all([loadReviewQueue(db), loadPendingAdopters(db)]);
    return {
      photos: allPhotos.filter((p) => p.venue_id === venueId),
      adopters: allAdopters.filter((a) => a.venue_id === venueId),
    };
  } catch {
    return { photos: [], adopters: [] };
  }
}

/**
 * #674: every PENDING `change_proposals` row targeting this venue, newest
 * first — the SuggestionsBox at the top of this page. Same degrade-to-empty
 * shape as this file's other optional resolvers — a D1 failure here must never take down the
 * rest of the edit page, and a plain [] is exactly what SuggestionsBox
 * already renders nothing for.
 */
async function resolvePendingProposals(db: D1Database, venueId: string): Promise<ParsedProposal[]> {
  try {
    const result = await db
      .prepare("SELECT * FROM change_proposals WHERE target_venue_id = ? AND status = 'pending' ORDER BY created_at DESC")
      .bind(venueId)
      .all<ChangeProposalRow>();
    return result.results.map(parseProposalRow);
  } catch {
    return [];
  }
}

/**
 * #675: every PENDING `public_submissions` "closure" row targeting this
 * venue, newest first — same query shape and degrade-to-empty posture as
 * resolvePendingProposals() above (a D1 failure here must never take down
 * the rest of the edit page). `kind = 'closure'` only: a "new_venue" row's
 * target_venue_id is always NULL (migrations/0002's own schema comment), so
 * it could never match this WHERE clause anyway — the filter is explicit
 * here for readability, not because it changes what rows come back.
 */
async function resolvePendingSubmissions(db: D1Database, venueId: string) {
  try {
    const result = await db
      .prepare(
        "SELECT * FROM public_submissions WHERE target_venue_id = ? AND status = 'pending' AND kind = 'closure' ORDER BY created_at DESC",
      )
      .bind(venueId)
      .all<PublicSubmissionRow>();
    return result.results.map(parseSubmissionRow);
  } catch {
    return [];
  }
}

/**
 * Resolves the "Waiting to publish" box's data for `venue`, or null when it
 * shouldn't render at all — see this file's own header for the full
 * reasoning. Only ever called for a place whose status is already known to
 * be `live_edits_waiting` (the caller checks first), so a null return here
 * means "the diff came back empty" (shouldn't happen, but never worth a
 * crash) rather than "this place doesn't qualify."
 */
async function resolveWaitingToPublishChanges(
  db: D1Database,
  venue: AdminVenueRow,
  published: Venue | undefined,
  viewerEmail: string,
): Promise<WaitingToPublishChange[]> {
  const diffs = diffPublishedFields(venue, published);
  if (diffs.length === 0) return [];

  try {
    const [auditResult, proposalsResult] = await Promise.all([
      db
        .prepare(
          "SELECT actor_email, before_json, after_json, timestamp FROM audit_log " +
            "WHERE entity = 'venue' AND entity_id = ? AND timestamp > ? ORDER BY timestamp DESC",
        )
        .bind(venue.id, venue.published_at ?? "")
        .all<VenueAuditEntry>(),
      // reviewed_by is the approving admin's email (adminProposals.ts's
      // APPROVE_PROPOSAL_SQL) — aliased to actor_email so this reads as the
      // same shape attributeFieldChange() expects.
      db
        .prepare(
          "SELECT reviewed_by AS actor_email, applied_at FROM change_proposals " +
            "WHERE target_venue_id = ? AND status = 'approved' AND applied_at IS NOT NULL",
        )
        .bind(venue.id)
        .all<{ actor_email: string | null; applied_at: string }>(),
    ]);

    const auditEntries = auditResult.results;
    const approvedMarks: ApprovedProposalMark[] = proposalsResult.results.filter(
      (mark): mark is ApprovedProposalMark => mark.actor_email !== null,
    );

    return diffs.map((diff) => ({
      ...diff,
      who: attributeFieldChange(diff.field, auditEntries, approvedMarks, viewerEmail, venue.updated_by),
    }));
  } catch {
    // A D1 read failure here must never crash the edit page — fall back to
    // naming the venue row's own updated_by for every field rather than
    // throwing (same degrade-to-generic shape as this file's other
    // resolvers, just with a non-empty fallback instead of null/[]).
    return diffs.map((diff) => ({ ...diff, who: venue.updated_by }));
  }
}

// One session check and one venue read per request: generateMetadata and the
// page both call these, and React's cache() dedupes them within a render (as
// on the event edit page), so naming the place in the tab costs no extra
// round trip.
const loadGate = cache(async () => getAdminDb(await headers()));
const loadEditVenue = cache(async (id: string) => {
  const { db } = await loadGate();
  return db.prepare("SELECT * FROM venues WHERE id = ?").bind(id).first<AdminVenueRow>();
});

// The tab title names the place (#992). A refused session or a failed read
// only falls back to a plain title here (the page itself redirects or 404s).
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const venue = await loadEditVenue(id).catch(() => null);
  return adminPageMetadata(venue ? `Edit ${venue.name}` : "Edit place", `/admin/venues/${id}/edit`);
}

// The Places table's tones (VenueListView), so a place's one tag reads the same on both pages.
const STATUS_TONE: Record<AdminDisplayStatus, TagTone> = {
  live: "calm",
  draft: "caution",
  live_edits_waiting: "attention",
  removed: "quiet",
};

export default async function EditVenuePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ proposal?: string }>;
}) {
  const { id } = await params;
  const { db, identity } = await loadGate().catch(handlePageAuthError);
  // WHY Promise.all throughout (was ~10 awaits in a row): every D1 call is
  // an edge -> primary round trip, so a serial chain cost the SUM of them.
  // Reads that need only the id run beside the venue read; only the box
  // reads (gated on category) and the waiting-to-publish diff (needs the
  // row) wait for it. An unknown id still 404s, at the cost of those few
  // wasted reads. Every resolver below already degrades to an empty value
  // instead of rejecting, and loadAdminNavCounts never rejects, so
  // overlapping them changes no failure behavior. The session check above
  // still runs first and alone. Nav counts are awaited with the second
  // wave so they never hold up the first.
  const { proposal } = await searchParams;
  const navCountsPromise = loadAdminNavCounts(db);
  const [venue, linkHealthContext, pendingProposals, pendingSubmissions] = await Promise.all([
    loadEditVenue(id),
    resolveLinkHealthProposalContext(db, id, proposal),
    // #674: "Suggestions to review" box — every pending change_proposals
    // row targeting this venue (an archived venue can have one too: a
    // restore, ProposalCard.tsx's own `isRestore` branch).
    resolvePendingProposals(db, id),
    // #675: every pending closure report targeting this venue joins the
    // SAME "Suggestions to review" box as the proposals above — one
    // ReviewItem[] the box dispatches on by `kind`, see SuggestionsBox.tsx.
    resolvePendingSubmissions(db, id),
  ]);
  if (!venue) {
    await navCountsPromise;
    notFound();
  }

  // #673 pt.3: only fetch/compute the diff for a place actually waiting
  // — displayStatusOf() is the single source of truth for that (never a
  // box, a draft, an unedited live place, or — on staging — anything at
  // all), same rule the Places tab's own status badge uses.
  const { env } = await getCloudflareContext({ async: true });
  const isStaging = !isProductionWorker(env);
  // Looked up once here and handed to resolveWaitingToPublishChanges, so the
  // ~2000-entry snapshot is mapped once per request, not twice.
  const published = buildPublishedVenueById().get(venue.id);
  const status = displayStatusOf(venue, published, { isStaging });
  const isBox = venue.category === "blessing_box";
  const noReviewItems = { photos: [] as AdminBoxPhotoRow[], adopters: [] as AdminBoxAdopterRow[] };
  const [boxCheckins, hostAlerts, boxReview, waitingToPublish, navCounts] =
    await Promise.all([
      // Fail soft to []: a D1 failure, or a missing alert_subscriptions
      // table (migration 0010 not applied), must not break the edit page.
      isBox
        ? loadAllCheckinsForBox(db, id).catch(() => [] as AdminCheckinRow[])
        : Promise.resolve([] as AdminCheckinRow[]),
      isBox
        ? loadHostSubscriptions(db, id).catch(() => [] as { id: number; email: string }[])
        : Promise.resolve([] as { id: number; email: string }[]),
      isBox ? resolveBoxReviewItems(db, id) : Promise.resolve(noReviewItems),
      status === "live_edits_waiting"
        ? resolveWaitingToPublishChanges(db, venue, published, identity.email)
        : Promise.resolve([] as WaitingToPublishChange[]),
      navCountsPromise,
    ]);
  const suggestionItems: ReviewItem[] = [
    ...pendingProposals.map((proposal): ReviewItem => ({ kind: "proposal", proposal })),
    ...pendingSubmissions.map((submission): ReviewItem => ({ kind: "submission", submission })),
  ];
  // Mapped from the row already loaded above, so no second venues read.
  const suggestionsVenue = suggestionItems.length > 0 ? toVenueLookup(venue) : null;

  // #992 D2-13: the title row says what state the place is in. A box is
  // always live to displayStatusOf (no Publish), so a removed box is read here.
  const isRemoved = venue.status === "archived";
  const tagStatus: AdminDisplayStatus = isRemoved ? "removed" : status;
  // Only a place the public map really serves: a box (live with no Publish) or one in the published snapshot.
  const onMap = !isRemoved && (isBox || published !== undefined);

  return (
    <div className="min-h-screen bg-[var(--color-bone-50)]">
      <AdminNav email={identity.email} active={isBox ? "boxes" : "places"} counts={navCounts} showActivity={identity.isOwner === true} />
      <main id="admin-main" tabIndex={-1} className={adminShellWidthClass}>
        <div className={isBox ? formWithSidePanelBodyClass : formPageBodyClass}>
          <div className="flex min-w-0 flex-col gap-5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h2 className={pageTitleClass}>Edit {venue.name}</h2>
              <span className={tagClass(STATUS_TONE[tagStatus])}>{DISPLAY_STATUS_LABELS[tagStatus]}</span>
              {onMap && (
                <Link href={`/?venue=${encodeURIComponent(venue.id)}`} className={tapLinkClass}>
                  See it on the map
                </Link>
              )}
            </div>
            {isRemoved && (
              <p className="-mt-3 text-sm text-[var(--color-ink-700)]">
                This place is removed from the map, so it can&rsquo;t be changed.
              </p>
            )}
            {/* Under 1024 the box's check-ins and host emails come after the
                whole form, so two links jump there (#992 D2-8). */}
            {isBox && (
              <nav aria-label="On this page" className="-mt-3 flex flex-wrap gap-x-5 lg:hidden">
                <a href="#check-ins" className={tapLinkClass}>
                  Check-ins
                </a>
                <a href="#host-emails" className={tapLinkClass}>
                  Host emails
                </a>
              </nav>
            )}
            {isBox && <BoxReviewBox photos={boxReview.photos} adopters={boxReview.adopters} />}
            {suggestionItems.length > 0 && suggestionsVenue && (
              <SuggestionsBox items={suggestionItems} venue={suggestionsVenue} />
            )}
            <WaitingToPublishBox changes={waitingToPublish} />
            {linkHealthContext && (
              <div className={clayNoticeClass}>
                <p className="font-semibold">Reviewing a dead link</p>
                <p className="mt-1">
                  {linkHealthContext.deadUrl
                    ? `The automated refresh couldn’t reach ${linkHealthContext.deadUrl}${
                        linkHealthContext.httpStatus ? ` (HTTP ${linkHealthContext.httpStatus})` : ""
                      }.`
                    : "The automated refresh flagged this place’s link as unreachable."}{" "}
                  Update or remove the URL below, then save.
                </p>
                <Link href="/admin/places?show=review" className={`mt-1 ${tapLinkClass}`}>
                  Back to Places
                </Link>
              </div>
            )}
            <AddVenueForm
              // A refresh that brings a newer row remounts the form, so old field
              // values are never paired with the new row's updated_at precondition.
              key={venue.updated_at}
              venueId={venue.id}
              initialValues={mapVenueRowToFormValues(venue)}
              proposalId={linkHealthContext?.proposalId}
              expectedUpdatedAt={venue.updated_at}
              defaultReturnHref={isBox ? "/admin/boxes" : "/admin/places"}
              // The server refuses every save of a removed place (409), so nothing is editable.
              readOnly={isRemoved}
            />
          </div>

          {/* From 1024 the second column, beside the form and the Danger zone below it. */}
          {isBox && (
            <div className="flex min-w-0 flex-col gap-5 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start">
              {/* In the side column nothing is above it to divide from, so no hairline (it lines up with the title). */}
              <section id="check-ins" className={`scroll-mt-4 ${sectionDividerClass} lg:border-t-0 lg:pt-0`}>
                <h3 className={`mb-3 ${sectionTitleClass}`}>Check-ins</h3>
                <BoxCheckinsAdminPanel checkins={boxCheckins} />
              </section>
              <section id="host-emails" className={`scroll-mt-4 ${sectionDividerClass}`}>
                <h3 className={`mb-3 ${sectionTitleClass}`}>Host alert emails</h3>
                <HostAlertsAdminPanel venueId={venue.id} initialHosts={hostAlerts} />
              </section>
            </div>
          )}

          {/* A removed place has nothing dangerous left to do: just the line, no heading. */}
          <section className={sectionDividerClass}>
            {venue.status !== "archived" && <h3 className={`mb-3 ${sectionTitleClass}`}>Danger zone</h3>}
            <ArchiveVenueButton
              venueId={venue.id}
              venueName={venue.name}
              alreadyArchived={venue.status === "archived"}
              kind={isBox ? "box" : "place"}
              afterArchiveHref={isBox ? "/admin/boxes" : "/admin/places"}
            />
          </section>
        </div>
      </main>
    </div>
  );
}
