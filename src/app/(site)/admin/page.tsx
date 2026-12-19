/**
 * /admin — the Dashboard (#680, "Admin Dashboard overhaul: needs-you strip,
 * visitors (Cloudflare), blessing box numbers, map data health"): a
 * greeting + 7/30/90-day period switch, a 4-card "Needs you" strip, a
 * Cloudflare Web Analytics Visitors section, a Blessing Boxes numbers
 * section (reusing src/lib/boxStats.ts, the SAME math the public Boxes page
 * uses), and a Map data health section. The Publish bar and the
 * publish-bot status banner are UNCHANGED (#680: "The Publish panel and the
 * publish-bot status banner stay").
 *
 * Same Better Auth chain as every other admin page (AGENTS.md "Admin
 * authentication"): getAdminDb() verifies identity before this page renders
 * anything, failing closed via handlePageAuthError.
 *
 * PERIOD SWITCH: a plain `?period=7d|30d|90d` search param. The slider
 * (DashboardPeriodPicker, the page's one client piece, #926 decision 10)
 * navigates to `/admin?period=...` keeping any other query value, and the
 * whole page re-renders per period on the server. Defaults to
 * 30d; an unrecognized value falls back to 30d rather than erroring, same
 * "never trust a query param" posture every other admin route takes.
 * "Every number that has a time range... shows the change vs the previous
 * period of the same length" (#680) — src/lib/boxStats.ts's
 * filterByPeriod/filterByPreviousPeriod do that D1-side split; cfAnalytics's
 * loadVisitorsAnalytics does the equivalent for Cloudflare's numbers.
 *
 * VISITORS DEGRADES INDEPENDENTLY: loadVisitorsAnalytics() never throws —
 * missing token, missing account var, a Cloudflare outage, or a timeout all
 * return null, which renders as "Visitor numbers are unavailable right now"
 * while every other section renders normally (#680's "Done when").
 *
 * NO OUTSIDE CALL BEFORE FIRST PAINT (#992): this function awaits only D1.
 * The two analytics sections come from `dashboard_snapshots`
 * (src/lib/dashboardSnapshot.ts), read in the same Promise.all as the other
 * D1 reads: a snapshot under 1 hour old is used as is, 1 to 24 hours old is
 * shown and refreshed in the background (waitUntil), and anything older or
 * missing streams in live inside Suspense. In production an hourly warm job
 * (src/lib/scheduledTasks.ts) keeps the default 30d snapshot under an hour
 * old; staging has no cron and relies on the 1 to 24 hour band. The GitHub
 * publish-bot status streams in the same way.
 *
 * BoxHealthEntry is read here ONLY for its `health` status (rankNeedsHelp's
 * count) — this page never renders a sponsor name itself, so it never
 * touches the `sponsors: string[]` field #671/#678 introduced.
 *
 * STAGING: same "never mislead with test-only D1 data" posture #673 gave
 * /admin/places — isProductionWorker() gates the Publish bar exactly like
 * that page (staging can never actually Publish), so the Dashboard would
 * otherwise show a live "waiting to publish" count that can never be
 * cleared. The rest of the Dashboard (Visitors, Blessing boxes, Map data
 * health) still renders on staging; only the Publish bar itself is swapped
 * for the same "Test site" banner.
 */

