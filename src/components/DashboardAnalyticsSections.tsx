/**
 * DashboardAnalyticsSections — the admin Dashboard's Visitors (Cloudflare)
 * and "What people do on the map" (PostHog) sections, moved out of
 * src/app/(site)/admin/page.tsx (#992) so the page can render them from a
 * stored snapshot or stream them in live. Server Components, no client JS.
 *
 * They always render together: the map section's "Switched to Spanish" and
 * filter shares divide by Cloudflare's visitor count (Kyle's 2026-09-26 rule:
 * a % of visitors is always Cloudflare's number, never PostHog's).
 */

import type { DashboardPeriod, VisitorsAnalytics } from "@/lib/cfAnalytics";
import type { MapUsageAnalytics } from "@/lib/posthogQuery";
import { refreshDashboardSnapshot } from "@/lib/dashboardSnapshot";
import { resolvePlaceUsageRows } from "@/lib/adminDashboard";
import { pluralize } from "@/lib/pluralize";
import { cardClass, groupTitleClass, sectionTitleClass, tapLinkClass } from "@/lib/adminCardStyles";
import { TIME_ZONE, sameDenverDay } from "@/lib/eventTime";
import KpiCard from "@/components/KpiCard";
import BarList from "@/components/BarList";
import DailyBars from "@/components/DailyBars";

/** Google's own "good" LCP threshold — issue #680's "with Google's 2.5s 'good' line". */
const LCP_GOOD_MS = 2500;

/** Acronym filter keys FilterPanel.tsx sends that sentence case would mangle ("Snap", "Wic") — every other filter key (a VenueCategory, or "open_now") reads fine through the generic fallback below it. */
const FILTER_ACRONYM_LABELS: Record<string, string> = { snap: "SNAP", wic: "WIC" };

/** "open_now" -> "Open now", "meal_site" -> "Meal site" (sentence case, DESIGN.md Wording) — a generic fallback rather than an exhaustive VenueCategory map, so a future category needs no Dashboard-side update to show up here. */
function filterLabel(key: string): string {
  const words = key.replace(/_/g, " ");
  return FILTER_ACRONYM_LABELS[key] ?? words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Reserved height per section, the same for the loading shimmer, the filled
 * section and the "unavailable" line, so nothing below moves when the
 * numbers arrive (DESIGN.md "Waiting and loading": never jumps). Sized from
 * the filled layout as measured in a browser after this pass (650 and 1440 px
 * at 360, 384 and 946 at 1280, with three referrer rows), plus room for the
 * referrer list at its LIST_ROWS cap. ponytail: one floor per breakpoint; a
 * period whose other lists run longer than the preview's still grows past it
 * and pushes the page down a little.
 */
/** Most rows any Dashboard list shows, so a filled section has a ceiling the reserved heights below can match. */
const LIST_ROWS = 6;
const VISITORS_MIN_HEIGHT = "min-h-[46rem] sm:min-h-[26rem]";
const MAP_USAGE_MIN_HEIGHT = "min-h-[92rem] sm:min-h-[61rem]";

const UPDATED_TIME_FORMAT = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: TIME_ZONE });
const UPDATED_DAY_FORMAT = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: TIME_ZONE });

/** "Updated today, 3:59 AM" on the same Pueblo day, else "Updated Dec 17, 3:59 AM": a snapshot is at most a day old, so no year. */
export function updatedLabel(at: string, nowMs: number): string {
  const ms = Date.parse(at);
  const day = sameDenverDay(ms, nowMs) ? "today" : UPDATED_DAY_FORMAT.format(ms);
  return `Updated ${day}, ${UPDATED_TIME_FORMAT.format(ms)}`;
}

const NUMBER_FORMAT = new Intl.NumberFormat("en-US");

export function formatInt(n: number): string {
  return NUMBER_FORMAT.format(n);
}

/** `null` when the denominator is 0 or unavailable — rendered as "No data", never a divide-by-zero NaN. Rounded to a whole percent; these are share-of-an-event-count numbers, not precise measurements. */
function pctOf(count: number, total: number | null | undefined): number | null {
  if (!total) return null;
  return Math.round((count / total) * 100);
}

function formatPct(pct: number | null): string {
  return pct === null ? "No data" : `${pct}%`;
}


export interface DashboardAnalyticsProps {
  visitors: VisitorsAnalytics | null;
  mapUsage: MapUsageAnalytics | null;
  /** Set only when the sections came from a snapshot more than 5 minutes old: one quiet line under Visitors, built by updatedLabel(). */
  updatedLine?: string | null;
  venues: Parameters<typeof resolvePlaceUsageRows>[1];
  posthogProjectId: string | undefined;
}

