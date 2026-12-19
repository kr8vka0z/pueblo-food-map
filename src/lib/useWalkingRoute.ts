"use client";

/**
 * In-app Mapbox walking-route state for `MapWrapper`: Directions API fetch with
 * latest-request-wins guard, walk-without-location resume, location-needed hint,
 * and shared turn-by-turn stepper state. Pure URL/parsing helpers live in `walkRoute.ts`.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { WalkingRouteGeoJSON, WalkingRouteInfo, WalkStep } from "@/components/Map";
import type { Venue } from "@/types/venue";
import type { GeoState } from "@/lib/useGeolocation";
import type { Locale } from "@/lib/i18n";
import { buildWalkingRouteUrl, parseWalkSteps, decideWalkResume } from "@/lib/walkRoute";

/** Per-venue walking-directions props built by `walkFor(id)`. */
export interface Walk {
  onWalk: (venue: Venue) => void;
  isActive: boolean;
  onClear: () => void;
  info: WalkingRouteInfo | null;
  steps: WalkStep[] | null;
  showLocationHint: boolean;
  activeStepIndex: number;
  onStepChange: (index: number) => void;
}

interface Options {
  locale: Locale;
  userLocation: { lat: number; lng: number } | null;
  geoState: GeoState;
  selectedVenueId: string | null;
  requestLocation: () => void;
  /** Refreshes location without recentering the map on the user. */
  refreshLocation: () => void;
  findVenue: (id: string) => Venue | undefined;
}

export function useWalkingRoute({
  locale,
  userLocation,
  geoState,
  selectedVenueId,
  requestLocation,
  refreshLocation,
  findVenue,
}: Options) {
  const [route, setRoute] = useState<WalkingRouteGeoJSON | null>(null);
  const [info, setInfo] = useState<WalkingRouteInfo | null>(null);
  const [steps, setSteps] = useState<WalkStep[] | null>(null);
  const [routeVenueId, setRouteVenueId] = useState<string | null>(null);

  const [activeStepIndex, setActiveStepIndex] = useState(0);
  const [focusPoint, setFocusPoint] = useState<{ lng: number; lat: number } | null>(null);
  const [focusRequestId, setFocusRequestId] = useState(0);

  const awaitingVenueIdRef = useRef<string | null>(null);
  const [hintVenueId, setHintVenueId] = useState<string | null>(null);

  // Monotonic token so overlapping fetches (even for the same venue) honor
  // latest-request-wins, and explicit clear/toggle-off cancels in-flight writes.
  // Intentionally NOT bumped in the `selectedVenueId` effect so a same-task
  // select+walk isn't dropped (MapWrapper gates rendering on `routeVenueId === selectedVenueId`).
  const reqSeq = useRef(0);

  const resetRoute = useCallback(() => {
    setRoute(null);
    setInfo(null);
    setSteps(null);
    setRouteVenueId(null);
    setActiveStepIndex(0);
  }, []);

  useEffect(() => {
    if (selectedVenueId !== routeVenueId) queueMicrotask(resetRoute);
    if (selectedVenueId !== hintVenueId) queueMicrotask(() => setHintVenueId(null));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedVenueId]);

  // `origin` is passed explicitly so the resume effect can fetch with a just-resolved position.
  const fetchRoute = useCallback(async (venue: Venue, origin: { lat: number; lng: number }) => {
    const seq = ++reqSeq.current;

    const token = process.env.NEXT_PUBLIC_MAPBOX_TOKEN;
    if (!token) {
      console.warn("[MapWrapper] NEXT_PUBLIC_MAPBOX_TOKEN missing — walking route unavailable");
      return;
    }

    const url = buildWalkingRouteUrl(origin.lng, origin.lat, venue.lng, venue.lat, token, locale);

    try {
      const res = await fetch(url);
      if (!res.ok) {
        console.warn("[MapWrapper] Directions API error:", res.status);
        return;
      }
      const data = await res.json() as {
        routes?: Array<{
          geometry: { type: "LineString"; coordinates: number[][] };
          distance: number;
          duration: number;
          legs?: Array<{
            steps?: Array<{
              maneuver?: { instruction?: string; location?: number[]; type?: string; modifier?: string };
              distance: number;
            }>;
          }>;
        }>;
      };

      if (reqSeq.current !== seq) return;

      const r = data.routes?.[0];
      if (!r) return;

      const miles = (r.distance / 1609.34).toFixed(1);
      const minutes = Math.round(r.duration / 60);
      const parsed = parseWalkSteps(r);

      setRoute({ type: "Feature", properties: {}, geometry: r.geometry });
      setInfo({ distance: `${miles} mi`, duration: `${minutes} min` });
      setSteps(parsed.length > 0 ? parsed : null);
      setRouteVenueId(venue.id);
      setActiveStepIndex(0);
    } catch (err) {
      console.warn("[MapWrapper] Directions fetch failed:", err);
    }
  }, [locale]);

  const walk = useCallback((venue: Venue) => {
    if (routeVenueId === venue.id) {
      reqSeq.current++;
      resetRoute();
      return;
    }

    setHintVenueId(null);

    if (!userLocation) {
      if (awaitingVenueIdRef.current !== venue.id) {
        awaitingVenueIdRef.current = venue.id;
        requestLocation();
      }
      return;
    }

    void fetchRoute(venue, userLocation);
  }, [routeVenueId, userLocation, requestLocation, fetchRoute, resetRoute]);

  const clear = useCallback(() => {
    reqSeq.current++;
    resetRoute();
  }, [resetRoute]);

  const stepTo = useCallback((index: number) => {
    setActiveStepIndex(index);
    const location = steps?.[index]?.location;
    if (location) {
      setFocusPoint({ lng: location[0], lat: location[1] });
      setFocusRequestId((n) => n + 1);
    }
    refreshLocation();
  }, [steps, refreshLocation]);

  useEffect(() => {
    const awaitingId = awaitingVenueIdRef.current;
    if (!awaitingId) return;
    if (geoState.permission === "prompt") return;
    // Permissions API `onchange` can flip permission to "granted" before
    // `getCurrentPosition` delivers coordinates; wait for the fix so we don't
    // consume `awaitingVenueIdRef` prematurely and show a false hint.
    if (geoState.permission === "granted" && geoState.position === null) return;

    awaitingVenueIdRef.current = null;

    const action = decideWalkResume(awaitingId, selectedVenueId, geoState);
    if (action.kind === "fetch") {
      const venue = findVenue(awaitingId);
      if (venue) void fetchRoute(venue, action.origin);
    } else if (action.kind === "show-hint") {
      setHintVenueId(awaitingId);
    }
  }, [geoState, selectedVenueId, fetchRoute, findVenue]);

  const walkFor = (id: string | null): Walk => {
    const isActive = id !== null && routeVenueId === id;
    return {
      onWalk: walk,
      isActive,
      onClear: clear,
      info: isActive ? info : null,
      steps: isActive ? steps : null,
      showLocationHint: id !== null && hintVenueId === id,
      activeStepIndex,
      onStepChange: stepTo,
    };
  };

  return { route, routeVenueId, focusPoint, focusRequestId, walkFor };
}
