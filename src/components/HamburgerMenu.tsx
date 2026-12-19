"use client";

/**
 * Controlled drawer shell wrapping `HamburgerMenuContent`: slide-in sheet on
 * mobile and top-right dropdown on desktop non-map pages (desktop map renders
 * `HamburgerMenuContent` inside `DesktopSidePanel` instead). Owns backdrop,
 * Escape/outside-click close, focus trap/restore, and scroll lock.
 */

import { useCallback, useEffect, useRef, type RefObject } from "react";
import HamburgerMenuContent from "./HamburgerMenuContent";
import { BOTTOM_NAV_HEIGHT_PX, type MenuSection } from "./BottomNav";
import { useMediaQuery, MOBILE_QUERY, BELOW_2XL_QUERY } from "@/lib/useMediaQuery";
import type { Locale } from "@/lib/i18n";
import { useOverlayEscape, useOverlayRegistration, useScrollLock } from "@/lib/overlayRegistry";
import { useLastOpen, usePresence } from "@/lib/usePresence";
import type { Venue } from "@/types/venue";
import type { ViewMode } from "@/lib/useMapUI";

interface HamburgerMenuProps {
  locale?: Locale;
  onShowWelcome?: () => void;
  savedVenues?: Array<Venue & { distanceMiles?: number }>;
  savedLoading?: boolean;
  onSelectVenue?: (id: string) => void;
  open: boolean;
  onClose: () => void;
  view?: MenuSection;
  /** Nav element excluded from outside-click detection (it toggles the drawer itself). */
  ignoreOutsideRef?: RefObject<HTMLElement | null>;
  viewMode?: ViewMode;
  onToggleView?: () => void;
  mapDisabled?: boolean;
  onStartTour?: () => void;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])';

