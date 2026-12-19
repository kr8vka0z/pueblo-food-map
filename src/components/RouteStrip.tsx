"use client";

/**
 * Compact phone bar shown while a walking route is active, with distance/duration,
 * Clear route, a native `<dialog>` Steps sheet (reusing `WalkStepper`), and Show card.
 */

import { useEffect, useRef, useState } from "react";
import { ChevronUp, ListOrdered, X } from "lucide-react";
import { t, type Locale } from "@/lib/i18n";
import { PRESS_FEEDBACK } from "@/lib/interactionStyles";
import { useOverlayRegistration } from "@/lib/overlayRegistry";
import { WalkStepper, type RouteInfo, type WalkStep } from "@/components/DirectionButtons";

/** Baseline height shared with `MapWrapper`'s route `fitBounds` bottom padding. */
export const ROUTE_STRIP_HEIGHT_PX = 112;

interface RouteStripProps {
  venueName: string;
  routeInfo: RouteInfo | null;
  locale: Locale;
  onShowCard: () => void;
  onClearRoute?: () => void;
  walkSteps?: WalkStep[] | null;
  activeStepIndex?: number;
  onStepChange?: (index: number) => void;
}

const linkClass =
  "py-1.5 text-sm font-medium text-[var(--color-sage-600)] " +
  "hover:text-[var(--color-sage-700)] underline-offset-2 hover:underline " +
  PRESS_FEEDBACK + " " +
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)] rounded";

const stepsButtonClass =
  "flex items-center gap-1.5 rounded-full bg-[var(--color-sage-600)] px-3.5 py-2 " +
  "text-sm font-semibold text-white hover:bg-[var(--color-sage-700)] " +
  PRESS_FEEDBACK + " " +
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)] focus-visible:ring-offset-2";

export default function RouteStrip({
  venueName,
  routeInfo,
  locale,
  onShowCard,
  onClearRoute,
  walkSteps,
  activeStepIndex = 0,
  onStepChange = () => {},
}: RouteStripProps) {
  const stepperSteps = walkSteps ?? [];
  const hasSteps = stepperSteps.length > 0;

  const [stepsOpen, setStepsOpen] = useState(false);
  useOverlayRegistration(stepsOpen);
  const dialogRef = useRef<HTMLDialogElement>(null);
  // Explicit focus restore because jsdom's `<dialog>` polyfill doesn't manage focus.
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);

  // Imperative showModal()/close() is required for native modal backdrop/focus-trap/Escape.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (stepsOpen && !dialog.open) {
      previouslyFocusedRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.showModal();
    } else if (!stepsOpen && dialog.open) {
      dialog.close();
    }
  }, [stepsOpen]);

  // Single place syncing React state and restoring focus for every close path (×, backdrop, Escape).
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    function handleClose() {
      setStepsOpen(false);
      previouslyFocusedRef.current?.focus();
    }
    dialog.addEventListener("close", handleClose);
    return () => dialog.removeEventListener("close", handleClose);
  }, []);

  return (
    <div
      data-testid="route-strip"
      style={{ minHeight: ROUTE_STRIP_HEIGHT_PX }}
      className="flex flex-col justify-center gap-2 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
    >
      <div className="flex items-baseline justify-between gap-3">
        <p
          className="min-w-0 flex-1 truncate text-base font-medium text-[var(--color-ink-900)]"
          style={{ fontFamily: "var(--font-display)" }}
        >
          {venueName}
        </p>
        {routeInfo && (
          <p data-testid="route-strip-info" className="shrink-0 text-sm font-semibold text-[var(--color-sage-700)]">
            {t("directions.routeDistance", locale, { distance: routeInfo.distance })}
            {" · "}
            {t("directions.routeDuration", locale, { duration: routeInfo.duration })}
          </p>
        )}
      </div>

      <div className="flex items-center justify-between">
        {onClearRoute ? (
          <button type="button" data-testid="route-strip-clear" onClick={onClearRoute} className={linkClass}>
            {t("directions.clearRoute", locale)}
          </button>
        ) : (
          <span />
        )}

        <div className="flex items-center gap-3">
          {hasSteps ? (
            <button
              type="button"
              data-testid="route-strip-steps"
              onClick={() => setStepsOpen(true)}
              className={stepsButtonClass}
            >
              <ListOrdered size={16} aria-hidden />
              {t("directions.steps", locale)}
            </button>
          ) : (
            <span data-testid="route-strip-no-steps" className="text-sm text-[var(--color-ink-500)]">
              {t("directions.noStepsForRoute", locale)}
            </span>
          )}

          <button
            type="button"
            data-testid="route-strip-show-card"
            onClick={onShowCard}
            className={`flex items-center gap-1 ${linkClass}`}
          >
            {t("directions.showCard", locale)}
            <ChevronUp size={16} aria-hidden />
          </button>
        </div>
      </div>

      {hasSteps && (
        <dialog
          ref={dialogRef}
          aria-label={t("directions.stepsListLabel", locale)}
          // Click on the dialog itself (not the inner content) = backdrop tap to dismiss.
          onClick={(e) => {
            if (e.target === dialogRef.current) setStepsOpen(false);
          }}
          className={
            "fixed inset-x-0 bottom-[env(safe-area-inset-bottom)] top-auto z-[900] " +
            "m-0 max-h-[70vh] w-full max-w-none border-0 bg-transparent p-0 " +
            "backdrop:bg-black/40"
          }
        >
          {/* Mounted only while open: matches jsdom visibility AND guarantees WalkStepper's local "All turns" state resets on close. */}
          {stepsOpen && (
            <div className="flex flex-col rounded-t-[var(--radius-xl)] bg-[var(--color-bone-50)] elevation-2 px-5 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
              <div className="mb-2 flex items-center justify-between gap-3">
                <p
                  className="min-w-0 flex-1 truncate text-base font-medium text-[var(--color-ink-900)]"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  {venueName}
                </p>
                <button
                  type="button"
                  data-testid="route-strip-steps-close"
                  onClick={() => setStepsOpen(false)}
                  aria-label={t("detail.close", locale)}
                  className={
                    "flex h-9 w-9 shrink-0 items-center justify-center rounded-md " +
                    "text-[var(--color-ink-500)] hover:bg-[var(--color-sage-100)] transition-colors " +
                    PRESS_FEEDBACK + " " +
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)]"
                  }
                >
                  <X size={18} aria-hidden />
                </button>
              </div>
              <WalkStepper
                steps={stepperSteps}
                activeIndex={activeStepIndex}
                onStepChange={onStepChange}
                locale={locale}
              />
            </div>
          )}
        </dialog>
      )}
    </div>
  );
}