export default function DashboardAnalyticsSections({
  visitors,
  mapUsage,
  updatedLine = null,
  venues,
  posthogProjectId,
}: DashboardAnalyticsProps) {
  const placeUsage = resolvePlaceUsageRows(mapUsage?.topPlaces ?? [], venues);

  // "Switched to Spanish" is the one headline card the issue asks for as a
  // % of VISITORS (Kyle's 2026-09-26 rule) rather than a raw event count —
  // divided by Cloudflare's own number, never PostHog's. cfVisits === null
  // (Cloudflare unavailable) falls back to the raw switch count instead of
  // hiding the card outright — see the KpiCard call site below.
  const cfVisits = visitors?.visits ?? null;
  const cfPreviousVisits = visitors?.previousVisits ?? null;
  const localeEsPct = mapUsage ? pctOf(mapUsage.headline.localeSwitchedToEs, cfVisits) : null;
  const previousLocaleEsPct = mapUsage ? pctOf(mapUsage.headline.previousLocaleSwitchedToEs, cfPreviousVisits) : null;

  // granted/denied only fire for a request that started undecided
  // (useGeolocation.ts's `wasUndecided` guard), while timeout/unavailable
  // fire on every failed request (#738) — there is no distinct "never asked"
  // event, so it's inferred here as the gap between "near me" taps and all
  // four outcomes PostHog did see.
  const neverAskedLocation = mapUsage
    ? Math.max(
        mapUsage.headline.nearMeTaps -
          mapUsage.location.granted -
          mapUsage.location.denied -
          mapUsage.location.timeout -
          mapUsage.location.unavailable,
        0,
      )
    : 0;

  return (
    <>
      <section aria-labelledby="visitors-heading" className={`${cardClass} ${VISITORS_MIN_HEIGHT}`}>
        <h3 id="visitors-heading" className={sectionTitleClass}>
          Visitors
        </h3>
        {updatedLine && <p className="mt-1 text-xs text-[var(--color-ink-500)]">{updatedLine}</p>}
        {visitors ? (
          <div className="mt-3 flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <KpiCard label="Visitors" displayValue={formatInt(visitors.visits)} value={visitors.visits} previousValue={visitors.previousVisits} approximate />
              <KpiCard label="Page views" displayValue={formatInt(visitors.pageviews)} value={visitors.pageviews} previousValue={visitors.previousPageviews} approximate />
              <KpiCard
                label="On a phone"
                displayValue={visitors.phoneSharePct === null ? "No data" : `${visitors.phoneSharePct}%`}
                value={visitors.phoneSharePct ?? 0}
                approximate
              />
              <KpiCard
                label="Phone page load"
                displayValue={visitors.phoneLcpMs === null ? "No data" : `${(visitors.phoneLcpMs / 1000).toFixed(1)}s`}
                value={visitors.phoneLcpMs ?? 0}
                approximate
              />
            </div>
            {visitors.phoneLcpMs !== null && (
              <p className="text-xs text-[var(--color-ink-500)]">
                Google calls anything under {(LCP_GOOD_MS / 1000).toFixed(1)}s &ldquo;good&rdquo;, and{" "}
                {visitors.phoneLcpMs <= LCP_GOOD_MS ? "we’re in that range." : "we’re slower than that right now."}
              </p>
            )}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <h4 className={`${groupTitleClass} mb-1`}>Visitors per day</h4>
                <DailyBars points={visitors.dailyVisitors.map((d) => ({ date: d.date, value: d.visits }))} emptyMessage="No visitor data yet for this period." />
              </div>
              <div>
                <h4 className={`${groupTitleClass} mb-1`}>How people found the site</h4>
                <BarList
                  items={visitors.referrers.slice(0, LIST_ROWS).map((r) => ({ label: r.label, value: r.visits, displayValue: pluralize(r.visits, "visit") }))}
                  emptyMessage="No referrer data yet for this period."
                />
              </div>
            </div>
          </div>
        ) : (
          <p className="mt-2 text-sm text-[var(--color-ink-500)]">Visitor numbers are unavailable right now.</p>
        )}
      </section>

      <section aria-labelledby="map-usage-heading" className={`${cardClass} ${MAP_USAGE_MIN_HEIGHT}`}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 id="map-usage-heading" className={sectionTitleClass}>
            What people do on the map
          </h3>
          {mapUsage && posthogProjectId && (
            <a
              href={`https://us.posthog.com/project/${posthogProjectId}`}
              target="_blank"
              rel="noreferrer"
              className={`${tapLinkClass} text-xs`}
            >
              Open in PostHog →
            </a>
          )}
        </div>
        {mapUsage ? (
          <div className="mt-3 flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <KpiCard label="Near me taps" displayValue={formatInt(mapUsage.headline.nearMeTaps)} value={mapUsage.headline.nearMeTaps} previousValue={mapUsage.headline.previousNearMeTaps} />
              <KpiCard label="Searches" displayValue={formatInt(mapUsage.headline.searches)} value={mapUsage.headline.searches} previousValue={mapUsage.headline.previousSearches} />
              <KpiCard label="Place cards opened" displayValue={formatInt(mapUsage.headline.cardsOpened)} value={mapUsage.headline.cardsOpened} previousValue={mapUsage.headline.previousCardsOpened} />
              <KpiCard
                label="Switched to Spanish"
                displayValue={cfVisits === null ? `${formatInt(mapUsage.headline.localeSwitchedToEs)} ${mapUsage.headline.localeSwitchedToEs === 1 ? "switch" : "switches"}` : formatPct(localeEsPct)}
                value={cfVisits === null ? mapUsage.headline.localeSwitchedToEs : (localeEsPct ?? 0)}
                previousValue={cfVisits === null ? mapUsage.headline.previousLocaleSwitchedToEs : (previousLocaleEsPct ?? undefined)}
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <h4 className={`${groupTitleClass} mb-1`}>Most opened places</h4>
                <BarList
                  items={placeUsage.slice(0, LIST_ROWS).map((p) => ({
                    id: p.venueId,
                    label: p.name ?? "Removed place",
                    value: p.count,
                    displayValue: pluralize(p.count, "open"),
                    href: p.href ?? undefined,
                  }))}
                  emptyMessage="No place cards opened yet this period."
                />
              </div>
              <div>
                <h4 className={`${groupTitleClass} mb-1`}>Top searches</h4>
                <BarList
                  items={mapUsage.topSearches.slice(0, LIST_ROWS).map((s) => ({
                    label: s.term,
                    value: s.count,
                    displayValue: `${formatInt(s.count)} ${s.count === 1 ? "search" : "searches"}`,
                    note: s.zeroResults ? "Nothing found" : undefined,
                  }))}
                  emptyMessage="Not enough repeated searches yet to say."
                />
                <p className="mt-1 text-xs text-[var(--color-ink-500)]">
                  Only terms searched 3 or more times.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <h4 className={`${groupTitleClass} mb-1`}>After opening a card, people…</h4>
                <BarList
                  items={[
                    { label: "Directions (walk)", value: mapUsage.cardActions.directionsWalk, displayValue: formatPct(pctOf(mapUsage.cardActions.directionsWalk, mapUsage.headline.cardsOpened)) },
                    { label: "Directions (bus)", value: mapUsage.cardActions.directionsBus, displayValue: formatPct(pctOf(mapUsage.cardActions.directionsBus, mapUsage.headline.cardsOpened)) },
                    { label: "Directions (drive)", value: mapUsage.cardActions.directionsDrive, displayValue: formatPct(pctOf(mapUsage.cardActions.directionsDrive, mapUsage.headline.cardsOpened)) },
                    { label: "Call", value: mapUsage.cardActions.call, displayValue: formatPct(pctOf(mapUsage.cardActions.call, mapUsage.headline.cardsOpened)) },
                    { label: "Website", value: mapUsage.cardActions.website, displayValue: formatPct(pctOf(mapUsage.cardActions.website, mapUsage.headline.cardsOpened)) },
                    { label: "Save", value: mapUsage.cardActions.save, displayValue: formatPct(pctOf(mapUsage.cardActions.save, mapUsage.headline.cardsOpened)) },
                    { label: "Share", value: mapUsage.cardActions.share, displayValue: formatPct(pctOf(mapUsage.cardActions.share, mapUsage.headline.cardsOpened)) },
                    { label: "Report", value: mapUsage.cardActions.report, displayValue: formatPct(pctOf(mapUsage.cardActions.report, mapUsage.headline.cardsOpened)) },
                  ]}
                  // Each bar is the share of cards opened shown beside it, so a full bar means every card.
                  max={mapUsage.headline.cardsOpened || undefined}
                  emptyMessage="No card actions yet this period."
                />
                <p className="mt-1 text-xs text-[var(--color-ink-500)]">Share of cards opened this period.</p>
                {/* #919: taps on a place's own page, as plain counts: that page isn't a card, so a share of cards opened would mislead. */}
                <h4 className={`${groupTitleClass} mb-1 mt-4`}>On a place&rsquo;s own page, people…</h4>
                <BarList
                  items={[
                    { label: "Directions", value: mapUsage.cardActions.venuePageDirections, displayValue: formatInt(mapUsage.cardActions.venuePageDirections) },
                    { label: "Call", value: mapUsage.cardActions.venuePageCall, displayValue: formatInt(mapUsage.cardActions.venuePageCall) },
                  ]}
                  emptyMessage="No taps on place pages yet this period."
                />
              </div>
              <div>
                <h4 className={`${groupTitleClass} mb-1`}>Filters people use</h4>
                <BarList
                  items={mapUsage.filters.slice(0, LIST_ROWS).map((f) => ({
                    label: filterLabel(f.filter),
                    value: f.count,
                    displayValue: cfVisits ? formatPct(pctOf(f.count, cfVisits)) : pluralize(f.count, "toggle"),
                  }))}
                  // `||`: a visit count of 0 must not become a scale of 0 (every bar full).
                  max={cfVisits || undefined}
                  emptyMessage="No filters toggled on yet this period."
                />
                {!!cfVisits && mapUsage.filters.length > 0 && (
                  <p className="mt-1 text-xs text-[var(--color-ink-500)]">Share of visitors this period.</p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <h4 className={`${groupTitleClass} mb-1`}>Location shared?</h4>
                <BarList
                  items={[
                    { label: "Said yes", value: mapUsage.location.granted, displayValue: formatInt(mapUsage.location.granted) },
                    { label: "Said no", value: mapUsage.location.denied, displayValue: formatInt(mapUsage.location.denied) },
                    { label: "Timed out, no location found", value: mapUsage.location.timeout, displayValue: formatInt(mapUsage.location.timeout) },
                    { label: "Phone couldn’t find its location", value: mapUsage.location.unavailable, displayValue: formatInt(mapUsage.location.unavailable) },
                    { label: "Never asked", value: neverAskedLocation, displayValue: formatInt(neverAskedLocation) },
                  ]}
                  emptyMessage="No location prompts yet this period."
                />
              </div>
              <div>
                <h4 className={`${groupTitleClass} mb-1`}>Came from a flyer or link tag</h4>
                <BarList
                  items={mapUsage.utmSources.slice(0, LIST_ROWS).map((u) => ({
                    label: u.campaign ? `${u.source} · ${u.campaign}` : u.source,
                    value: u.sessions,
                    displayValue: pluralize(u.sessions, "visit"),
                  }))}
                  emptyMessage="No tagged flyer or link visits yet this period."
                />
              </div>
            </div>
          </div>
        ) : (
          <p className="mt-2 text-sm text-[var(--color-ink-500)]">Usage numbers are unavailable right now.</p>
        )}
      </section>
    </>
  );
}

/**
 * Live path, streamed inside the page's Suspense when no usable snapshot
 * exists: fetches both sections (and stores what came back), then renders
 * them together.
 */
export async function LiveDashboardAnalytics({
  db,
  env,
  period,
  now,
  venues,
}: {
  db: D1Database;
  env: Parameters<typeof refreshDashboardSnapshot>[1];
  period: DashboardPeriod;
  now: Date;
  venues: DashboardAnalyticsProps["venues"];
}) {
  const { visitors, mapUsage } = await refreshDashboardSnapshot(db, env, period, now);
  return <DashboardAnalyticsSections visitors={visitors} mapUsage={mapUsage} venues={venues} posthogProjectId={env.POSTHOG_PROJECT_ID} />;
}

/** One shimmer group: a heading line, then bar-list lines (20 px rows, like BarList's). */
function SkeletonList({ rows }: { rows: number }) {
  return (
    <div className="space-y-2">
      <div className="pfm-skeleton h-4 w-32" />
      {Array.from({ length: rows }, (_, j) => (
        <div key={j} className="pfm-skeleton h-5 w-full" />
      ))}
    </div>
  );
}

/** Suspense fallback: shimmer blocks (DESIGN.md "Waiting and loading") shaped like the two sections (a tile row, then lists two across from 640) and holding their reserved heights, so the page doesn't jump when they arrive. */
export function DashboardAnalyticsSkeleton() {
  return (
    <>
      <p role="status" className="sr-only">
        Loading visitor and map numbers…
      </p>
      {[
        { heading: "w-24", lists: 2, minHeight: VISITORS_MIN_HEIGHT },
        { heading: "w-56", lists: 6, minHeight: MAP_USAGE_MIN_HEIGHT },
      ].map((s, i) => (
        <div key={i} className={`${cardClass} ${s.minHeight} space-y-4`} aria-hidden="true">
          <div className={`pfm-skeleton h-6 ${s.heading}`} />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {Array.from({ length: 4 }, (_, j) => (
              <div key={j} className="rounded-[var(--radius-lg)] bg-[var(--color-bone-50)] p-4">
                <div className="pfm-skeleton h-3 w-20" />
                <div className="pfm-skeleton mt-3 h-7 w-16" />
              </div>
            ))}
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {Array.from({ length: s.lists }, (_, j) => (
              <SkeletonList key={j} rows={4} />
            ))}
          </div>
        </div>
      ))}
    </>
  );
}
