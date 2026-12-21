"use client";

/**
 * Place card body for non-box venues, shared by `BottomSheet` (`variant="sheet"`,
 * collapsible detail section) and `DesktopVenueWindow` (`variant="panel"`, always
 * expanded with its action row pinned above).
 */

import { X, MapPin, Clock, CircleHelp, ExternalLink } from "lucide-react";
import type { Venue } from "@/types/venue";
import { formatMiles } from "@/lib/distance";
import { computeVenueOpenStatus, nextIrregularOccurrence, formatIrregularOccurrence } from "@/lib/hours";
import { getDisplayNotes } from "@/lib/venueNotes";
import { displayAddress } from "@/lib/venueSummary";
import { t, type Locale } from "@/lib/i18n";
import { safeUrl } from "@/lib/safeUrl";
import { HIDDEN_UNTIL_FOCUS, PRESS_FEEDBACK } from "@/lib/interactionStyles";
import { track, EVENTS } from "@/lib/analytics";
import type { Walk } from "@/lib/useWalkingRoute";
import ReportVenueButton from "@/components/ReportVenueButton";
import VenueActionRow from "@/components/VenueActionRow";
import HoursList from "@/components/HoursList";
import DirectionButtons from "@/components/DirectionButtons";
import EventHereLine, { type EventHere } from "@/components/EventHereLine";
import CategoryLabel from "@/components/CategoryLabel";

interface VenueCardBodyProps {
  venue: Venue & { distanceMiles?: number };
  variant: "sheet" | "panel";
  locale: Locale;
  walk?: Walk;
  eventHere?: EventHere | null;
  /** "sheet" only: keyboard-only close button at the end of the action row. */
  onClose?: () => void;
  /** "sheet" only: grab-bar expanded state. */
  expanded?: boolean;
  /** "sheet" only: expand when tapping the collapsed detail peek. */
  onRequestExpand?: () => void;
  /** "sheet" only: detail section id for the grab bar's `aria-controls`. */
  detailSectionId?: string;
  /** "panel" only: heading id focused by DesktopSidePanel and referenced by `aria-labelledby`. */
  nameId?: string;
}

