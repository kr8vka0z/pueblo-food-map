"use client";

/**
 * Interactive map shell composing the map/list canvas, SearchBar + popovers,
 * EventStrip, FilterPanel, BottomSheet (phone), DesktopSidePanel (desktop),
 * BottomNav, and GuidedTour.
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ROUTE_STRIP_HEIGHT_PX } from "@/components/RouteStrip";
import dynamic from "next/dynamic";
import MapLoadingFallback from "./MapLoadingFallback";
import SearchBar from "./SearchBar";
import { readStandInSearch, focusAtEnd } from "./MapScreenStandIn";
import BottomNav, { BOTTOM_NAV_HEIGHT_PX, type MenuSection } from "./BottomNav";
import FilterPanel from "./FilterPanel";
import BottomSheet from "./BottomSheet";
import EmptySearchPopover from "./EmptySearchPopover";
import ViewSuggestion from "./ViewSuggestion";
import SearchResultsPopover, {
  MAX_VISIBLE,
  type VenueWithDistance,
  optionId,
} from "./SearchResultsPopover";
import LocationHelpCard from "./LocationHelpCard";
import MapErrorBoundary from "./MapErrorBoundary";
import { useGeolocation, type LocationFailure } from "@/lib/useGeolocation";
import { useLocale } from "@/lib/LocaleContext";
import { t } from "@/lib/i18n";
import { useDocumentTitle } from "@/lib/useDocumentTitle";
import { venues as allVenues } from "@/data/venues";
import type { Venue, VenueCategory } from "@/types/venue";
import HamburgerMenu from "./HamburgerMenu";
import HamburgerMenuContent from "./HamburgerMenuContent";
import DesktopSidePanel, {
  DESKTOP_PANEL_RIGHT_CLEARANCE_PX,
} from "./DesktopSidePanel";
import ListView from "./ListView";
import { useOverlayRegistration } from "@/lib/overlayRegistry";
import { PUEBLO_CENTER } from "@/data/pueblo-bbox";
import { useMapFilters } from "@/lib/useMapFilters";
import {
  isPointInBounds,
  isOutsideCounty,
  CATEGORY_FIT_PADDING_MOBILE,
  CATEGORY_FIT_PADDING_DESKTOP,
  CATEGORY_FIT_MAX_ZOOM,
  computeCategoryBounds,
  nearestBoundsAround,
} from "@/lib/mapBounds";
import { useWalkingRoute } from "@/lib/useWalkingRoute";
import { useBoxesList, toVenue } from "@/lib/useBoxesList";
import { useEventsFeed } from "@/lib/useEvents";
import { useEventDetail } from "@/lib/useEventDetail";
import { pinsAt, listOrder, syncEventParam, eventHereLabel } from "@/lib/eventPins";
import EventStrip from "@/components/EventStrip";
import EventsEmptyNotice from "@/components/EventsEmptyNotice";
import type { BoxStatus, CheckinKind, PublicBlessingBox } from "@/lib/blessingBoxes";
import { useMapUI, type ViewMode } from "@/lib/useMapUI";
import { useDeferredMapLoad } from "@/lib/useDeferredMapLoad";
import { track, EVENTS } from "@/lib/analytics";
import { nearestFoodProps } from "@/lib/nearestFood";
import { computeVenueOpenStatus } from "@/lib/hours";
import { useMediaQuery, MOBILE_QUERY, BELOW_2XL_QUERY, prefersReducedMotion } from "@/lib/useMediaQuery";
import type { SplashViewport } from "@/lib/splashGate";

// mapbox-gl requires browser globals/WebGL; arrow wrapper lets MapLoadingFallback read LocaleContext.
const MapCanvas = dynamic(() => import("./Map"), {
  ssr: false,
  loading: () => <MapLoadingFallback />,
});

// Lazy-loaded so mobile visitors never download desktop-only panel markup; prefetched on desktop below.
const DesktopVenueWindow = dynamic(() => import("./DesktopVenueWindow"), {
  ssr: false,
});

const EventPanel = dynamic(() => import("./EventPanel"), { ssr: false });

/**
 * Desktop side panel render state (`selectedVenueId` remains map ground truth
 * on both platforms). `from: "saved"` enables the "← Saved" back link.
 */
export type DesktopSidePanelView =
  | { kind: "venue"; id: string; from?: "saved" }
  | { kind: "saved" }
  | { kind: "menu" }
  | null;

const GuidedTour = dynamic(() => import("./GuidedTour"), { ssr: false });

/** State snapshot restored when the guided tour ends. */
interface TourSession {
  returnFocusSelector: string;
  prevSelectedId: string | null;
  prevViewMode: ViewMode;
  sampleVenue: Venue | null;
  /** Nearest live Blessing Box; null omits the box tour steps. */
  sampleBox: Venue | null;
  /** Visitor filters cleared for the tour demos and restored in `endTour`. */
  prevFilters: {
    categories: Set<VenueCategory> | null;
    openNow: boolean;
    snap: boolean;
    wic: boolean;
    events: boolean;
  };
}

// Mobile walking-route `fitBounds` padding; intentionally allows tighter zoom than CATEGORY_FIT_MAX_ZOOM.
export const ROUTE_FIT_PADDING_MOBILE = {
  top: 80,
  bottom: ROUTE_STRIP_HEIGHT_PX + BOTTOM_NAV_HEIGHT_PX + 24,
  left: 40,
  right: 40,
};
export const ROUTE_FIT_MAX_ZOOM = 17;

const LISTBOX_ID = "search-results-listbox";

interface MapWrapperProps {
  viewport?: SplashViewport;
  /** Failure from the splash's own geolocation hook (invisible to this component's `geo.state`). */
  splashLocationFailure?: LocationFailure | null;
  /** Re-shows SplashScreen without clearing localStorage. */
  onShowWelcome?: () => void;
  initialVenueId?: string | null;
  initialEventId?: string | null;
  /** One-shot blessing_box filter applied from a PageNav `/?boxes=1` handoff. */
  initialBoxesFilter?: boolean;
  /** Suppresses idle/timeout mapbox-gl preloading while the first-visit splash is up. */
  holdMapLoad?: boolean;
  /** Incrementing counter triggering the guided tour from splash or `/?tour=1`. */
  tourRequestId?: number;
}

