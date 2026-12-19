"use client";

/**
 * Walk / Bus / Drive direction buttons, in-card walking route status
 * (`WalkRouteStatus`), and turn-by-turn stepper (`WalkStepper`, shared with
 * `RouteStrip`). Bus/Drive open Google Maps with `origin` omitted so Google
 * uses device location; turn instructions come pre-localized from Mapbox.
 */

import { useId, useState } from "react";
import {
  ArrowUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CornerUpLeft,
  CornerUpRight,
  MapPin as MapPinIcon,
} from "lucide-react";
import type { Venue } from "@/types/venue";
import type { WalkStep } from "@/components/Map";
import { t, type Locale } from "@/lib/i18n";
import { PRESS_FEEDBACK } from "@/lib/interactionStyles";
import { track, EVENTS } from "@/lib/analytics";
import { googleMapsUrl } from "@/lib/googleMapsUrl";

export interface RouteInfo {
  distance: string;
  duration: string;
}

export type { WalkStep } from "@/components/Map";

interface DirectionButtonsProps {
  venue: Venue;
  onWalk: (venue: Venue) => void;
  locale: Locale;
  isRouteActive?: boolean;
  onClearRoute?: () => void;
  routeInfo?: RouteInfo | null;
  walkSteps?: WalkStep[] | null;
  showLocationHint?: boolean;
  activeStepIndex?: number;
  onStepChange?: (index: number) => void;
}

// Show feet under ~0.1 mi (160 m) so short steps don't round to "0.0 mi".
const FT_THRESHOLD_METERS = 160;
const METERS_PER_FOOT = 0.3048;
const METERS_PER_MILE = 1609.34;

function formatStepDistance(meters: number, locale: Locale): string {
  if (meters === 0) return "";
  if (meters < FT_THRESHOLD_METERS) {
    const ft = Math.round(meters / METERS_PER_FOOT);
    return t("directions.stepFt", locale, { distance: String(ft) });
  }
  const mi = (meters / METERS_PER_MILE).toFixed(2);
  return t("directions.stepMi", locale, { distance: mi });
}

interface WalkStepsListProps {
  steps: Array<{ instruction: string; distance: number }>;
  locale: Locale;
  id?: string;
  hidden?: boolean;
  className?: string;
  onSelectStep?: (index: number) => void;
  activeIndex?: number;
}

function WalkStepsList({ steps, locale, id, hidden, className, onSelectStep, activeIndex }: WalkStepsListProps) {
  return (
    <ol
      id={id}
      data-testid="walk-steps-list"
      aria-label={t("directions.stepsListLabel", locale)}
      hidden={hidden}
      className={className}
    >
      {steps.map((step, i) => {
        const distText = formatStepDistance(step.distance, locale);
        const rowContent = (
          <>
            <span className="shrink-0 w-5 text-right text-[var(--color-ink-400)] text-xs font-mono select-none">
              {i + 1}.
            </span>
            <span className="flex-1">{step.instruction}</span>
            {distText && (
              <span className="shrink-0 text-xs text-[var(--color-ink-400)] font-mono">
                {distText}
              </span>
            )}
          </>
        );
        return (
          <li key={i} className="flex items-start gap-2">
            {onSelectStep ? (
              <button
                type="button"
                onClick={() => onSelectStep(i)}
                className={
                  "flex flex-1 min-h-12 items-center gap-2 py-1 text-left rounded " +
                  (i === activeIndex ? "text-[var(--color-sage-700)] font-medium" : "") +
                  " focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)]"
                }
              >
                {rowContent}
              </button>
            ) : (
              rowContent
            )}
          </li>
        );
      })}
    </ol>
  );
}

function TurnGlyph({
  maneuverType,
  maneuverModifier,
}: {
  maneuverType?: string;
  maneuverModifier?: string;
}) {
  const className = "h-5 w-5 shrink-0 text-[var(--color-sage-600)]";
  if (maneuverType === "arrive" || maneuverType === "depart") {
    return <MapPinIcon className={className} aria-hidden />;
  }
  if (maneuverModifier?.includes("left")) {
    return <CornerUpLeft className={className} aria-hidden />;
  }
  if (maneuverModifier?.includes("right")) {
    return <CornerUpRight className={className} aria-hidden />;
  }
  return <ArrowUp className={className} aria-hidden />;
}

