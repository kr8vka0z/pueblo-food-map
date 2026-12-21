/**
 * /admin/boxes — the Blessing Boxes tab (admin dashboard build, approved
 * mockup Direction B "boxes first"). Everything blessing-boxes-specific
 * that doesn't belong on the Dashboard's general to-do list: the full box
 * table (status filters, search, Sponsor filter, sort —
 * src/components/AllBoxesTable.tsx), then an 8-week reports chart folded
 * under it (#992). #678 removed the
 * status map + color key that used to sit above the chart (the table's own
 * status filter + "Needs attention first" default sort already carries that
 * "does this need attention" information, and #671 removed this tab's old
 * "Needs help now" / "Gone quiet" lists for the same reason). "Places due
 * for a check" deliberately does NOT appear here (task spec: Dashboard-only
 * — boxes are excluded from that panel's own query in the first place, see
 * src/lib/adminDashboard.ts).
 *
 * Same Better Auth chain as every other admin page (AGENTS.md "Admin
 * authentication"): getAdminDb() verifies identity before this page renders
 * anything, failing closed via handlePageAuthError.
 *
 * Reuses src/lib/adminBoxes.ts's loadBoxHealthEntries() — the SAME loader
 * (and therefore the same box set + status math, via boxHealth.ts's
 * computeBoxHealth) the Dashboard's "Boxes empty or low" count uses, so the
 * two screens can never disagree about a box's status.
 * loadReviewQueue/loadPendingAdopters' FULL pending arrays (same loaders
 * the Dashboard and the venue edit page call) feed BOTH the
 * "To review" summary box's X/Y/Z counts (their own `.length`s, no extra
 * COUNT query — same reasoning the Dashboard's own navCounts construction
 * gives) AND, via adminBoxes.ts's groupBoxReviewItems(), AllBoxesTable's own
 * "To review" column/chip/sort (#677).
 *
 * `?show=review` (same convention #674 established for /admin/places) pre-
 * selects the table's "To review" chip, and filter/sort/search params
 * (`status`, `sponsor`, `sort`, `q`) hydrate the initial view. AllBoxesTable
 * mirrors interactive filter changes into the URL and subscribes to live
 * `useSearchParams()` updates so same-route links (like BoxesToReviewBox's
 * "Review N boxes" or clicking the Blessing Boxes nav tab) always re-sync the
 * table without remounting it.
 */

import { headers } from "next/headers";
import { getAdminDb } from "@/lib/adminDb";
import { handlePageAuthError } from "@/lib/adminAuthErrors";
import { loadBoxHealthEntries, groupBoxReviewItems } from "@/lib/adminBoxes";
import { bucketCheckinsByWeek } from "@/lib/adminDashboard";
import { loadRecentCheckinsAllBoxes } from "@/lib/blessingBoxes";
import { loadReviewQueue, type AdminBoxPhotoRow } from "@/lib/boxPhotos";
import { loadPendingAdopters, type AdminBoxAdopterRow } from "@/lib/boxAdopters";
import { loadAdminNavCounts } from "@/lib/adminNavCounts";
import AdminNav from "@/components/AdminNav";
import BoxesToReviewBox from "@/components/BoxesToReviewBox";
import BoxReportsChart from "@/components/BoxReportsChart";
import AllBoxesTable from "@/components/AllBoxesTable";
import { ChevronDown } from "lucide-react";
import { cardSlimClass, foldSummaryClass, pageBodyClass, pageTitleClass, sectionTitleClass } from "@/lib/adminCardStyles";
import { adminPageMetadata } from "@/lib/site";

/** The chart's own window — src/lib/adminDashboard.ts's bucketCheckinsByWeek default. */
const CHART_WEEKS = 8;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export const metadata = adminPageMetadata("Blessing Boxes", "/admin/boxes");

export default async function BoxesPage({
  searchParams,
}: {
  searchParams?: Promise<{ show?: string; status?: string; sponsor?: string; sort?: string; q?: string }>;
} = {}) {
  const now = new Date();
  // Window start for the 8-week chart — same boundary bucketCheckinsByWeek's
  // own first bucket starts at, so the query never fetches less than the
  // chart can show (a wider fetch than needed just wastes one D1 read).
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const sinceIso = new Date(todayUtc - CHART_WEEKS * 7 * MS_PER_DAY).toISOString();

  const { db, identity } = await getAdminDb(await headers()).catch(handlePageAuthError);
  const [boxHealthEntries, recentCheckins, photos, adopters, navCounts] = await Promise.all([
    loadBoxHealthEntries(db, now).catch(() => [] as Awaited<ReturnType<typeof loadBoxHealthEntries>>),
    loadRecentCheckinsAllBoxes(db, sinceIso),
    loadReviewQueue(db).catch(() => [] as AdminBoxPhotoRow[]),
    loadPendingAdopters(db).catch(() => [] as AdminBoxAdopterRow[]),
    // Same shared counts helper every other admin page calls (item 7 fix)
    // — this page used to hard-code submissions/proposals to 0, which read
    // as "nothing pending" even when the full queues had real rows.
    loadAdminNavCounts(db),
  ]);

  const inServiceCount = boxHealthEntries.filter((e) => e.removedOn === null).length;
  const weeklyBuckets = bucketCheckinsByWeek(
    recentCheckins.map((c) => ({ kind: c.kind, createdAt: c.created_at })),
    now,
    CHART_WEEKS,
  );

  const reviewByVenueId = groupBoxReviewItems(photos, adopters);
  const reviewingBoxCount = Object.keys(reviewByVenueId).length;
  const flaggedPhotosCount = photos.filter((p) => p.status === "flagged").length;
  const { show, status, sponsor, sort, q } = searchParams ? await searchParams : {};
  const showReview = show === "review";
  const boxesCountNote =
    inServiceCount < boxHealthEntries.length
      ? `${boxHealthEntries.length} total, ${inServiceCount} in service`
      : `${inServiceCount} in service`;

  return (
    <div className="min-h-screen bg-[var(--color-bone-50)]">
      <AdminNav email={identity.email} active="boxes" counts={navCounts} showActivity={identity.isOwner === true} />
      <main id="admin-main" tabIndex={-1} className={pageBodyClass}>
        <h2 className={pageTitleClass}>Blessing Boxes</h2>

        <BoxesToReviewBox
          reviewingBoxCount={reviewingBoxCount}
          photosCount={photos.length}
          flaggedPhotosCount={flaggedPhotosCount}
          sponsorRequestsCount={adopters.length}
        />

        {/* Sections are h3: the page title above is this page's h2 (#926 decision 5). */}
        <section>
          <h3 className={`${sectionTitleClass} mb-3`}>All boxes ({boxesCountNote})</h3>
          <AllBoxesTable
            entries={boxHealthEntries}
            reviewByVenueId={reviewByVenueId}
            initialShowReview={showReview}
            initialStatusFilter={status}
            initialSponsorFilter={sponsor}
            initialSort={sort}
            initialSearch={q}
          />
        </section>

        {/* Below the list and folded, closed by default (#992): used less
            than daily, and it pushed the list below the first screen. */}
        <details className={`${cardSlimClass} group`}>
          <summary className={foldSummaryClass}>
            <span>Box reports, last 8 weeks</span>
            <ChevronDown
              size={18}
              aria-hidden="true"
              className="shrink-0 text-[var(--color-ink-500)] transition-transform duration-150 group-open:rotate-180"
            />
          </summary>
          <div className="mt-2 border-t border-[var(--color-bone-200)] pt-3">
            <BoxReportsChart buckets={weeklyBuckets} />
          </div>
        </details>
      </main>
    </div>
  );
}