import { Suspense } from "react";
import Link from "next/link";
import { headers } from "next/headers";
import { getCloudflareContext } from "@/lib/cloudflareContext";
import { getAdminDb } from "@/lib/adminDb";
import { handlePageAuthError } from "@/lib/adminAuthErrors";
import { summarizePublishChanges } from "@/lib/adminVenues";
import { rankNeedsHelp } from "@/lib/boxHealth";
import { loadBoxHealthEntries } from "@/lib/adminBoxes";
import { countStalePlaces } from "@/lib/adminDashboard";
import { loadReviewQueue, type AdminBoxPhotoRow } from "@/lib/boxPhotos";
import { loadPendingAdopters, type AdminBoxAdopterRow } from "@/lib/boxAdopters";
import { countActiveAlertSubscribers } from "@/lib/boxAlerts";
import { isProductionWorker } from "@/lib/publishVenues";
import {
  filterByPeriod,
  filterByPreviousPeriod,
  computeCheckinCounts,
  computeNetworkPairAverages,
  computeNetworkOverview,
  computeMilestones,
  rankLongestSinceLastFill,
  loadNetworkStatsData,
  loadNetworkNeedRows,
  rankNetworkMostNeeded,
  loadProblemReports,
  computeProblemReportCounts,
  groupCheckinsByVenue,
  periodStartMs,
} from "@/lib/boxStats";
import { formatDurationLabel } from "@/lib/formatDurationLabel";
import { t } from "@/lib/i18n";
import { pluralize } from "@/lib/pluralize";
import { DASHBOARD_PERIODS, type DashboardPeriod } from "@/lib/cfAnalytics";
import { readDashboardSnapshot, refreshDashboardSnapshot, snapshotFreshness } from "@/lib/dashboardSnapshot";
import { countPendingEventSubmissions, countPendingProposals, countPendingSubmissions, type AdminNavCounts } from "@/lib/adminNavCounts";
import type { AdminVenueRow } from "@/types/venue";
import AdminNav from "@/components/AdminNav";
import PublishPanel from "@/components/PublishPanel";
import { PublishBotStatus } from "@/components/PublishBotStatusBanner";
import DashboardNeedsStrip, { type NeedsCardData } from "@/components/DashboardNeedsStrip";
import DashboardAnalyticsSections, {
  DashboardAnalyticsSkeleton,
  LiveDashboardAnalytics,
  formatInt,
  updatedLabel,
} from "@/components/DashboardAnalyticsSections";
import KpiCard from "@/components/KpiCard";
import BarList from "@/components/BarList";
import DashboardPeriodPicker from "@/components/DashboardPeriodPicker";
import {
  cardClass,
  clayNoticeClass,
  groupTitleClass,
  pageBodyClass,
  pageTitleClass,
  sectionTitleClass,
  tapLinkClass,
} from "@/lib/adminCardStyles";
// The Worker runs in UTC; refresh dates are shown as Pueblo calendar days.
import { TIME_ZONE } from "@/lib/eventTime";
import { adminPageMetadata } from "@/lib/site";

const DEFAULT_PERIOD: DashboardPeriod = "30d";
const PERIOD_LABELS: Record<DashboardPeriod, string> = { "7d": "7 days", "30d": "30 days", "90d": "90 days" };

function parsePeriod(raw: string | undefined): DashboardPeriod {
  return (DASHBOARD_PERIODS as readonly string[]).includes(raw ?? "") ? (raw as DashboardPeriod) : DEFAULT_PERIOD;
}

const REFRESH_DATE_FORMAT = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: TIME_ZONE });

/** A snapshot younger than this shows no "Updated <time>" line: it is as good as live. */
const UPDATED_LINE_AFTER_MS = 5 * 60 * 1000;

/** Runs `task` and reports how long it took (ms), for the timing log line. */
async function timed<T>(task: () => Promise<T>): Promise<[T, number]> {
  const start = Date.now();
  const result = await task();
  return [result, Date.now() - start];
}