const stepNavClass =
  "flex h-12 w-12 shrink-0 items-center justify-center rounded-[var(--radius-md)] " +
  "bg-[var(--color-sage-600)] text-[var(--color-bone-50)] " +
  "disabled:bg-[var(--color-bone-200)] disabled:text-[var(--color-ink-400)] " +
  "hover:enabled:bg-[var(--color-sage-700)] " +
  PRESS_FEEDBACK + " " +
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)] focus-visible:ring-offset-1";

export interface WalkStepperProps {
  /** Includes steps whose `location` is undefined; callers must guard before camera focus. */
  steps: WalkStep[];
  activeIndex: number;
  onStepChange: (index: number) => void;
  locale: Locale;
  className?: string;
}

export function WalkStepper({
  steps,
  activeIndex,
  onStepChange,
  locale,
  className,
}: WalkStepperProps) {
  const [allTurnsOpen, setAllTurnsOpen] = useState(false);
  const allTurnsId = useId();

  const total = steps.length;
  // Clamp in case a route swap leaves `activeIndex` past the new step count.
  const index = Math.min(Math.max(activeIndex, 0), Math.max(total - 1, 0));
  const step = steps[index];
  if (!step) return null;

  const nextStep = steps[index + 1];
  const isLast = index === total - 1;
  const distText = formatStepDistance(step.distance, locale);
  const distanceLine =
    isLast || step.distance === 0
      ? t("directions.stepArrived", locale)
      : distText
        ? t("directions.stepIn", locale, { distance: distText })
        : null;

  return (
    <div className={className}>
      <p
        className="text-xs font-medium text-[var(--color-ink-400)]"
        data-testid="walk-stepper-counter"
      >
        {t("directions.stepCounter", locale, {
          current: String(index + 1),
          total: String(total),
        })}
      </p>

      <div
        className="mt-1 flex items-start gap-2"
        role="status"
        aria-live="polite"
        data-testid="walk-stepper-instruction"
      >
        <TurnGlyph
          maneuverType={step.maneuverType}
          maneuverModifier={step.maneuverModifier}
        />
        <span className="text-base font-semibold text-[var(--color-ink-900)]">
          {step.instruction}
        </span>
      </div>

      {distanceLine && (
        <p
          className="mt-0.5 pl-7 text-sm text-[var(--color-ink-400)]"
          data-testid="walk-stepper-distance"
        >
          {distanceLine}
        </p>
      )}

      {nextStep && (
        <p
          className="mt-2 border-t border-[var(--color-bone-200)] pt-2 text-xs text-[var(--color-ink-400)]"
          data-testid="walk-stepper-then"
        >
          {t("directions.stepThen", locale, { instruction: nextStep.instruction })}
        </p>
      )}

      <div className="mt-3 flex items-center justify-between gap-2">
        <button
          type="button"
          data-testid="walk-stepper-back"
          aria-label={t("directions.stepBack", locale)}
          disabled={index === 0}
          onClick={() => onStepChange(index - 1)}
          className={stepNavClass}
        >
          <ChevronLeft className="h-5 w-5" aria-hidden />
        </button>
        <button
          type="button"
          data-testid="walk-stepper-next"
          aria-label={t("directions.stepNext", locale)}
          disabled={isLast}
          onClick={() => onStepChange(index + 1)}
          className={stepNavClass}
        >
          <ChevronRight className="h-5 w-5" aria-hidden />
        </button>
      </div>

      <div className="mt-2">
        <button
          type="button"
          data-testid="walk-stepper-all-turns-toggle"
          aria-expanded={allTurnsOpen}
          aria-controls={allTurnsId}
          onClick={() => setAllTurnsOpen((v) => !v)}
          className={
            "inline-flex items-center min-h-12 -my-2 gap-1 text-sm font-medium text-[var(--color-sage-600)] " +
            "hover:text-[var(--color-sage-700)] " +
            PRESS_FEEDBACK + " " +
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)] rounded"
          }
        >
          {allTurnsOpen ? (
            <>
              <ChevronUp className="h-4 w-4" aria-hidden />
              {t("directions.fewerTurns", locale)}
            </>
          ) : (
            <>
              <ChevronDown className="h-4 w-4" aria-hidden />
              {t("directions.allTurns", locale)}
            </>
          )}
        </button>

        <WalkStepsList
          steps={steps}
          locale={locale}
          id={allTurnsId}
          hidden={!allTurnsOpen}
          onSelectStep={onStepChange}
          activeIndex={index}
          className="mt-2 space-y-1.5 text-sm text-[var(--color-ink-700)] max-h-48 overflow-y-auto overscroll-contain"
        />
      </div>
    </div>
  );
}

