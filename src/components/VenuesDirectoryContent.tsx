"use client";

/**
 * VenuesDirectoryContent — visible body of /venues.
 *
 * Extracted from src/app/(site)/venues/page.tsx so the directory's headings and
 * per-venue hours text read the visitor's locale via useLocale() (#289),
 * while the page itself stays a server-rendered, crawlable Server Component
 * (no cookies() read — ARCHITECTURE.md "i18n model", #287). The
 * grouped-by-category data is computed server-side by groupVenuesByCategory
 * (src/lib/venueGroups.ts, pure and locale-independent) and passed in.
 */

import Link from "next/link";
import { t } from "@/lib/i18n";
import { useLocale } from "@/lib/LocaleContext";
import { useDocumentTitle } from "@/lib/useDocumentTitle";
import { localizedHref } from "@/lib/localizedHref";
import { pageDocumentTitle } from "@/lib/site";
import { EVENTS, track } from "@/lib/analytics";
import SiteFooter from "@/components/SiteFooter";
import { DISPLAY_DAY_KEYS, formatSlot, describeIrregularSchedule } from "@/lib/hours";
import { PLACEHOLDER_ADDRESS } from "@/lib/venueSummary";
import type { Venue, VenueCategory } from "@/types/venue";
import PageNav, { PAGE_NAV_CLEARANCE } from "./PageNav";

const HUB_LINKS = [
  { path: "/food-pantries", labelKey: "footer.foodPantries" },
  { path: "/snap-wic-stores", labelKey: "footer.snapWic" },
  { path: "/community-gardens", labelKey: "footer.gardens" },
  { path: "/blessing-boxes", labelKey: "footer.boxes" },
] as const;

interface VenuesDirectoryContentProps {
  groups: { category: VenueCategory; items: Venue[] }[];
}

export default function VenuesDirectoryContent({ groups }: VenuesDirectoryContentProps) {
  const { locale, tree } = useLocale();
  // <title> follows locale client-side (#589) — venues.documentTitle
  // matches page.tsx's metadata title exactly ("All Food Resources").
  // skip under /es (#689 PR 2): the server title there is already Spanish.
  useDocumentTitle(pageDocumentTitle(t("venues.documentTitle", locale)), {
    skip: tree === "es",
  });

  return (
    <main className={"flex flex-col min-h-screen bg-[var(--color-bone-50)] " + PAGE_NAV_CLEARANCE}>
      <PageNav locale={locale} backHref={localizedHref("/", tree)} />

      {/* Page content */}
      <div className="flex-1 w-full max-w-lg mx-auto px-4 py-8 space-y-8">
        <div>
          <h1
            className="text-3xl font-normal text-balance text-[var(--color-ink-900)]"
            style={{ fontFamily: "var(--font-display)" }}
          >
            {t("venues.heading", locale)}
          </h1>
          <p className="mt-2 text-sm text-[var(--color-ink-700)]">
            {t("venues.intro", locale)}
          </p>
          {/* SEO Phase 3 hubs (#709): crawlable links to the topic pages. */}
          <nav aria-label={t("venues.browseTopics", locale)} className="mt-3">
            <p className="text-sm font-semibold text-[var(--color-ink-700)]">
              {t("venues.browseTopics", locale)}
            </p>
            <ul className="flex flex-col">
              {HUB_LINKS.map(({ path, labelKey }) => (
                <li key={path}>
                  <Link
                    href={localizedHref(path, tree)}
                    className={
                      "inline-flex items-center min-h-12 text-base font-semibold text-[var(--color-sage-600)] " +
                      "hover:text-[var(--color-sage-700)] transition-colors " +
                      "focus-visible:outline-none focus-visible:ring-2 " +
                      "focus-visible:ring-[var(--color-sage-500)] rounded"
                    }
                  >
                    {t(labelKey, locale)}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>

        {groups.map(({ category, items }) => {
          const headingId = `${category}-heading`;
          return (
            <section key={category} aria-labelledby={headingId}>
              <h2
                id={headingId}
                // #534: --color-ink-800 was never defined in globals.css
                // @theme — DESIGN.md documents ink-700 as the token for
                // "all body text and headings," which this section heading
                // is; matches the identical heading pattern already fixed
                // in AboutContent/ResourcesContent/HamburgerMenu/FilterPanel.
                className="text-lg font-semibold text-[var(--color-ink-700)] mb-2"
              >
                {t(`category.full.${category}`, locale)}
              </h2>
              <ul className="space-y-4">
                {items.map((v) => {
                  const openDays = DISPLAY_DAY_KEYS.filter(
                    (day) => (v.hours_weekly?.[day]?.length ?? 0) > 0,
                  ).map(
                    (day) =>
                      `${t(`day.${day}`, locale)} ${v.hours_weekly![day]!.map(formatSlot).join(", ")}`,
                  );
                  // #400: a venue with ONLY hours_irregular (no weekly days)
                  // used to fall straight to "No hours listed" — inaccurate
                  // now that a real schedule exists for it. Falls back to the
                  // irregular entries' prose description before "no hours."
                  const irregularText = (v.hours_irregular ?? [])
                    .map((entry) => describeIrregularSchedule(entry, locale, t))
                    .filter((s) => s.length > 0)
                    .join(" · ");
                  const hoursText =
                    openDays.length > 0
                      ? openDays.join(" · ")
                      : irregularText.length > 0
                        ? irregularText
                        : t("venues.noHours", locale);

                  return (
                    <li key={v.id} style={{ contentVisibility: "auto", containIntrinsicSize: "auto 88px" }}>
                      <Link
                        href={localizedHref(`/venue/${v.id}`, tree)}
                        data-attr="hub-venue-link"
                        onClick={() => void track(EVENTS.HUB_VENUE_CLICKED, { venueId: v.id, hub: "venues" })}
                        className={
                          "inline-flex items-center min-h-12 text-base font-semibold text-[var(--color-sage-600)] " +
                          "hover:text-[var(--color-sage-700)] transition-colors " +
                          "focus-visible:outline-none focus-visible:ring-2 " +
                          "focus-visible:ring-[var(--color-sage-500)] rounded"
                        }
                      >
                        {v.name}
                      </Link>
                      {/* Truth rule: never show the OSM placeholder (same guard as the hub pages). */}
                      {v.address !== PLACEHOLDER_ADDRESS && (
                        <p className="mt-0.5 text-sm text-[var(--color-ink-500)]">{v.address}</p>
                      )}
                      <p className="mt-0.5 text-sm text-[var(--color-ink-500)]">{hoursText}</p>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>

      {/* Site footer: links back to map, about, privacy, suggest */}
      <SiteFooter />
    </main>
  );
}
