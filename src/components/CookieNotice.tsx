"use client";

/**
 * CookieNotice — one-line bilingual bottom cookie notice (#971), matching
 * Rescue Ready's notice-only model (Kyle, 2026-12-07).
 *
 * - Non-blocking `role="region"` bar at the bottom edge (`z-[1002]`: clears
 *   BottomNav and map controls, stays below SplashScreen `z-[9000]` and
 *   GuidedTour `z-[9500]` so onboarding is never covered).
 * - Hidden while any full-surface overlay is open (`useAnyOverlayOpen()`,
 *   matching BottomNav) so venue/box/event cards, filters, menu, and photo
 *   viewer actions are never obscured on small phones.
 * - On `/events/share` and `/es/events/share`, anchors near the top edge so
 *   ShareEventForm's sticky bottom Preview/Send action row stays uncovered.
 * - Hidden on `/admin/*`, hidden once answered (`pfm-consent` cookie), and
 *   hidden when the browser sends DNT or GPC.
 * - Clicking "Opt out" stores `pfm-consent=declined`, immediately tears down
 *   PostHog capture/replay, and wipes all `ph_*` cookies and storage keys.
 * - Uses Pueblo Food Map's `@theme` tokens (`brand-navy`, `bone-50`,
 *   `sage-600`, `sage-700`, `min-h-12` 48px touch targets).
 */

import { useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { t } from "@/lib/i18n";
import { useLocale } from "@/lib/LocaleContext";
import { localizedHref } from "@/lib/localizedHref";
import { PRESS_FEEDBACK } from "@/lib/interactionStyles";
import { setConsentChoice, shouldShowCookieNotice, subscribeConsentChange } from "@/lib/consent";
import { teardownAnalytics } from "@/lib/analytics";
import { useAnyOverlayOpen } from "@/lib/overlayRegistry";

const FOCUS_ON_NAVY =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-bone-50)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-brand-navy)]";

export default function CookieNotice() {
  const { locale, tree } = useLocale();
  const pathname = usePathname() ?? "/";
  const overlayOpen = useAnyOverlayOpen();
  const visible = useSyncExternalStore(
    subscribeConsentChange,
    () => shouldShowCookieNotice(pathname),
    () => false,
  );

  if (!visible || overlayOpen) return null;

  const anchorTop = pathname === "/events/share" || pathname === "/es/events/share";

  function handleAccept() {
    setConsentChoice("accepted");
  }

  function handleDecline() {
    teardownAnalytics();
    setConsentChoice("declined");
  }

  return (
    <div
      role="region"
      aria-label={t("cookieNotice.ariaLabel", locale)}
      aria-live="polite"
      data-testid="cookie-notice"
      className={
        // Positioned clear of BottomNav (`--bottom-nav-clearance` = 76px covers both the
        // mobile 64px+12px pill and the 2xl 44px+12px pill) so Near me / Saved / Boxes /
        // Help / Menu stay visible and tappable while the notice is open, while staying
        // below SplashScreen (z-[9000]) and GuidedTour (z-[9500]). On /events/share,
        // anchor at the top so the sticky bottom Preview/Send row stays clear on phones.
        `fixed inset-x-3 sm:inset-x-4 ${
          anchorTop
            ? "top-[max(0.5rem,env(safe-area-inset-top))]"
            : "bottom-[calc(var(--bottom-nav-clearance)+env(safe-area-inset-bottom)+0.5rem)]"
        } ` +
        "z-[1002] mx-auto max-w-3xl rounded-[var(--radius-lg)] border border-[var(--color-bone-300)]/25 " +
        "bg-[var(--color-brand-navy)] text-[var(--color-bone-50)] shadow-lg py-3 px-4 sm:px-5"
      }
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-5">
        <p className="text-balance text-center text-sm leading-relaxed sm:text-left">
          {t("cookieNotice.text", locale)}{" "}
          <Link
            href={localizedHref("/privacy", tree)}
            className={`inline-block whitespace-nowrap py-1.5 font-medium text-[var(--color-bone-50)] underline underline-offset-2 hover:text-[var(--color-bone-200)] rounded ${FOCUS_ON_NAVY}`}
          >
            {t("cookieNotice.privacyLink", locale)}
          </Link>
        </p>
        <div className="grid shrink-0 grid-cols-2 gap-2.5">
          <button
            type="button"
            data-attr="cookie-notice-opt-out"
            onClick={handleDecline}
            className={
              "inline-flex min-h-12 items-center justify-center rounded-[var(--radius-md)] " +
              "border border-[var(--color-bone-200)]/60 bg-transparent px-4 text-sm font-semibold text-[var(--color-bone-50)] " +
              "transition-colors duration-150 hover:bg-[var(--color-bone-50)]/10 " +
              PRESS_FEEDBACK + " " +
              FOCUS_ON_NAVY
            }
          >
            {t("cookieNotice.optOut", locale)}
          </button>
          <button
            type="button"
            data-attr="cookie-notice-accept"
            onClick={handleAccept}
            className={
              "inline-flex min-h-12 items-center justify-center rounded-[var(--radius-md)] " +
              "bg-[var(--color-sage-600)] px-4 text-sm font-semibold text-[var(--color-bone-50)] " +
              "transition-colors duration-150 hover:bg-[var(--color-sage-700)] " +
              PRESS_FEEDBACK + " " +
              FOCUS_ON_NAVY
            }
          >
            {t("cookieNotice.accept", locale)}
          </button>
        </div>
      </div>
    </div>
  );
}