export interface WalkRouteStatusProps {
  venue: Pick<Venue, "id" | "name" | "lat" | "lng">;
  locale: Locale;
  isRouteActive: boolean;
  routeInfo?: RouteInfo | null;
  walkSteps?: WalkStep[] | null;
  showLocationHint?: boolean;
  /** Passed from caller so its trigger button's `aria-describedby` matches the hint `<p>`. */
  locationHintId: string;
  /** Renders an explicit "Clear route" button (used by BoxCardBody, whose address trigger keeps its label). */
  onClearRoute?: () => void;
  activeStepIndex?: number;
  onStepChange?: (index: number) => void;
}

export function WalkRouteStatus({
  venue,
  locale,
  isRouteActive,
  routeInfo = null,
  walkSteps = null,
  showLocationHint = false,
  locationHintId,
  onClearRoute,
  activeStepIndex = 0,
  onStepChange = () => {},
}: WalkRouteStatusProps) {
  const walkGoogleUrl = googleMapsUrl(venue.lat, venue.lng, "walking");

  const stepperSteps = walkSteps ?? [];
  const hasSteps = isRouteActive && stepperSteps.length > 0;

  return (
    <>
      {!isRouteActive && showLocationHint && (
        <p
          id={locationHintId}
          data-testid="walk-location-hint"
          role="status"
          aria-live="polite"
          className="mt-2 text-sm text-[var(--color-ink-500)]"
        >
          {t("directions.locationHint", locale)}
        </p>
      )}

      {isRouteActive && routeInfo && (
        <div
          data-testid="walking-route-info"
          className={[
            "mt-2 flex items-center justify-center gap-2",
            "text-sm font-semibold text-[var(--color-sage-700)]",
          ].join(" ")}
        >
          <span data-testid="walking-route-distance">
            {t("directions.routeDistance", locale, { distance: routeInfo.distance })}
          </span>
          <span aria-hidden>·</span>
          <span data-testid="walking-route-duration">
            {t("directions.routeDuration", locale, { duration: routeInfo.duration })}
          </span>
        </div>
      )}

      {hasSteps && (
        // KNOWN LIMITATION: turn instructions stay in the language active at fetch
        // time if the visitor toggles EN/ES mid-route, until they tap Walk again.
        <WalkStepper
          // Keyed on venue.id so local "All turns" open state resets when switching venues.
          key={venue.id}
          steps={stepperSteps}
          activeIndex={activeStepIndex}
          onStepChange={onStepChange}
          locale={locale}
          className="mt-2"
        />
      )}

      {isRouteActive && onClearRoute && (
        <div className="mt-2 flex">
          <button
            type="button"
            data-testid="walk-clear-route"
            onClick={onClearRoute}
            className={
              // min-h-12 + -my-2 gives a 48px hit target in a 32px footprint; mt-4 below prevents overlap.
              "inline-flex items-center min-h-12 -my-2 text-sm font-medium text-[var(--color-sage-600)] " +
              "hover:text-[var(--color-sage-700)] underline-offset-2 hover:underline " +
              PRESS_FEEDBACK + " " +
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)]"
            }
          >
            {t("directions.clearRoute", locale)}
          </button>
        </div>
      )}

      {isRouteActive && (
        <div className="mt-4 flex justify-center">
          <a
            data-testid="walk-googlemaps-link"
            href={walkGoogleUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t("directions.openInGoogleMapsAria", locale, { name: venue.name })}
            className={
              "inline-flex items-center min-h-12 -my-2 text-xs text-[var(--color-ink-500)] underline underline-offset-2 " +
              "hover:text-[var(--color-ink-700)] " +
              PRESS_FEEDBACK + " " +
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)]"
            }
          >
            {t("directions.openInGoogleMaps", locale)}
          </a>
        </div>
      )}
    </>
  );
}