export const metadata = adminPageMetadata("Dashboard", "/admin");

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ period?: string }> }) {
  const { period: rawPeriod } = await searchParams;
  const period: DashboardPeriod = parsePeriod(rawPeriod);
  const now = new Date();

  const requestHeaders = await headers();
  const [{ db, identity }, authMs] = await timed(() => getAdminDb(requestHeaders).catch(handlePageAuthError));
  // Read only after the session check above.
  const { env, ctx } = await getCloudflareContext({ async: true });

  const periodStart = periodStartMs(period, now);
  const cutoffIso = periodStart === null ? new Date(0).toISOString() : new Date(periodStart).toISOString();

  const [d1Results, d1Ms] = await timed(() => Promise.all([
    db.prepare("SELECT * FROM venues ORDER BY name COLLATE NOCASE ASC").all<AdminVenueRow>(),
    countPendingSubmissions(db),
    countPendingProposals(db),
    loadReviewQueue(db).catch(() => [] as AdminBoxPhotoRow[]),
    loadPendingAdopters(db).catch(() => [] as AdminBoxAdopterRow[]),
    loadBoxHealthEntries(db).catch(() => [] as Awaited<ReturnType<typeof loadBoxHealthEntries>>),
    loadNetworkStatsData(db).catch(() => ({ boxes: [], checkins: [], photos: [], approvedSponsorCount: 0 })),
    loadNetworkNeedRows(db, cutoffIso),
    loadProblemReports(db),
    db.prepare("SELECT run_id, created_at FROM change_proposals ORDER BY created_at DESC LIMIT 1").first<{ run_id: string; created_at: string }>(),
    readDashboardSnapshot(db, period),
    // The Events tab's pill (#992). Falls back to no pill, like loadAdminNavCounts.
    countPendingEventSubmissions(db).catch(() => 0),
    countActiveAlertSubscribers(db).catch(() => 0),
  ]));
  const [
    venuesResult,
    submissionsTotal,
    proposalsTotal,
    photos,
    adopters,
    boxHealthEntries,
    networkStats,
    needRows,
    problemReportRows,
    latestRefreshRow,
    snapshot,
    eventSubmissionsTotal,
    activeAlertSubscribers,
  ] = d1Results;
  const venues = venuesResult.results;

  // Snapshot selection (dashboardSnapshot.ts): both sections must be usable
  // to render from it, because the map section's shares divide by the
  // visitor count; otherwise both stream in live together.
  const visitorsFreshness = snapshotFreshness(snapshot.visitors, now);
  const mapUsageFreshness = snapshotFreshness(snapshot.mapUsage, now);
  const fromSnapshot = visitorsFreshness !== "missing" && mapUsageFreshness !== "missing";
  const analytics = !fromSnapshot ? "live" : visitorsFreshness === "stale" || mapUsageFreshness === "stale" ? "stale" : "fresh";
  // PostHog's project id / API host are plain wrangler vars, read via the binding per AGENTS.md "Runtime reads".
  if (analytics === "stale") ctx.waitUntil(refreshDashboardSnapshot(db, env, period, now));
  const ageMs = (s: { fetchedAt: string } | null) => (s ? now.getTime() - Date.parse(s.fetchedAt) : 0);
  const snapshotAgeMs = fromSnapshot ? Math.max(ageMs(snapshot.visitors), ageMs(snapshot.mapUsage)) : null;
  const updatedAt = (s: { fetchedAt: string } | null) => (ageMs(s) > UPDATED_LINE_AFTER_MS ? (s?.fetchedAt ?? null) : null);
  // One "Updated" line for both sections: the older of the two (ISO strings sort by time).
  const analyticsUpdatedAt = [updatedAt(snapshot.visitors), updatedAt(snapshot.mapUsage)].filter((at) => at !== null).sort()[0];
  // One PII-free line per render (no email, IP or ids), same JSON-line style as src/lib/logger.ts.
  console.log(
    JSON.stringify({
      event: "admin_dashboard_timing",
      period,
      authMs,
      d1Ms,
      analytics,
      snapshotAgeMin: snapshotAgeMs === null ? null : Math.round(snapshotAgeMs / 60_000),
    }),
  );

  // `latestRefreshRow?.run_id` (not just `latestRefreshRow`) — a lenient
  // test fake or a D1 shape mismatch could hand back a truthy row with no
  // real column data, which must read as "no refresh yet," never as an
  // Invalid Date.
  const latestRefresh = latestRefreshRow?.run_id ? { createdAt: latestRefreshRow.created_at } : null;

  // Same "staging can never Publish" gate /admin/places uses (#673 pt.6) —
  // a live "waiting to publish" bar on staging would show test-only D1 data
  // that can never actually be cleared by a Publish click there.
  const isStaging = !isProductionWorker(env);

  const emailName = identity.email.split("@")[0];
  const greetingName = emailName.charAt(0).toUpperCase() + emailName.slice(1);

  const navCounts: AdminNavCounts = {
    submissions: submissionsTotal,
    proposals: proposalsTotal,
    photos: photos.length,
    adopters: adopters.length,
    eventSubmissions: eventSubmissionsTotal,
  };

  const publishSummary = summarizePublishChanges(venues);
  const showPublishBar = !isStaging && (publishSummary.newDrafts > 0 || publishSummary.editedSincePublish > 0 || publishSummary.archived > 0);
  const waitingToPublishCount = publishSummary.newDrafts + publishSummary.editedSincePublish + publishSummary.archived;

  const needsHelpBoxes = rankNeedsHelp(boxHealthEntries); // same NEEDS_HELP_STATUSES as the Boxes tab's "Needs help" filter

  // ─── "Needs you" strip (#680 Layout item 2) ────────────────────────────
  // Cards 1 and 3 each combine two counts and link to their tab's own
  // "To review" filter; each card links to the filtered view it counts where
  // the list has one (AllBoxesTable's ?status=needs-help). Waiting to
  // publish keeps the plain Places link: no one Places filter covers new,
  // edited and removed together. It is hidden while the Publish bar shows
  // the same count and link (#992 slice C).
  const needsCards: NeedsCardData[] = [
    {
      key: "review",
      label: "Places to review",
      count: submissionsTotal + proposalsTotal,
      href: "/admin/places?show=review",
      detail: `${submissionsTotal} from the public, ${proposalsTotal} from data refresh`,
    },
    ...(showPublishBar ? [] : [{ key: "publish", label: "Waiting to publish", count: waitingToPublishCount, href: "/admin/places" }]),
    {
      key: "box-content",
      label: "Box photos & sponsor requests",
      count: photos.length + adopters.length,
      href: "/admin/boxes?show=review",
      detail: `${pluralize(photos.length, "photo")}, ${pluralize(adopters.length, "sponsor request")}`,
    },
    {
      key: "box-help",
      label: "Boxes empty or low",
      count: needsHelpBoxes.length,
      href: "/admin/boxes?status=needs-help",
    },
  ];

  // ─── Blessing boxes (reuses boxStats.ts — same math as the public Boxes page) ──
  const periodCheckins = filterByPeriod(networkStats.checkins, period, now);
  const previousCheckins = filterByPreviousPeriod(networkStats.checkins, period, now);
  const counts = computeCheckinCounts(periodCheckins);
  const previousCounts = computeCheckinCounts(previousCheckins);
  const checkinsByVenue = groupCheckinsByVenue(networkStats.checkins);
  const networkAverages = computeNetworkPairAverages(checkinsByVenue);
  const networkOverview = computeNetworkOverview(networkStats.boxes.length, networkStats.approvedSponsorCount ?? 0);
  const boxesForRanking = networkStats.boxes.map((b) => ({ id: b.id, name: b.name, archived: b.archived, checkins: checkinsByVenue.get(b.id) ?? [] }));
  const longestSinceFill = rankLongestSinceLastFill(boxesForRanking, 4);
  const longestRealFillMs = Math.max(
    0,
    ...longestSinceFill.map((b) => (b.lastFilledAt ? now.getTime() - new Date(b.lastFilledAt).getTime() : 0)),
  );
  // Keep "never" boxes at the top (100% bar) without compressing real durations
  // (like 30 days) into tiny slivers against epoch-time (~56 years).
  const neverFilledBarValue = longestRealFillMs > 0 ? Math.round(longestRealFillMs * 1.25) : 1;
  const periodPhotos = filterByPeriod(networkStats.photos, period, now);
  const milestones = computeMilestones({ fills: counts.fills, uses: counts.uses });
  const mostNeeded = rankNetworkMostNeeded(needRows, 4);

  // ─── Map data health ────────────────────────────────────────────────────
  const publishedVenues = venues.filter((v) => v.status === "published");
  const newPlacesThisPeriod = filterByPeriod(publishedVenues, period, now).length;
  const staleThreeMonths = countStalePlaces(venues, now, 3);
  const problemCounts = computeProblemReportCounts(problemReportRows, period, now);

  return (
    <div className="min-h-screen bg-[var(--color-bone-50)]">
      <AdminNav email={identity.email} active="dashboard" counts={navCounts} showActivity={identity.isOwner === true} />
      <main id="admin-main" tabIndex={-1} className={pageBodyClass}>
        <Suspense fallback={null}>
          <PublishBotStatus />
        </Suspense>
        {isStaging ? (
          // Same copy as /admin/places' own staging banner (#673 pt.6) —
          // one consistent message wherever an admin might expect a Publish
          // panel on this test site.
          <p className={clayNoticeClass}>
            Test site: publishing is turned off here.
          </p>
        ) : (
          showPublishBar && <PublishPanel summary={publishSummary} reviewHref="/admin/places" />
        )}

        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* The page's title is an h2: AdminNav's "Pueblo Food Map Admin" is the one h1 (#926 decision 5). */}
            <h2 className={pageTitleClass}>Hi {greetingName}</h2>
            <DashboardPeriodPicker period={period} options={DASHBOARD_PERIODS.map((p) => ({ value: p, label: PERIOD_LABELS[p] }))} />
          </div>
          {/* Says once what every +/- change on the page compares with. */}
          <p className="text-xs text-[var(--color-ink-500)] sm:text-right">Changes are against the {PERIOD_LABELS[period]} before.</p>
        </div>

        <section aria-label="Needs you">
          <DashboardNeedsStrip cards={needsCards} />
        </section>

        {fromSnapshot ? (
          <DashboardAnalyticsSections
            visitors={snapshot.visitors?.data ?? null}
            mapUsage={snapshot.mapUsage?.data ?? null}
            updatedLine={analyticsUpdatedAt ? updatedLabel(analyticsUpdatedAt, now.getTime()) : null}
            venues={venues}
            posthogProjectId={env.POSTHOG_PROJECT_ID}
          />
        ) : (
          <Suspense fallback={<DashboardAnalyticsSkeleton />}>
            <LiveDashboardAnalytics db={db} env={env} period={period} now={now} venues={venues} />
          </Suspense>
        )}

        <section aria-labelledby="boxes-heading" className={cardClass}>
          <h3 id="boxes-heading" className={sectionTitleClass}>
            Blessing boxes
          </h3>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <KpiCard label="Times filled" displayValue={formatInt(counts.fills)} value={counts.fills} previousValue={previousCounts.fills} />
            <KpiCard label="Times used" displayValue={formatInt(counts.uses)} value={counts.uses} previousValue={previousCounts.uses} />
            <KpiCard label="Reported empty" displayValue={formatInt(counts.emptyReports)} value={counts.emptyReports} previousValue={previousCounts.emptyReports} />
            <KpiCard
              label="Avg. empty → refilled"
              displayValue={
                networkAverages.emptyToFillMs === null
                  ? "No data"
                  : formatDurationLabel(networkAverages.emptyToFillMs, "en")
              }
              value={networkAverages.emptyToFillMs ?? 0}
            />
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <KpiCard label="Boxes in service" displayValue={formatInt(networkOverview.boxCount)} value={networkOverview.boxCount} />
            <KpiCard label="Sponsors per box" displayValue={networkOverview.avgSponsorsPerBox} value={networkStats.approvedSponsorCount ?? 0} />
            <KpiCard label="Photos shared" displayValue={formatInt(periodPhotos.length)} value={periodPhotos.length} />
            <KpiCard label="Getting empty-box emails" displayValue={formatInt(activeAlertSubscribers)} value={activeAlertSubscribers} />
          </div>
          {milestones.length > 0 && (
            <p className="mt-3 text-sm text-[var(--color-ink-700)]">
              {milestones.map((m) => (m.metric === "fills" ? `Pueblo has filled its boxes ${m.threshold} times. ` : `Pueblo has used its boxes ${m.threshold} times. `))}
            </p>
          )}
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <h4 className={`${groupTitleClass} mb-1`}>Longest since last filled</h4>
              <BarList
                items={longestSinceFill.map((b) => ({
                  id: b.id,
                  label: b.name,
                  value: b.lastFilledAt ? now.getTime() - new Date(b.lastFilledAt).getTime() : neverFilledBarValue,
                  displayValue: b.lastFilledAt ? formatDurationLabel(now.getTime() - new Date(b.lastFilledAt).getTime(), "en") : "never",
                }))}
                emptyMessage="No boxes yet."
              />
            </div>
            <div>
              <h4 className={`${groupTitleClass} mb-1`}>Most-needed items</h4>
              <BarList
                items={mostNeeded.map((n) => ({ id: n.key, label: t(`box.needs.${n.key}`, "en"), value: n.count, displayValue: pluralize(n.count, "ask") }))}
                emptyMessage="Not enough check-ins yet to say."
              />
            </div>
          </div>
        </section>

        <section aria-labelledby="map-health-heading" className={cardClass}>
          <h3 id="map-health-heading" className={sectionTitleClass}>
            Map data health
          </h3>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <KpiCard label="Places on the map" displayValue={formatInt(publishedVenues.length)} value={publishedVenues.length} previousValue={publishedVenues.length - newPlacesThisPeriod} />
            <KpiCard label="New this period" displayValue={formatInt(newPlacesThisPeriod)} value={newPlacesThisPeriod} />
            <KpiCard label="Not checked in 90+ days" displayValue={formatInt(staleThreeMonths)} value={staleThreeMonths} />
            <KpiCard label="Problem reports (open / fixed)" displayValue={`${formatInt(problemCounts.open)} / ${formatInt(problemCounts.fixed)}`} value={problemCounts.open} />
          </div>
          <p className="mt-3 text-sm text-[var(--color-ink-500)]">
            {/* No count or link here: the Places to review card above holds both (#992 slice C). */}
            {latestRefresh
              ? `Last data refresh ${REFRESH_DATE_FORMAT.format(new Date(latestRefresh.createdAt))}.`
              : "No automated data refresh has run yet."}
          </p>
          {staleThreeMonths > 0 && (
            <Link href="/admin/places" className={`${tapLinkClass} text-sm`}>
              See places due for a check →
            </Link>
          )}
        </section>
      </main>
    </div>
  );
}
