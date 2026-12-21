"use client";

/**
 * Floating five-item navigation pill (Near me · Saved · Boxes · Help · Menu).
 * Uses one responsive DOM tree (never duplicate landmarks/focus stops) and mounts last in
 * MapWrapper so keyboard users reach search and map first.
 */

import type { RefObject } from "react";
import Link from "next/link";
import { Locate, LocateFixed, Loader2, Star, HandHelping, Menu } from "lucide-react";
import type { GeoState } from "@/lib/useGeolocation";
import { t, type Locale } from "@/lib/i18n";
import { BoxHeartIcon, ICON_CLASS, ITEM_CLASS, NAV_CLASS, colorFor } from "@/components/bottomNavShared";
import { useAnyOverlayOpen } from "@/lib/overlayRegistry";
import { useLocale } from "@/lib/LocaleContext";
import { localizedHref } from "@/lib/localizedHref";
import { track, EVENTS } from "@/lib/analytics";

/** Height + bottom gap below 2xl (64px pill + 12px gap); mirrored by `--bottom-nav-clearance` in `globals.css`. */
export const BOTTOM_NAV_HEIGHT_PX = 76;

export type MenuSection = "top" | "saved";

interface BottomNavProps {
  locale: Locale;
  openSection: MenuSection | null;
  onSectionTap: (section: MenuSection) => void;
  geoState: GeoState;
  isLocating: boolean;
  isDrifted: boolean;
  onNearMe: () => void;
  boxesActive: boolean;
  onBoxesToggle: () => void;
  /** Used by HamburgerMenu's outside-click check so tapping the nav doesn't count as outside. */
  navRef?: RefObject<HTMLElement | null>;
  onResourcesPage?: boolean;
  /** Clearance (px) from the open desktop side panel; passed as `--panel-right-inset`. */
  rightInset?: number;
}


export default function BottomNav({
  locale,
  openSection,
  onSectionTap,
  geoState,
  isLocating,
  isDrifted,
  onNearMe,
  boxesActive,
  onBoxesToggle,
  navRef,
  onResourcesPage = false,
  rightInset = 0,
}: BottomNavProps) {
  const { tree } = useLocale();

  if (useAnyOverlayOpen()) return null;

  const located = geoState.permission === "granted" && geoState.position !== null;
  const nearMeIcon = isLocating ? (
    <Loader2 aria-hidden className={ICON_CLASS + " animate-spin motion-reduce:animate-none"} />
  ) : located && isDrifted ? (
    <LocateFixed aria-hidden className={ICON_CLASS} />
  ) : (
    <Locate aria-hidden className={ICON_CLASS} />
  );

  const sectionItem = (section: MenuSection, label: string, icon: React.ReactNode) => {
    const active = openSection === section;
    return (
      <li className="flex flex-1 2xl:flex-none 2xl:h-11">
        <button
          type="button"
          onClick={() => {
            void track(EVENTS.NAV_TAB, { tab: section === "top" ? "menu" : section });
            onSectionTap(section);
          }}
          aria-current={active ? "true" : undefined}
          data-testid={`nav-${section}`}
          className={ITEM_CLASS + " " + colorFor(active)}
        >
          {icon}
          <span>{label}</span>
        </button>
      </li>
    );
  };

  return (
    <nav
      ref={navRef}
      aria-label={t("nav.aria", locale)}
      // `bottom` position lives in `globals.css` (`[data-bottom-nav]`), never inline style, so breakpoint rules can override it.
      data-bottom-nav=""
      style={{ ["--panel-right-inset" as string]: `${rightInset}px` }}
      className={NAV_CLASS}
    >
      <ul className="flex h-full items-stretch 2xl:items-center 2xl:gap-0.5">
        <li className="flex flex-1 2xl:flex-none 2xl:h-11">
          <button
            type="button"
            onClick={() => {
              void track(EVENTS.NAV_TAB, { tab: "near_me" });
              onNearMe();
            }}
            disabled={isLocating}
            aria-busy={isLocating}
            data-testid="nav-near-me"
            data-attr="nav-near-me"
            className={ITEM_CLASS + " " + colorFor(false)}
          >
            {nearMeIcon}
            <span>{t("nav.nearMe", locale)}</span>
          </button>
          <span className="sr-only" aria-live="polite">
            {isLocating ? t("locate.locating", locale) : ""}
          </span>
        </li>
        {sectionItem("saved", t("nav.saved", locale), <Star aria-hidden className={ICON_CLASS} />)}
        <li className="flex flex-1 2xl:flex-none 2xl:h-11">
          <button
            type="button"
            onClick={() => {
              void track(EVENTS.NAV_TAB, { tab: "boxes" });
              onBoxesToggle();
            }}
            aria-pressed={boxesActive}
            data-testid="nav-boxes"
            data-attr="nav-boxes"
            className={
              ITEM_CLASS + " " + (boxesActive ? "text-[var(--color-cat-blessing)]" : colorFor(false))
            }
          >
            <BoxHeartIcon className={ICON_CLASS} active={boxesActive} />
            <span>{t("nav.boxes", locale)}</span>
          </button>
        </li>
        <li className="flex flex-1 2xl:flex-none 2xl:h-11">
          <Link
            href={localizedHref("/resources", tree)}
            // Avoid background prefetching /resources on every map/content visit.
            prefetch={false}
            onClick={() => void track(EVENTS.NAV_TAB, { tab: "help" })}
            data-testid="nav-resources"
            data-attr="nav-help"
            aria-current={onResourcesPage ? "page" : undefined}
            className={ITEM_CLASS + " " + colorFor(onResourcesPage)}
          >
            <HandHelping aria-hidden className={ICON_CLASS} />
            <span>{t("nav.resources", locale)}</span>
          </Link>
        </li>
        {sectionItem("top", t("nav.menu", locale), <Menu aria-hidden className={ICON_CLASS} />)}
      </ul>
    </nav>
  );
}