const baseClass =
  "flex-1 flex items-center justify-center gap-1.5 px-3 py-2.5 min-h-12 rounded-[var(--radius-md)] " +
  "text-sm font-semibold transition-colors duration-150 " +
  PRESS_FEEDBACK + " " +
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)] focus-visible:ring-offset-1";

const walkActiveClass =
  baseClass +
  " bg-[var(--color-sage-100)] text-[var(--color-sage-700)] border border-[var(--color-sage-600)]";

const walkInactiveClass =
  baseClass +
  " bg-[var(--color-sage-600)] text-[var(--color-bone-50)] hover:bg-[var(--color-sage-700)]";

const externalClass =
  baseClass +
  " bg-[var(--color-bone-50)] text-[var(--color-ink-700)] border border-[var(--color-bone-300)] " +
  "hover:bg-[var(--color-sage-100)] hover:border-[var(--color-ink-400)]";

export default function DirectionButtons({
  venue,
  onWalk,
  locale,
  isRouteActive = false,
  onClearRoute,
  routeInfo = null,
  walkSteps = null,
  showLocationHint = false,
  activeStepIndex = 0,
  onStepChange = () => {},
}: DirectionButtonsProps) {
  const locationHintId = useId();

  const busUrl = googleMapsUrl(venue.lat, venue.lng, "transit");
  const driveUrl = googleMapsUrl(venue.lat, venue.lng, "driving");

  function handleWalkClick() {
    if (isRouteActive && onClearRoute) {
      onClearRoute();
    } else {
      void track(EVENTS.DIRECTIONS_CLICKED, { mode: "walk", venueId: venue.id, surface: "map" });
      onWalk(venue);
    }
  }

  const walkLabel = isRouteActive
    ? t("directions.clearRoute", locale)
    : t("directions.walkAriaLabel", locale, { name: venue.name });
  const walkVisibleLabel = isRouteActive
    ? t("directions.clearRoute", locale)
    : t("directions.walk", locale);

  return (
    <div>
      <div className="flex gap-2">
        <button
          type="button"
          aria-label={walkLabel}
          aria-describedby={showLocationHint ? locationHintId : undefined}
          onClick={handleWalkClick}
          className={isRouteActive ? walkActiveClass : walkInactiveClass}
        >
          {walkVisibleLabel}
        </button>

        <a
          href={busUrl}
          target="_blank"
          rel="noopener noreferrer"
          data-attr="directions-bus"
          onClick={() => void track(EVENTS.DIRECTIONS_CLICKED, { mode: "bus", venueId: venue.id, surface: "map" })}
          aria-label={t("directions.busAriaLabel", locale, { name: venue.name })}
          className={externalClass}
        >
          {t("directions.bus", locale)}
        </a>

        <a
          href={driveUrl}
          target="_blank"
          rel="noopener noreferrer"
          data-attr="directions-drive"
          onClick={() => void track(EVENTS.DIRECTIONS_CLICKED, { mode: "drive", venueId: venue.id, surface: "map" })}
          aria-label={t("directions.driveAriaLabel", locale, { name: venue.name })}
          className={externalClass}
        >
          {t("directions.drive", locale)}
        </a>
      </div>

      <WalkRouteStatus
        venue={venue}
        locale={locale}
        isRouteActive={isRouteActive}
        routeInfo={routeInfo}
        walkSteps={walkSteps}
        showLocationHint={showLocationHint}
        locationHintId={locationHintId}
        activeStepIndex={activeStepIndex}
        onStepChange={onStepChange}
      />
    </div>
  );
}