export default function MapWrapper({
  viewport = 'pueblo-center',
  splashLocationFailure = null,
  onShowWelcome,
  initialVenueId,
  initialEventId = null,
  initialBoxesFilter = false,
  holdMapLoad = false,
  tourRequestId = 0,
}: MapWrapperProps) {
  const { locale } = useLocale();
  // Kept here (not HomePageClient) so i18n stays out of the blocking entry chunk.
  useDocumentTitle(t("app.documentTitle", locale));

  const geo = useGeolocation();
  const userLocation = geo.state.position;

  const {
    selectedVenueId,
    setSelectedVenueId,
    selectedEventId,
    setSelectedEventId,
    viewMode,
    setViewMode,
    mapUnavailable,
    mapUnavailableReason,
    handleMapError,
    showVenueOnMap,
    mapboxMap,
    setMapboxMap,
  } = useMapUI(initialEventId);

  // Deep links load the map eagerly; otherwise defer mapbox-gl until idle/interaction (held while splash is up).
  const mapLoadTriggered = useDeferredMapLoad(Boolean(initialVenueId) || Boolean(initialEventId), holdMapLoad);

  // Location help card: shown only after a user-initiated locate fails (never on passive page load).
  const [locationFailure, setLocationFailure] = useState<LocationFailure | null>(null);
  const userRequestedAtRef = useRef<number>(0);
  const failureShownAtRef  = useRef<number>(0);

  useEffect(() => {
    const p = geo.state.permission;
    if (
      (p === "denied" || p === "failed") &&
      userRequestedAtRef.current > failureShownAtRef.current
    ) {
      setLocationFailure(geo.state);
      failureShownAtRef.current = Date.now();
    } else if (p === "granted" && geo.state.position !== null) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLocationFailure(null);
    }
    // Depend on geo.state reference (new object per setState) so repeated failures re-trigger.
  }, [geo.state]);

  // Mirror splash outcome (including clearing on a reopened splash that succeeds);
  // microtask avoids synchronous setState inside an effect.
  useEffect(() => {
    queueMicrotask(() => setLocationFailure(splashLocationFailure));
  }, [splashLocationFailure]);

  // Incremented on each explicit locate tap so Map.tsx re-centers even when coordinates didn't change.
  const [recenterRequestId, setRecenterRequestId] = useState(0);

  const [isLocating, setIsLocating] = useState(false);
  // Refs gate spinner clearing without adding `isLocating` to effect deps.
  const geoRequestedAtRef = useRef<number>(0);
  const loadingClearedAtRef = useRef<number>(0);

  const [isDrifted, setIsDrifted] = useState(false);
  const [outsideCountyVisible, setOutsideCountyVisible] = useState(false);

  // Declared before `useWalkingRoute`, which calls this when Walk is tapped without location.
  const handleLocateRequest = useCallback(() => {
    userRequestedAtRef.current = Date.now();
    setRecenterRequestId((n) => n + 1);
    setOutsideCountyVisible(false);

    const alreadyLocated =
      geo.state.permission === "granted" && geo.state.position !== null;
    if (!alreadyLocated) {
      geoRequestedAtRef.current = Date.now();
      setIsLocating(true);
    } else {
      setIsDrifted(false);
    }
    geo.request();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geo.request, geo.state]);

  // Dismiss (don't merely hide) the location help card once a venue opens so it doesn't return on close.
  useEffect(() => {
    if (selectedVenueId !== null) queueMicrotask(() => setLocationFailure(null));
  }, [selectedVenueId]);

  // Refreshes position on walk-step navigation without bumping `recenterRequestId`
  // (so the camera stays focused on the active turn instead of flying back to the user).
  const requestStepLocationRefresh = useCallback(() => {
    const alreadyLocated =
      geo.state.permission === "granted" && geo.state.position !== null;
    if (!alreadyLocated) {
      geoRequestedAtRef.current = Date.now();
      setIsLocating(true);
    }
    geo.request();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geo.request, geo.state]);

  // Live blessing boxes: declared before `findWalkVenue` so its deps array doesn't hit TDZ.
  const { boxes: liveBoxes, loading: liveBoxesLoading } = useBoxesList();
  const boxVenues = useMemo(() => liveBoxes.map(toVenue), [liveBoxes]);
  const boxIdSet = useMemo(() => new Set(liveBoxes.map((b) => b.id)), [liveBoxes]);
  const boxesById = useMemo(() => new Map(liveBoxes.map((b) => [b.id, b])), [liveBoxes]);
  // Optimistic post-check-in patches (`useBoxesList` fetches once per session).
  // ponytail: overrides can drift from another tab's check-in or an admin edit; clear on refetch if polling/refetch is added.
  const [boxOverrides, setBoxOverrides] = useState<Map<string, PublicBlessingBox>>(new Map());
  const getBoxById = useCallback(
    (id: string | null): PublicBlessingBox | null => {
      if (!id) return null;
      return boxOverrides.get(id) ?? boxesById.get(id) ?? null;
    },
    [boxOverrides, boxesById],
  );
  const handleBoxCheckinSuccess = useCallback(
    (boxId: string | null, result: { status: BoxStatus; lastFilledAt: string | null; kind: CheckinKind }) => {
      if (!boxId) return;
      setBoxOverrides((prev) => {
        const current = prev.get(boxId) ?? boxesById.get(boxId);
        if (!current) return prev;
        const next = new Map(prev);
        next.set(boxId, {
          ...current,
          box: {
            ...current.box,
            status: result.status,
            lastFilledAt: result.lastFilledAt,
            // Skip "problem" (admin-only, excluded from public check-in events) and cap at 5.
            recentCheckins:
              result.kind === "problem"
                ? current.box.recentCheckins
                : [
                    { kind: result.kind, createdAt: new Date().toISOString() },
                    ...current.box.recentCheckins,
                  ].slice(0, 5),
          },
        });
        return next;
      });
    },
    [boxesById],
  );

  useEffect(() => {
    if (geo.state.permission === "prompt") return;
    if (geoRequestedAtRef.current <= loadingClearedAtRef.current) return;
    loadingClearedAtRef.current = Date.now();
    setIsLocating(false);
    if (geo.state.permission === "granted" && geo.state.position !== null) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setOutsideCountyVisible(isOutsideCounty(geo.state.position));
    }
  }, [geo.state]);

  const findWalkVenue = useCallback(
    (id: string) => allVenues.find((v) => v.id === id) ?? boxVenues.find((v) => v.id === id),
    [boxVenues],
  );
  const {
    route: walkingRoute,
    routeVenueId: walkingRouteVenueId,
    focusPoint,
    focusRequestId,
    walkFor,
  } = useWalkingRoute({
    locale,
    userLocation,
    geoState: geo.state,
    selectedVenueId,
    requestLocation: handleLocateRequest,
    refreshLocation: requestStepLocationRefresh,
    findVenue: findWalkVenue,
  });

  const handleMoveEnd = useCallback(
    (bounds: mapboxgl.LngLatBounds) => {
      const pos = geo.state.permission === "granted" ? geo.state.position : null;
      if (!pos) {
        setIsDrifted(false);
        return;
      }
      setIsDrifted(!isPointInBounds(pos, bounds));
    },
    [geo.state],
  );

  // Splash and MapWrapper use separate useGeolocation instances; auto-locate once
  // when entering with viewport='located' (permission is already granted).
  const autoLocateDoneRef = useRef(false);
  useEffect(() => {
    if (viewport !== 'located') return;
    if (autoLocateDoneRef.current) return;
    autoLocateDoneRef.current = true;
    queueMicrotask(() => handleLocateRequest());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewport]);

  const isMobile = useMediaQuery(MOBILE_QUERY);
  const isBelow2xl = useMediaQuery(BELOW_2XL_QUERY);

  // Ref read at category-fit time so opening/closing the desktop panel doesn't re-trigger fitBounds.
  const desktopPanelOpenRef = useRef(false);

  // Warm DesktopVenueWindow's lazy chunk once desktop layout is detected (avoids click-to-open delay).
  const desktopWindowPrefetched = useRef(false);
  useEffect(() => {
    if (isMobile || desktopWindowPrefetched.current) return;
    desktopWindowPrefetched.current = true;
    void import("./DesktopVenueWindow");
  }, [isMobile]);

  const [menuSection, setMenuSection] = useState<MenuSection | null>(null);
  const [sidePanelView, setSidePanelView] = useState<DesktopSidePanelView>(null);
  const navRef = useRef<HTMLElement | null>(null);
  const handleNavSectionTap = useCallback(
    (section: MenuSection) => {
      if (isMobile) {
        setMenuSection((current) => (current === section ? null : section));
        return;
      }
      const kind: "saved" | "menu" = section === "saved" ? "saved" : "menu";
      setSidePanelView((current) => (current?.kind === kind ? null : { kind }));
      setSelectedVenueId(null);
      setSelectedEventId(null);
    },
    [isMobile, setSelectedVenueId, setSelectedEventId],
  );
  const handleMenuClose = useCallback(() => setMenuSection(null), []);
  // Full close for Escape / × (never branches back to Saved; `backToSaved` handles that separately).
  const closeDesktopPanel = useCallback(() => {
    setSidePanelView(null);
    setSelectedVenueId(null);
    setSelectedEventId(null);
  }, [setSelectedVenueId, setSelectedEventId]);

  // Navigates back to the Saved list inside the panel without deselecting the venue or clearing its route.
  const backToSaved = useCallback(() => {
    setSidePanelView({ kind: "saved" });
  }, []);

  // Single venue-selection setter so desktop `sidePanelView` never drifts from `selectedVenueId`.
  const selectVenue = useCallback(
    (id: string, from?: "saved") => {
      setSelectedVenueId(id);
      setSelectedEventId(null);
      if (!isMobile) {
        setSidePanelView({ kind: "venue", id, from });
      }
    },
    [isMobile, setSelectedVenueId, setSelectedEventId],
  );

  const { events, loaded: eventsLoaded } = useEventsFeed();
  const selectEvent = useCallback(
    (id: string | null) => {
      setSelectedEventId(id);
      if (id !== null) {
        setSelectedVenueId(null);
        if (!isMobile) setSidePanelView(null);
      }
    },
    [isMobile, setSelectedEventId, setSelectedVenueId],
  );
  useEffect(() => {
    syncEventParam(selectedEventId);
  }, [selectedEventId]);

  const origin = userLocation ?? PUEBLO_CENTER;

  // Read during initial render while the stand-in input is still in the DOM so text and focus transfer seamlessly.
  const [standInSearch] = useState(readStandInSearch);

  const {
    query,
    setQuery,
    commitSearch,
    setSearchTrackingPaused,
    selectedCategories,
    setSelectedCategories,
    filterOpenNow,
    setFilterOpenNow,
    filterSnap,
    setFilterSnap,
    filterWic,
    setFilterWic,
    filterEvents,
    setFilterEvents,
    venuesWithDistance,
    filteredVenues,
    savedVenues,
    anyFilterActive,
    openNowCount,
    snapCount,
    wicCount,
    categoryCounts,
    toggleCategory,
    clearFilters,
    handleClearAllFilters,
  } = useMapFilters(origin, boxVenues, standInSearch.value);

  // One-shot nearest-5 bounds override handed from Boxes toggle / `/?boxes=1` to the category-fit effect.
  const pendingBoxesFitBoundsRef = useRef<
    [[number, number], [number, number]] | null
  >(null);
  const handleBoxesToggle = useCallback(() => {
    const turningOn = !selectedCategories?.has("blessing_box");
    if (turningOn && userLocation) {
      pendingBoxesFitBoundsRef.current = nearestBoundsAround(userLocation, boxVenues, 5);
    }
    toggleCategory("blessing_box");
  }, [toggleCategory, selectedCategories, userLocation, boxVenues]);

  const initialBoxesFilterDoneRef = useRef(false);
  useEffect(() => {
    if (!initialBoxesFilter) return;
    if (initialBoxesFilterDoneRef.current) return;
    initialBoxesFilterDoneRef.current = true;
    if (userLocation) {
      pendingBoxesFitBoundsRef.current = nearestBoundsAround(userLocation, boxVenues, 5);
    }
    toggleCategory("blessing_box");
  }, [initialBoxesFilter, toggleCategory, userLocation, boxVenues]);

  const [filterPanelOpen, setFilterPanelOpen] = useState(false);
  const activeFilterCount =
    (selectedCategories?.size ?? 0) +
    (filterOpenNow ? 1 : 0) +
    (filterSnap ? 1 : 0) +
    (filterWic ? 1 : 0) +
    (filterEvents ? 1 : 0);

  // Computed only while FilterPanel is open so MapWrapper avoids subscribing to the minute clock.
  // eslint-disable-next-line react-hooks/purity -- wall clock read at render time when panel opens; no live minute timer
  const filterEventsCount = filterPanelOpen ? listOrder(events, Date.now()).length : 0;

  // Below 2xl: clears nav bar (76) + gap (8) + Mapbox credits row (20+6) + 12px.
  // 2xl+: clears floating nav pill (24 bottom + 52 height + 12 gap); credits sit off to the corner.
  const aboveCreditsBottom = isBelow2xl ? `calc(${BOTTOM_NAV_HEIGHT_PX}px + 8px + 26px + 12px + env(safe-area-inset-bottom))` : 24 + 52 + 12;

  const [isPopoverOpen, setIsPopoverOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [tour, setTour] = useState<TourSession | null>(null);
  const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Containment target so blur distinguishes Tab-into-popover from focus leaving the search group.
  const searchAreaRef = useRef<HTMLDivElement>(null);
  // Restore stand-in focus before paint so the mobile keyboard stays open.
  useLayoutEffect(() => {
    if (standInSearch.focused) focusAtEnd(searchAreaRef.current?.querySelector("input"));
  }, [standInSearch]);

  // Deep link (`?venue=<id>`): wait for `mapboxMap` so Map.tsx's flyTo actually centers.
  // No existence check here because blessing boxes load asynchronously.
  const deepLinkDoneRef = useRef(false);
  useEffect(() => {
    if (deepLinkDoneRef.current) return;
    if (!mapboxMap) return;
    deepLinkDoneRef.current = true;
    if (initialVenueId) {
      queueMicrotask(() => selectVenue(initialVenueId));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapboxMap]);

  // Fallback deep link when WebGL/map is unavailable (`mapboxMap` stays null forever).
  // Waits for `liveBoxesLoading` before giving up on ids not in static `allVenues`.
  useEffect(() => {
    if (deepLinkDoneRef.current) return;
    if (!mapUnavailable) return;
    if (!initialVenueId) {
      deepLinkDoneRef.current = true;
      return;
    }
    if (allVenues.some((v) => v.id === initialVenueId) || boxIdSet.has(initialVenueId)) {
      deepLinkDoneRef.current = true;
      queueMicrotask(() => selectVenue(initialVenueId));
      return;
    }
    if (liveBoxesLoading) return;
    deepLinkDoneRef.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapUnavailable, boxIdSet, liveBoxesLoading]);

  // `undefined` = map hasn't been ready yet (prevents initial load from overriding the home view).
  const prevCategoriesKeyRef = useRef<string | null | undefined>(undefined);
  const skipCategoryFitRef = useRef(false);

  useEffect(() => {
    if (!mapboxMap) return;

    const categoriesKey =
      selectedCategories && selectedCategories.size > 0
        ? Array.from(selectedCategories).sort().join(",")
        : null;

    const prevCategoriesKey = prevCategoriesKeyRef.current;
    prevCategoriesKeyRef.current = categoriesKey;
    if (skipCategoryFitRef.current) {
      skipCategoryFitRef.current = false;
      return;
    }

    const reducedMotion = prefersReducedMotion();

    // Explicit panel clearance here (not mapboxMap.setPadding) because fitBounds
    // replaces rather than merges persistent padding.
    const basePadding = isMobile ? CATEGORY_FIT_PADDING_MOBILE : CATEGORY_FIT_PADDING_DESKTOP;
    const fitPadding = {
      ...basePadding,
      bottom: basePadding.bottom + (isBelow2xl ? BOTTOM_NAV_HEIGHT_PX : 24 + 52),
      right: basePadding.right + (desktopPanelOpenRef.current ? DESKTOP_PANEL_RIGHT_CLEARANCE_PX : 0),
    };

    if (categoriesKey === null) {
      if (prevCategoriesKey == null) return;
      pendingBoxesFitBoundsRef.current = null;

      const allBounds = computeCategoryBounds([...allVenues, ...boxVenues]);
      if (!allBounds) return;
      mapboxMap.fitBounds(allBounds, {
        padding: fitPadding,
        maxZoom: CATEGORY_FIT_MAX_ZOOM,
        duration: reducedMotion ? 0 : 600,
      });
      return;
    }

    const categoryVenues = [...allVenues, ...boxVenues].filter((v) =>
      selectedCategories!.has(v.category),
    );

    const boxesOverride = pendingBoxesFitBoundsRef.current;
    pendingBoxesFitBoundsRef.current = null;
    const bounds = boxesOverride ?? computeCategoryBounds(categoryVenues);
    if (!bounds) return;

    mapboxMap.fitBounds(bounds, {
      padding: fitPadding,
      maxZoom: CATEGORY_FIT_MAX_ZOOM,
      duration: reducedMotion ? 0 : 600,
    });
  // `isMobile`/`isBelow2xl` excluded intentionally: fit on selection, not on resize.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCategories, mapboxMap, boxVenues]);

  // Mobile-only: fit the map above RouteStrip once when a walking route loads.
  useEffect(() => {
    if (!mapboxMap || !isMobile || !walkingRoute) return;

    const reducedMotion = prefersReducedMotion();

    const routeBounds = computeCategoryBounds(
      walkingRoute.geometry.coordinates.map(([lng, lat]) => ({ lat, lng })),
    );
    if (!routeBounds) return;

    mapboxMap.fitBounds(routeBounds, {
      padding: ROUTE_FIT_PADDING_MOBILE,
      maxZoom: ROUTE_FIT_MAX_ZOOM,
      duration: reducedMotion ? 0 : 600,
    });
  }, [walkingRoute, mapboxMap, isMobile]);

  // Lookup against `venuesWithDistance` (not `filteredVenues`) so a selected venue stays open even if filters hide it.
  const selectedVenue = useMemo(
    () => venuesWithDistance.find((v) => v.id === selectedVenueId) ?? null,
    [venuesWithDistance, selectedVenueId],
  );

  const { event: selectedEvent } = useEventDetail(selectedEventId, events, eventsLoaded);

  // Keyed off resolved event (covers `/?event=` deep links) with a ref guard against re-render duplicates.
  const lastTrackedEventIdRef = useRef<string | null>(null);
  const selectedEventIdResolved = selectedEvent?.id ?? null;
  useEffect(() => {
    if (selectedEventIdResolved === lastTrackedEventIdRef.current) return;
    lastTrackedEventIdRef.current = selectedEventIdResolved;
    if (selectedEventIdResolved !== null) void track(EVENTS.EVENT_OPENED, { eventId: selectedEventIdResolved });
  }, [selectedEventIdResolved]);

  // Phone sheet React key: bumps only when opening/switching a card (never on
  // close to null) so BottomSheet stays mounted during ScrollSheet's close slide.
  const sheetItemId = selectedVenueId ?? selectedEvent?.id ?? null;
  const [sheetSlot, setSheetSlot] = useState({ item: sheetItemId, n: 0 });
  if (sheetItemId !== sheetSlot.item) {
    setSheetSlot({ item: sheetItemId, n: sheetItemId !== null ? sheetSlot.n + 1 : sheetSlot.n });
  }

  const handleSeeOpenNow = useCallback(() => {
    setFilterOpenNow(true);
    selectEvent(null);
  }, [setFilterOpenNow, selectEvent]);

  const closeEventCard = useCallback(() => selectEvent(null), [selectEvent]);

  const eventHereFor = (venueId: string | null) => {
    if (venueId === null || events.length === 0) return null;
    // eslint-disable-next-line react-hooks/purity -- wall clock read at render time from the feed; no live minute timer
    const pin = pinsAt(events, Date.now()).find((p) => p.event.venue_id === venueId);
    return pin ? { label: eventHereLabel(pin, locale), onOpen: () => selectEvent(pin.event.id) } : null;
  };

  // Single analytics choke point for every venue-selection path; ref guard prevents
  // duplicate fires when geolocation updates regenerate `venuesWithDistance`.
  const lastTrackedVenueIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (selectedVenue === null) {
      lastTrackedVenueIdRef.current = null;
      return;
    }
    if (lastTrackedVenueIdRef.current === selectedVenue.id) return;
    lastTrackedVenueIdRef.current = selectedVenue.id;
    const openState = computeVenueOpenStatus(selectedVenue).state;
    void track(EVENTS.VENUE_OPENED, {
      category: selectedVenue.category,
      venueId: selectedVenue.id,
      open_now: openState === "open",
      has_hours: openState !== "no_hours",
    });
  }, [selectedVenue]);

  // Fires once per page load on the first real user location once boxes finish loading.
  const nearestFoodSentRef = useRef(false);
  useEffect(() => {
    if (nearestFoodSentRef.current || userLocation === null || liveBoxesLoading) return;
    nearestFoodSentRef.current = true;
    void track(EVENTS.NEAREST_FOOD, nearestFoodProps(venuesWithDistance));
  }, [userLocation, liveBoxesLoading, venuesWithDistance]);

  const handleSearchFocus = useCallback(() => {
    if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
    setIsPopoverOpen(true);
  }, []);

  // Shared by SearchBar and popover rows so Tab-ing inside `searchAreaRef` keeps the popover open.
  const handleSuggestionRowBlur = useCallback((e: React.FocusEvent) => {
    const next = e.relatedTarget;
    if (next instanceof Node && searchAreaRef.current?.contains(next)) return;
    blurTimerRef.current = setTimeout(() => {
      setIsPopoverOpen(false);
      setActiveIndex(-1);
    }, 150);
  }, []);

  const handleSearchBlur = useCallback((e: React.FocusEvent<HTMLInputElement>) => {
    // Commit before containment check so tabbing into the popover still records the search.
    commitSearch();
    handleSuggestionRowBlur(e);
  }, [commitSearch, handleSuggestionRowBlur]);

  // Blur the input too so tapping it again fires `focus` and reopens the popover.
  const closeSearchPopover = useCallback(() => {
    if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
    setIsPopoverOpen(false);
    setActiveIndex(-1);
    const active = document.activeElement;
    if (active instanceof HTMLElement && searchAreaRef.current?.contains(active)) {
      active.blur();
    }
  }, []);

  // Capture-phase outside pointerdown closes the popover when interacting with
  // the Mapbox canvas/pins (which don't move focus and therefore don't blur the input).
  useEffect(() => {
    if (!isPopoverOpen || tour) return;
    const onPress = (e: PointerEvent) => {
      const target = e.target;
      if (target instanceof Node && searchAreaRef.current?.contains(target)) return;
      closeSearchPopover();
    };
    document.addEventListener("pointerdown", onPress, true);
    return () => document.removeEventListener("pointerdown", onPress, true);
  }, [isPopoverOpen, tour, closeSearchPopover]);

  const anythingSelected = selectedVenueId !== null || selectedEventId !== null;
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reacting to selection from many call sites; one place beats patching each
    if (anythingSelected) closeSearchPopover();
  }, [anythingSelected, selectedVenueId, selectedEventId, closeSearchPopover]);

  // Tab intentionally unhandled here so focus moves into popover rows before blur checks containment.
  const handleSearchKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      const popoverVisible = isPopoverOpen && filteredVenues.length > 0;

      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (!popoverVisible) {
          setIsPopoverOpen(true);
          setActiveIndex(0);
          return;
        }
        setActiveIndex((prev) => {
          const lastRendered = Math.min(filteredVenues.length - 1, MAX_VISIBLE - 1);
          return prev < lastRendered ? prev + 1 : prev;
        });
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (!popoverVisible) return;
        setActiveIndex((prev) => (prev > 0 ? prev - 1 : -1));
      } else if (e.key === "Escape") {
        e.preventDefault();
        setIsPopoverOpen(false);
        setActiveIndex(-1);
      } else if (e.key === "Enter") {
        commitSearch();
        if (popoverVisible && activeIndex >= 0 && activeIndex < filteredVenues.length) {
          e.preventDefault();
          const venue = filteredVenues[activeIndex];
          selectVenue(venue.id);
          showVenueOnMap();
          setIsPopoverOpen(false);
          setActiveIndex(-1);
        }
      }
    },
    [isPopoverOpen, filteredVenues, activeIndex, selectVenue, showVenueOnMap, commitSearch],
  );

  // Clears filters so the saved venue is in the filtered set and Map.tsx can fly to its pin.
  const handleSelectSavedVenue = useCallback(
    (venueId: string) => {
      handleClearAllFilters();
      selectVenue(venueId, "saved");
      showVenueOnMap();
    },
    [handleClearAllFilters, selectVenue, showVenueOnMap],
  );

  const handleSelectVenueFromPopover = useCallback(
    (venueId: string) => {
      selectVenue(venueId);
      showVenueOnMap();
      setIsPopoverOpen(false);
      setActiveIndex(-1);
    },
    [selectVenue, showVenueOnMap],
  );

  const handleSelectEventFromList = useCallback(
    (id: string) => {
      selectEvent(id);
      showVenueOnMap();
    },
    [selectEvent, showVenueOnMap],
  );

  const handleSelectFromList = useCallback(
    (venueId: string) => {
      selectVenue(venueId);
      showVenueOnMap();
    },
    [selectVenue, showVenueOnMap],
  );

  const activeDescendantId =
    isPopoverOpen && activeIndex >= 0
      ? optionId(LISTBOX_ID, activeIndex)
      : undefined;

  const showResultsPopover =
    isPopoverOpen && query.trim() !== "" && filteredVenues.length > 0;

  const showViewSuggestion = isPopoverOpen && query.trim() === "";

  // Shared view switcher enforcing the `mapUnavailable` guard; omits `source` for programmatic switches.
  const handleViewModeChange = useCallback(
    (mode: ViewMode, source?: string) => {
      if (mapUnavailable && mode === "map") return;
      if (source) void track(EVENTS.VIEW_SWITCHED, { to: mode, source });
      setViewMode(mode);
    },
    [mapUnavailable, setViewMode],
  );

  // Explicit blur needed because suggestion rows preventDefault on mousedown (keeping focus on the input).
  const handleViewSuggestionSelect = useCallback(
    (mode: ViewMode) => {
      handleViewModeChange(mode, "search_suggestion");
      setIsPopoverOpen(false);
      setActiveIndex(-1);
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
    },
    [handleViewModeChange],
  );

  // Tracked here (not in handleLocateRequest, which Walk-without-location also calls).
  const handleNearMe = useCallback(() => {
    void track(EVENTS.NEAR_ME_CLICKED, { source: "map" });
    handleViewModeChange("map");
    handleLocateRequest();
  }, [handleViewModeChange, handleLocateRequest]);

  // Refs survive `endTour` clearing `tour` so step unmount cleanups don't overwrite restored state.
  // ponytail: the tour does not snapshot/restore an active walking route or selected event; extend TourSession if needed.
  const tourPrevQueryRef = useRef("");
  const tourActiveRef = useRef(false);
  const [tourCardExpanded, setTourCardExpanded] = useState(false);
  const startTour = useCallback(
    (returnFocusSelector: string) => {
      setMenuSection(null);
      setSidePanelView(null);
      setSelectedEventId(null);
      setFilterPanelOpen(false);
      setIsPopoverOpen(false);
      const sampleVenue =
        filteredVenues.find((v) => v.category === "pantry") ??
        filteredVenues.find((v) => v.category !== "blessing_box") ??
        allVenues.find((v) => v.category === "pantry") ??
        null;
      let sampleBox: Venue | null = null;
      for (const v of venuesWithDistance) {
        if (v.category !== "blessing_box" || !getBoxById(v.id)) continue;
        if (!sampleBox || (v.distanceMiles ?? Infinity) < ((sampleBox as typeof v).distanceMiles ?? Infinity)) {
          sampleBox = v;
        }
      }
      tourActiveRef.current = true;
      setTour({
        returnFocusSelector,
        prevSelectedId: selectedVenueId,
        prevViewMode: viewMode,
        sampleVenue,
        sampleBox,
        prevFilters: {
          categories: selectedCategories,
          openNow: filterOpenNow,
          snap: filterSnap,
          wic: filterWic,
          events: filterEvents,
        },
      });
      if (selectedCategories && selectedCategories.size > 0) skipCategoryFitRef.current = true;
      clearFilters();
      tourPrevQueryRef.current = query;
      setSearchTrackingPaused(true);
      handleViewModeChange("map");
    },
    [
      filteredVenues, selectedVenueId, viewMode, query, handleViewModeChange, setSelectedEventId, setSearchTrackingPaused,
      selectedCategories, filterOpenNow, filterSnap, filterWic, filterEvents, clearFilters, venuesWithDistance, getBoxById,
    ],
  );
  const handleTourDemoBoxes = useCallback(
    (on: boolean) => {
      if (!tourActiveRef.current) return;
      setSelectedCategories(on ? new Set<VenueCategory>(["blessing_box"]) : null);
    },
    [setSelectedCategories],
  );
  // Shows search results without focusing the input (avoids opening the mobile keyboard).
  const handleTourDemoSearch = useCallback(
    (text: string | null) => {
      if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
      setActiveIndex(-1);
      if (text === null) {
        setQuery(tourPrevQueryRef.current);
        setIsPopoverOpen(false);
        return;
      }
      setQuery(text);
      setIsPopoverOpen(text !== "");
    },
    [setQuery],
  );
  const handleTourShowVenue = useCallback(
    (id: string | null, expanded = false) => {
      setTourCardExpanded(expanded);
      if (id) {
        selectVenue(id);
        return;
      }
      setSelectedVenueId(null);
      if (!isMobile) setSidePanelView(null);
    },
    [isMobile, selectVenue, setSelectedVenueId],
  );
  const endTour = useCallback(() => {
    if (!tour) return;
    tourActiveRef.current = false;
    handleTourShowVenue(tour.prevSelectedId);
    setViewMode(tour.prevViewMode);
    handleTourDemoSearch(null);
    setFilterPanelOpen(false);
    const f = tour.prevFilters;
    const key = (c: Set<VenueCategory> | null) => (c && c.size > 0 ? [...c].sort().join(",") : "");
    if (key(f.categories) !== key(selectedCategories)) skipCategoryFitRef.current = true;
    setSelectedCategories(f.categories);
    setFilterOpenNow(f.openNow);
    setFilterSnap(f.snap);
    setFilterWic(f.wic);
    setFilterEvents(f.events);
    setSearchTrackingPaused(false);
    setTour(null);
  }, [
    tour, handleTourShowVenue, handleTourDemoSearch, setViewMode, setSearchTrackingPaused,
    selectedCategories, setSelectedCategories, setFilterOpenNow, setFilterSnap, setFilterWic, setFilterEvents,
  ]);
  const handleMenuStartTour = useCallback(
    () => startTour('[data-testid="nav-top"]'),
    [startTour],
  );
  const handledTourRequestRef = useRef(0);
  useEffect(() => {
    if (!tourRequestId || tourRequestId === handledTourRequestRef.current) return;
    handledTourRequestRef.current = tourRequestId;
    queueMicrotask(() => startTour("main"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tourRequestId]);

  // Hides BottomNav whenever a phone venue/event sheet or route strip is open (including over list when mapUnavailable).
  const venueSheetOpen =
    isMobile && (viewMode === "map" || mapUnavailable) && (selectedVenue !== null || selectedEvent !== null);
  useOverlayRegistration(venueSheetOpen);

  // Derived from `selectedEvent` rather than a `sidePanelView` kind so `?event=`
  // deep links open on desktop even before `isMobile` settles.
  const eventPanelOpen =
    !isMobile && selectedEvent !== null && sidePanelView === null && (viewMode === "map" || mapUnavailable);
  const desktopPanelOpen =
    eventPanelOpen ||
    (!isMobile &&
      sidePanelView !== null &&
      (sidePanelView.kind !== "venue" || viewMode === "map" || mapUnavailable));

  const panelHeadingId =
    eventPanelOpen && selectedEvent
      ? `event-card-title-${selectedEvent.id}`
      : sidePanelView?.kind === "venue"
      ? `venue-window-title-${sidePanelView.id}`
      : sidePanelView?.kind === "saved"
      ? "desktop-panel-saved-heading"
      : sidePanelView?.kind === "menu"
      ? "desktop-panel-menu-heading"
      : "";

  useEffect(() => {
    desktopPanelOpenRef.current = desktopPanelOpen;
  }, [desktopPanelOpen]);

  // Pan a selected pin out from under the right-hand desktop panel when hidden.
  useEffect(() => {
    if (isMobile || !mapboxMap || !selectedVenue || !desktopPanelOpen) return;
    // Guard for minimal test map mocks that omit project/getContainer/panBy.
    if (
      typeof mapboxMap.project !== "function" ||
      typeof mapboxMap.getContainer !== "function" ||
      typeof mapboxMap.panBy !== "function"
    ) {
      return;
    }
    const pt = mapboxMap.project([selectedVenue.lng, selectedVenue.lat]);
    const container = mapboxMap.getContainer();
    const visibleRight = container.offsetWidth - DESKTOP_PANEL_RIGHT_CLEARANCE_PX;
    const overflow = pt.x - visibleRight;
    if (overflow <= 0) return;
    const reducedMotion = prefersReducedMotion();
    mapboxMap.panBy([overflow, 0], { duration: reducedMotion ? 0 : 300 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedVenueId, mapboxMap, isMobile, desktopPanelOpen]);

  return (
    <div className="relative h-full w-full">
      {!mapUnavailable && mapLoadTriggered && (
        <MapErrorBoundary onError={handleMapError}>
          <MapCanvas
            venues={filteredVenues}
            selectedVenueId={selectedVenueId}
            userLocation={userLocation}
            recenterRequestId={recenterRequestId}
            onSelectVenue={selectVenue}
            events={events}
            selectedEventId={selectedEventId}
            onSelectEvent={selectEvent}
            allUpcomingEvents={filterEvents}
            locale={locale}
            onMapReady={setMapboxMap}
            onMoveEnd={handleMoveEnd}
            walkingRoute={walkingRouteVenueId === selectedVenueId ? walkingRoute : null}
            focusPoint={focusPoint}
            focusRequestId={focusRequestId}
          />
        </MapErrorBoundary>
      )}

      {/* Doubles as interactive pre-load placeholder while !mapLoadTriggered.
          Events are omitted in that placeholder (`viewMode === "map"`) so async
          `/api/public/events` arrival doesn't cause CLS above the places header. */}
      {(viewMode === "list" || !mapLoadTriggered) && (
        <ListView
          venues={filteredVenues}
          selectedVenueId={selectedVenueId}
          onSelect={handleSelectFromList}
          onClearFilters={handleClearAllFilters}
          showClearFilters={anyFilterActive || query.trim() !== ""}
          events={viewMode === "list" ? events : undefined}
          onSelectEvent={handleSelectEventFromList}
          eventsOnly={filterEvents}
          notice={
            mapUnavailable ? (
              <div
                role="status"
                aria-live="polite"
                className="w-full px-4 py-3 flex items-start gap-3 bg-[var(--color-bone-100)] border-b border-[var(--color-bone-300)] text-[var(--color-ink-700)]"
              >
                <span className="flex-1">
                  <strong className="block text-sm font-semibold mb-0.5">
                    {t(mapUnavailableReason === "offline" ? "map.offlineTitle" : "map.unavailableTitle", locale)}
                  </strong>
                  <span className="text-sm">
                    {t(mapUnavailableReason === "offline" ? "map.offlineBody" : "map.unavailableBody", locale)}
                  </span>
                </span>
              </div>
            ) : undefined
          }
        />
      )}

      {/* `display: contents` containment wrapper for blur-inside-popover checks. */}
      <div ref={searchAreaRef} className="contents">
        <SearchBar
          value={query}
          onChange={(next) => {
            setQuery(next);
            setActiveIndex(-1);
          }}
          placeholder={t("search.placeholder", locale)}
          ariaLabel={t("search.aria", locale)}
          comboboxEnabled={true}
          comboboxExpanded={showResultsPopover}
          comboboxControls={showResultsPopover ? LISTBOX_ID : undefined}
          comboboxActiveDescendant={activeDescendantId}
          onFocus={handleSearchFocus}
          onBlur={handleSearchBlur}
          onKeyDownExtra={handleSearchKeyDown}
          rightInset={desktopPanelOpen ? DESKTOP_PANEL_RIGHT_CLEARANCE_PX : 0}
          filtersButton={{
            count: activeFilterCount,
            onClick: () => setFilterPanelOpen(true),
            ariaLabel:
              activeFilterCount > 0
                ? t("filters.button.labelActive", locale, { count: String(activeFilterCount) })
                : t("filters.button.label", locale),
          }}
        />

        {showViewSuggestion && (
          <ViewSuggestion
            mode={viewMode}
            count={filteredVenues.length}
            mapDisabled={mapUnavailable}
            locale={locale}
            onSelect={() => handleViewSuggestionSelect(viewMode === "map" ? "list" : "map")}
            onFocus={handleSearchFocus}
            onBlur={handleSuggestionRowBlur}
          />
        )}

        {showResultsPopover && (
          <SearchResultsPopover
            venues={filteredVenues as VenueWithDistance[]}
            activeIndex={activeIndex}
            listboxId={LISTBOX_ID}
            onSelect={handleSelectVenueFromPopover}
            onClose={() => {
              setIsPopoverOpen(false);
              setActiveIndex(-1);
            }}
            onSeeAllAsList={
              viewMode === "map" ? () => handleViewSuggestionSelect("list") : undefined
            }
            onSeeAllAsListFocus={handleSearchFocus}
            onSeeAllAsListBlur={handleSuggestionRowBlur}
          />
        )}
      </div>

      {/* Shown only over the loaded map when no card, search popover, or Filters panel is open. */}
      {viewMode === "map" && mapLoadTriggered && events.length > 0 && selectedVenue === null && selectedEvent === null && !isPopoverOpen && !filterPanelOpen && (
        <EventStrip
          events={events}
          locale={locale}
          onOpen={selectEvent}
          onMore={() => handleViewModeChange("list", "event_strip")}
          rightInset={desktopPanelOpen ? DESKTOP_PANEL_RIGHT_CLEARANCE_PX : 0}
        />
      )}

      {viewMode === "map" && filterEvents && (
        <EventsEmptyNotice
          events={events}
          locale={locale}
          onShowPlaces={() => setFilterEvents(false)}
          bottom={aboveCreditsBottom}
        />
      )}

      <FilterPanel
        open={filterPanelOpen}
        onClose={() => setFilterPanelOpen(false)}
        locale={locale}
        resultCount={filterEvents ? filterEventsCount : filteredVenues.length}
        filterOpenNow={filterOpenNow}
        onToggleOpenNow={() => setFilterOpenNow((v) => !v)}
        openNowCount={openNowCount}
        filterSnap={filterSnap}
        onToggleSnap={() => setFilterSnap((v) => !v)}
        snapCount={snapCount}
        filterWic={filterWic}
        onToggleWic={() => setFilterWic((v) => !v)}
        wicCount={wicCount}
        selectedCategories={selectedCategories}
        onToggleCategory={toggleCategory}
        categoryCounts={categoryCounts}
        onClearAll={clearFilters}
        filterEvents={filterEvents}
        onToggleEvents={() => setFilterEvents((v) => !v)}
        eventsCount={filterEventsCount}
        // Tour dialog owns focus when holding FilterPanel open as a demo.
        trapFocus={tour === null}
      />

      {query.trim() !== "" && filteredVenues.length === 0 && (
        <EmptySearchPopover
          query={query.trim()}
          onSelectCategory={(label) => setQuery(label)}
        />
      )}

      {/* Mobile-only drawer; desktop renders HamburgerMenuContent inside DesktopSidePanel. */}
      {isMobile && (
        <HamburgerMenu
          onShowWelcome={onShowWelcome}
          savedVenues={savedVenues}
          onSelectVenue={handleSelectSavedVenue}
          open={menuSection !== null}
          onClose={handleMenuClose}
          view={menuSection ?? "top"}
          ignoreOutsideRef={navRef}
          viewMode={viewMode}
          onToggleView={() => handleViewModeChange(viewMode === "map" ? "list" : "map", "menu")}
          mapDisabled={mapUnavailable}
          onStartTour={handleMenuStartTour}
        />
      )}

      {viewMode === "map" && outsideCountyVisible && (
        <div
          role="alert"
          aria-live="polite"
          style={{
            position: "absolute",
            bottom: aboveCreditsBottom,
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 1001,
            whiteSpace: "nowrap",
          }}
          className={[
            "flex items-center gap-2 px-4 py-2 rounded-full",
            "bg-[var(--color-clay-100)] text-[var(--color-clay-700)]",
            "text-sm font-medium",
            "elevation-2",
          ].join(" ")}
        >
          <span>{t("locate.outsideCounty", locale)}</span>
          <button
            type="button"
            aria-label={t("detail.close", locale)}
            onClick={() => setOutsideCountyVisible(false)}
            className="text-[var(--color-clay-500)] hover:text-[var(--color-clay-700)] transition-colors"
          >
            ×
          </button>
        </div>
      )}

      {viewMode === "map" && locationFailure && (
        <LocationHelpCard
          failure={locationFailure}
          onRetry={handleLocateRequest}
          onShowList={() => {
            handleViewModeChange("list", "location_help");
            setLocationFailure(null);
          }}
          onDismiss={() => setLocationFailure(null)}
          rightInset={desktopPanelOpen ? DESKTOP_PANEL_RIGHT_CLEARANCE_PX : 0}
        />
      )}

      {/* Mounted in map mode or when mapUnavailable (so cards open over the fallback list). */}
      {isMobile && (viewMode === "map" || mapUnavailable) && (
        <BottomSheet
          key={`sheet-${sheetSlot.n}`}
          venue={selectedVenue}
          event={selectedVenue ? null : selectedEvent}
          userLocation={userLocation}
          onSeeOpenNow={handleSeeOpenNow}
          eventHere={eventHereFor(selectedVenueId)}
          box={getBoxById(selectedVenueId)}
          onCheckinSuccess={(result) => handleBoxCheckinSuccess(selectedVenueId, result)}
          forceExpanded={tour ? tourCardExpanded : undefined}
          inert={tour !== null}
          onClose={() => {
            setSelectedVenueId(null);
            closeEventCard();
          }}
          walk={walkFor(selectedVenueId)}
        />
      )}

      <DesktopSidePanel
        open={desktopPanelOpen}
        onClose={closeDesktopPanel}
        headingId={panelHeadingId}
        inert={tour !== null}
      >
        {(close) => {
          if (eventPanelOpen && selectedEvent) {
            return (
              <EventPanel
                key={selectedEvent.id}
                event={selectedEvent}
                locale={locale}
                userLocation={userLocation}
                headingId={`event-card-title-${selectedEvent.id}`}
                onClose={close}
                onSeeOpenNow={handleSeeOpenNow}
              />
            );
          }
          if (sidePanelView?.kind === "venue") {
            if (!selectedVenue) return null;
            return (
              <DesktopVenueWindow
                key={sidePanelView.id}
                venue={selectedVenue}
                box={getBoxById(sidePanelView.id)}
                onCheckinSuccess={(result) => handleBoxCheckinSuccess(sidePanelView.id, result)}
                onClose={close}
                eventHere={eventHereFor(sidePanelView.id)}
                backTo={
                  sidePanelView.from === "saved"
                    ? { label: t("panel.backToSaved", locale), onClick: backToSaved }
                    : undefined
                }
                walk={walkFor(sidePanelView.id)}
              />
            );
          }
          if (sidePanelView?.kind === "saved") {
            return (
              <HamburgerMenuContent
                view="saved"
                locale={locale}
                savedVenues={savedVenues}
                onSelectVenue={handleSelectSavedVenue}
                onClose={close}
                headingId={panelHeadingId}
              />
            );
          }
          if (sidePanelView?.kind === "menu") {
            return (
              <HamburgerMenuContent
                view="top"
                locale={locale}
                onShowWelcome={onShowWelcome}
                viewMode={viewMode}
                onToggleView={() => handleViewModeChange(viewMode === "map" ? "list" : "map", "menu")}
                mapDisabled={mapUnavailable}
                onClose={close}
                headingId={panelHeadingId}
                // Not wrapped in close(): close()'s focus hop back to the nav item would pull focus out of the tour.
                onStartTour={handleMenuStartTour}
              />
            );
          }
          return null;
        }}
      </DesktopSidePanel>

      {/* Placed after map/search in DOM order for keyboard tab order; hides itself via overlayRegistry. */}
      <BottomNav
        locale={locale}
        openSection={
          isMobile
            ? menuSection
            : sidePanelView?.kind === "saved"
            ? "saved"
            : sidePanelView?.kind === "menu"
            ? "top"
            : null
        }
        onSectionTap={handleNavSectionTap}
        geoState={geo.state}
        isLocating={isLocating}
        isDrifted={isDrifted}
        onNearMe={handleNearMe}
        boxesActive={selectedCategories?.has("blessing_box") ?? false}
        onBoxesToggle={handleBoxesToggle}
        navRef={navRef}
        rightInset={desktopPanelOpen ? DESKTOP_PANEL_RIGHT_CLEARANCE_PX : 0}
      />

      {/* Last in DOM to paint above everything; excluded from overlayRegistry so BottomNav stays visible as tour target. */}
      {tour && (
        <GuidedTour
          locale={locale}
          sampleVenue={tour.sampleVenue}
          sampleBox={tour.sampleBox}
          onDemoBoxes={handleTourDemoBoxes}
          mapboxMap={mapboxMap}
          onShowVenue={handleTourShowVenue}
          onDemoSearch={handleTourDemoSearch}
          onShowFilters={setFilterPanelOpen}
          onClose={endTour}
          returnFocusSelector={tour.returnFocusSelector}
        />
      )}
    </div>
  );
}