export default function VenueCardBody({
  venue,
  variant,
  locale,
  walk,
  eventHere = null,
  onClose,
  expanded = false,
  onRequestExpand,
  detailSectionId,
  nameId,
}: VenueCardBodyProps) {
  const sheet = variant === "sheet";
  const open = !sheet || expanded;
  const status = computeVenueOpenStatus(venue);
  const nextOccurrence = venue.hours_irregular ? nextIrregularOccurrence(venue.hours_irregular) : null;
  const displayNotes = getDisplayNotes(venue);
  const iconSm = sheet ? 14 : 12;
  const sectionHeading =
    (sheet ? "text-[11px]" : "text-[10px]") +
    " font-semibold uppercase tracking-wider text-[var(--color-ink-400)] mb-2";

  const details = (
    <>
      <div className={sheet ? "flex gap-2.5" : "flex gap-2"}>
        <MapPin size={sheet ? 16 : 14} className="text-[var(--color-ink-400)] shrink-0 mt-0.5" aria-hidden />
        <div>
          <p className="text-sm text-[var(--color-ink-700)]">{displayAddress(venue)}</p>
          {venue.distanceMiles !== undefined && (
            <p className={`${sheet ? "text-sm" : "text-xs"} text-[var(--color-ink-400)] font-mono mt-0.5`}>
              {formatMiles(venue.distanceMiles)} {t("distance.fromYou", locale)}
            </p>
          )}
        </div>
      </div>

      {(venue.accepts_snap || venue.accepts_wic) && (
        <div className="flex flex-wrap gap-2">
          {venue.accepts_snap && (
            <span className={`inline-flex items-center ${sheet ? "px-2.5 py-1 rounded-md text-sm" : "px-2 py-0.5 rounded text-xs"} font-medium bg-[var(--color-sage-100)] text-[var(--color-sage-700)]`}>
              {t("detail.acceptsSnap", locale)}
            </span>
          )}
          {venue.accepts_wic && (
            <span className={`inline-flex items-center ${sheet ? "px-2.5 py-1 rounded-md text-sm" : "px-2 py-0.5 rounded text-xs"} font-medium bg-[var(--color-sage-100)] text-[var(--color-sage-700)]`}>
              {t("detail.acceptsWic", locale)}
            </span>
          )}
        </div>
      )}

      {(venue.hours_weekly || venue.hours_irregular) && (
        <section aria-label={t("detail.hours", locale)}>
          <h3 className={sectionHeading}>{t("detail.hours", locale)}</h3>
          <HoursList hours_weekly={venue.hours_weekly} hours_irregular={venue.hours_irregular} compact={!sheet} />
        </section>
      )}

      {/* safeUrl rejects non-http(s) URLs from untrusted OSM data. */}
      {venue.source.toLowerCase().includes("plentiful") && safeUrl(venue.url) && (
        <a
          href={safeUrl(venue.url)!}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => void track(EVENTS.WEBSITE_CLICKED, { venueId: venue.id, surface: "map" })}
          className={
            "flex items-center justify-between gap-2 w-full min-h-12 " +
            (sheet ? "px-4 py-3 " : "px-3 py-2.5 ") +
            "rounded-[var(--radius-md)] border border-[var(--color-sage-500)] " +
            "bg-[var(--color-sage-50)] text-sm font-medium text-[var(--color-sage-700)] " +
            "hover:bg-[var(--color-sage-100)] transition-colors " +
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)]"
          }
        >
          <span>{t("detail.plentifulLink", locale)}</span>
          <ExternalLink size={sheet ? 15 : 14} className="shrink-0" aria-hidden />
        </a>
      )}

      <ReportVenueButton venueId={venue.id} locale={locale} />
    </>
  );

  return (
    // No top padding: on sheet the action row's -m-1 tap boxes meet the grab bar's tap box edge-to-edge.
    <div className={sheet ? "flex flex-col px-5 pb-[max(1rem,env(safe-area-inset-bottom))] gap-3" : "flex flex-col px-4 pb-4 gap-3"}>
      {sheet && (
        <VenueActionRow
          venue={venue}
          locale={locale}
          close={
            onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label={t("detail.close", locale)}
                className={
                  HIDDEN_UNTIL_FOCUS + " flex items-center justify-center w-12 h-12 rounded-md " +
                  "text-[var(--color-ink-500)] hover:bg-[var(--color-sage-100)] transition-colors " +
                  PRESS_FEEDBACK + " " +
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)]"
                }
              >
                <X size={18} aria-hidden />
              </button>
            )
          }
        />
      )}
      <h2
        id={nameId}
        // Programmatically focused by DesktopSidePanel without entering Tab order.
        tabIndex={nameId ? -1 : undefined}
        className="text-xl font-normal text-[var(--color-ink-900)] leading-tight outline-none"
        style={{ fontFamily: "var(--font-display)" }}
      >
        {venue.name}
      </h2>

      <CategoryLabel
        category={venue.category}
        label={t(`category.full.${venue.category}`, locale)}
        benefits={[
          ...(venue.accepts_snap ? [t("badge.snap", locale)] : []),
          ...(venue.accepts_wic ? [t("badge.wic", locale)] : []),
        ]}
      />

      {eventHere && <EventHereLine {...eventHere} />}

      {venue.operator && (
        <p className="text-xs text-[var(--color-ink-500)] -mt-1">
          {t("operator.operated_by", locale)}{" "}
          <a
            href="https://pueblofoodproject.org/"
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-[var(--color-ink-700)] hover:text-[var(--color-sage-600)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)] rounded"
          >
            {venue.operator}
          </a>
        </p>
      )}

      {/* whitespace-nowrap per item so long Spanish strings wrap as whole units rather than mid-phrase. */}
      <div className={`flex flex-wrap items-center ${sheet ? "gap-x-4 gap-y-1 text-sm" : "gap-x-3 gap-y-1 text-xs"} text-[var(--color-ink-500)]`}>
        {venue.distanceMiles !== undefined && (
          <span className={`flex items-center whitespace-nowrap ${sheet ? "gap-1.5" : "gap-1"}`}>
            <MapPin size={iconSm} aria-hidden className="text-[var(--color-ink-400)]" />
            {formatMiles(venue.distanceMiles)} {t("distance.fromYou", locale)}
          </span>
        )}
        {status && status.state !== "no_hours" && (
          <span className={`flex items-center whitespace-nowrap ${sheet ? "gap-1.5" : "gap-1"}`}>
            <Clock size={iconSm} aria-hidden className="text-[var(--color-ink-400)]" />
            {status.state === "open"
              ? `${t("badge.openNow", locale)} · ${t("badge.closesAt", locale, { time: status.time })}`
              : status.state === "opens_at"
              ? t("badge.opensAt", locale, { time: status.time })
              : t("badge.closedToday", locale)}
          </span>
        )}
        {/* Distinct icon from Clock because "no_hours" venues pass the "Open now" filter. */}
        {status && status.state === "no_hours" && (
          <span className={`flex items-center whitespace-nowrap ${sheet ? "gap-1.5" : "gap-1"} text-[var(--color-ink-700)] font-medium`}>
            <CircleHelp size={iconSm} aria-hidden className="text-[var(--color-ink-700)]" />
            {t("badge.hoursUnknown", locale)}
          </span>
        )}
      </div>
      {nextOccurrence && (
        <p className={`${sheet ? "text-sm" : "text-xs"} text-[var(--color-ink-500)]`}>
          {t("hours.irregular.next", locale, { when: formatIrregularOccurrence(nextOccurrence, locale) })}
        </p>
      )}

      {/* pointer-events-none while clamped: on iOS Safari a flick starting on clipped overflowing text won't scroll the sheet. */}
      {displayNotes && (
        <p className={`text-sm text-[var(--color-ink-700)] leading-relaxed${sheet ? " line-clamp-2 pointer-events-none" : ""}`}>
          {displayNotes}
        </p>
      )}

      <DirectionButtons
        venue={venue}
        onWalk={walk?.onWalk ?? (() => {})}
        locale={locale}
        isRouteActive={walk?.isActive ?? false}
        onClearRoute={walk?.onClear}
        routeInfo={walk?.info}
        walkSteps={walk?.steps}
        showLocationHint={walk?.showLocationHint}
        activeStepIndex={walk?.activeStepIndex}
        onStepChange={walk?.onStepChange}
      />

      {/* Full height so ScrollSheet measures it; `data-peek-px` sets the collapsed peek. */}
      <div
        id={detailSectionId}
        data-peek-px="64"
        onClick={open ? undefined : onRequestExpand}
        className={"relative flex flex-col gap-4 pt-1 " + (open ? "" : "cursor-pointer")}
      >
        {/* `inert` while collapsed hides half-shown controls from Tab/AT while taps still bubble to expand. */}
        <div className="contents" inert={!open}>
          {details}
        </div>
      </div>
    </div>
  );
}