export default function HamburgerMenu({
  locale,
  onShowWelcome,
  savedVenues = [],
  savedLoading = false,
  onSelectVenue,
  open,
  onClose,
  view = "top",
  ignoreOutsideRef,
  viewMode,
  onToggleView,
  mapDisabled = false,
  onStartTour,
}: HamburgerMenuProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const close = useCallback(() => {
    onClose();
    const capturedEl = returnFocusRef.current;
    const targetView = view;
    // On mobile, BottomNav unmounts while the drawer is open and remounts
    // asynchronously on close, so `capturedEl` may be detached; retry across
    // frames to focus the rebuilt nav item.
    const restoreFocus = (framesLeft: number) => {
      if (capturedEl && capturedEl.isConnected) {
        capturedEl.focus();
        return;
      }
      const rebuilt = document.querySelector<HTMLElement>(`[data-testid="nav-${targetView}"]`);
      if (rebuilt) rebuilt.focus();
      else if (framesLeft > 0) requestAnimationFrame(() => restoreFocus(framesLeft - 1));
    };
    queueMicrotask(() => restoreFocus(10));
  }, [onClose, view]);

  const handleEscape = useCallback(
    (e: KeyboardEvent) => {
      e.preventDefault();
      close();
    },
    [close],
  );
  useOverlayEscape(open, handleEscape);

  useEffect(() => {
    if (!open) return;
    function handlePointerDown(e: PointerEvent) {
      if (
        panelRef.current &&
        !panelRef.current.contains(e.target as Node) &&
        !ignoreOutsideRef?.current?.contains(e.target as Node)
      ) {
        close();
      }
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [open, close, ignoreOutsideRef]);

  useEffect(() => {
    if (!open || !panelRef.current) return;

    // Exclude `document.body`: BottomNav's layout-effect unmount on mobile may
    // have already detached the trigger button before this passive effect runs.
    if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) {
      returnFocusRef.current = document.activeElement;
    } else {
      returnFocusRef.current = null;
    }

    const firstFocusable = panelRef.current.querySelector<HTMLElement>(FOCUSABLE);
    firstFocusable?.focus();

    function handleTab(e: KeyboardEvent) {
      if (e.key !== "Tab" || !panelRef.current) return;
      const focusable = Array.from(
        panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE),
      ).filter((el) => !el.hasAttribute("disabled"));

      if (focusable.length === 0) {
        e.preventDefault();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      // Pull focus back into the trap if re-targeting views via BottomNav left focus outside.
      if (!panelRef.current.contains(document.activeElement)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
        return;
      }

      if (e.shiftKey) {
        if (document.activeElement === first) {
          e.preventDefault();
          last.focus();
        }
      } else {
        if (document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }

    document.addEventListener("keydown", handleTab);
    return () => document.removeEventListener("keydown", handleTab);
  }, [open]);

  useScrollLock(open);

  // Reset HamburgerMenuContent's inner scroll container to top on view switch.
  useEffect(() => {
    const scrollable = panelRef.current?.querySelector<HTMLElement>(".overflow-y-auto");
    if (open && scrollable) scrollable.scrollTop = 0;
  }, [open, view]);

  const isMobile = useMediaQuery(MOBILE_QUERY);
  const isBelow2xl = useMediaQuery(BELOW_2XL_QUERY);

  // Full-height mobile sheet hides BottomNav; desktop dropdown clears it via `maxHeight`.
  useOverlayRegistration(open && isMobile);
  const mounted = usePresence(open, 250, isMobile);
  // Hold the last open view while the mobile slide-out animation plays.
  const shownView = useLastOpen(open, view);

  const barClearance = isBelow2xl
    ? `calc(${BOTTOM_NAV_HEIGHT_PX}px + env(safe-area-inset-bottom))`
    : "0px";

  const panelStyle: React.CSSProperties = isMobile
    ? {
        position: "fixed",
        top: 0,
        right: 0,
        height: "100%",
        width: "80vw",
        maxWidth: "384px",
        zIndex: 1002,
        backgroundColor: "white",
        boxShadow: "0 4px 32px rgba(0,0,0,0.22)",
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        paddingTop: "env(safe-area-inset-top)",
        paddingBottom: "env(safe-area-inset-bottom)",
        paddingRight: "env(safe-area-inset-right)",
      }
    : {
        position: "absolute",
        top: "calc(52px + 8px)",
        right: 0,
        width: "280px",
        maxHeight: `calc(100dvh - 92px - ${barClearance})`,
        zIndex: 1002,
        backgroundColor: "white",
        borderRadius: "8px",
        boxShadow: "0 4px 16px rgba(0,0,0,0.18)",
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
      };

  return (
    <div
      style={{
        // Fixed (not absolute) because PageNav mounts this drawer on scrolling pages.
        position: "fixed",
        top: "max(16px, env(safe-area-inset-top))",
        right: "max(16px, env(safe-area-inset-right))",
        zIndex: 1002,
      }}
    >
      {mounted && isMobile && (
        <div
          aria-hidden="true"
          className={
            "transition-opacity ease-out-circ motion-reduce:transition-none " +
            (open ? "opacity-100 duration-300 starting:opacity-0" : "pointer-events-none opacity-0 duration-250")
          }
          style={{
            position: "fixed",
            inset: 0,
            backgroundColor: "rgba(26,24,23,0.4)",
            zIndex: 1001,
          }}
          onClick={open ? close : undefined}
        />
      )}

      {mounted && (
        <div
          id="hamburger-panel"
          ref={panelRef}
          inert={!open || undefined}
          className={
            isMobile
              ? "transition-transform ease-out-circ motion-reduce:transition-none " +
                (open ? "translate-x-0 duration-300 starting:translate-x-full" : "translate-x-full duration-250")
              : undefined
          }
          style={panelStyle}
        >
          <HamburgerMenuContent
            view={shownView}
            locale={locale}
            savedVenues={savedVenues}
            savedLoading={savedLoading}
            onSelectVenue={(id) => {
              close();
              onSelectVenue?.(id);
            }}
            onShowWelcome={onShowWelcome}
            viewMode={viewMode}
            onToggleView={onToggleView}
            mapDisabled={mapDisabled}
            onClose={close}
            // Call `onClose` (not `close()`) so queued focus restoration doesn't pull focus out of the tour.
            onStartTour={
              onStartTour
                ? () => {
                    onClose();
                    onStartTour();
                  }
                : undefined
            }
          />
        </div>
      )}
    </div>
  );
}
