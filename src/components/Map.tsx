"use client";

/**
 * Mapbox GL JS basemap via react-map-gl v8: venue/event pins, hover popup,
 * user-location dot, inverted county mask, walking route layer, and
 * reduced-motion-safe camera moves.
 */

import { useState, useCallback, useRef, useEffect, useMemo } from "react";
import MapGL, {
  Popup,
  Marker,
  AttributionControl,
  Source,
  Layer,
} from "react-map-gl/mapbox";
import type { MapRef } from "react-map-gl/mapbox";
import type { LayerProps } from "react-map-gl/mapbox";
import "mapbox-gl/dist/mapbox-gl.css";
import type { Venue } from "@/types/venue";
import type { Locale } from "@/lib/i18n";
import { prefersReducedMotion } from "@/lib/useMediaQuery";
import { t } from "@/lib/i18n";
import { track, EVENTS } from "@/lib/analytics";
import VenueMarker from "@/components/VenueMarker";
import EventLayer from "@/components/EventLayer";
import type { PublicEvent } from "@/lib/events";
import type mapboxgl from "mapbox-gl";
import {
  PUEBLO_COUNTY_BBOX,
  PUEBLO_COUNTY_MIN_ZOOM,
  PUEBLO_CENTER_LAT,
  PUEBLO_CENTER_LNG,
  PUEBLO_DEFAULT_ZOOM,
} from "@/data/pueblo-bbox";

const MAPBOX_TOKEN = process.env.NEXT_PUBLIC_MAPBOX_TOKEN;

// Fixed initial view shared with the reset target so it doesn't drift with venue data.
const PUEBLO_CENTER = {
  longitude: PUEBLO_CENTER_LNG,
  latitude: PUEBLO_CENTER_LAT,
  zoom: PUEBLO_DEFAULT_ZOOM,
};

// Mirrors globals.css @theme tokens for Mapbox paint/inline styles.
const BRAND_NAVY = "#190F3F";
const SAGE_500 = "#4A8466";

const WALKING_ROUTE_SOURCE_ID = "pfm-walking-route";
const WALKING_ROUTE_LAYER_ID = "pfm-walking-route-line";

const WALKING_ROUTE_LINE_LAYER: LayerProps = {
  id: WALKING_ROUTE_LAYER_ID,
  type: "line",
  layout: {
    "line-join": "round",
    "line-cap": "round",
  },
  paint: {
    "line-color": SAGE_500,
    "line-width": 4,
    "line-opacity": 0.9,
  },
};

export interface WalkingRouteGeoJSON {
  type: "Feature";
  properties: Record<string, unknown>;
  geometry: {
    type: "LineString";
    coordinates: number[][];
  };
}

export interface WalkingRouteInfo {
  distance: string;
  duration: string;
}

/**
 * One turn-by-turn step from Mapbox Directions (`instruction` is pre-localized;
 * `distance` is meters). `location` is optional so malformed responses without
 * coordinates still display readable instructions and simply skip the camera hop.
 */
export interface WalkStep {
  instruction: string;
  distance: number;
  location?: [number, number];
  maneuverType?: string;
  maneuverModifier?: string;
}

// County mask outer ring (CCW): bounded to county bbox + margin instead of
// [-180,-90]..[180,90] because Web Mercator cannot project ±90 and mapbox-gl
// renders a world-spanning mask polygon as opaque black triangles.
const MASK_MARGIN_DEG = 10;
const [[BBOX_WEST, BBOX_SOUTH], [BBOX_EAST, BBOX_NORTH]] = PUEBLO_COUNTY_BBOX;
export const MASK_OUTER_RING: number[][] = [
  [BBOX_WEST - MASK_MARGIN_DEG, BBOX_SOUTH - MASK_MARGIN_DEG],
  [BBOX_EAST + MASK_MARGIN_DEG, BBOX_SOUTH - MASK_MARGIN_DEG],
  [BBOX_EAST + MASK_MARGIN_DEG, BBOX_NORTH + MASK_MARGIN_DEG],
  [BBOX_WEST - MASK_MARGIN_DEG, BBOX_NORTH + MASK_MARGIN_DEG],
  [BBOX_WEST - MASK_MARGIN_DEG, BBOX_SOUTH - MASK_MARGIN_DEG],
];

// Loaded at runtime rather than bundled into JS (~17 KB simplified Census TIGER/Line).
const COUNTY_BOUNDARY_URL = "/data/pueblo-county-boundary.geojson";

const COUNTY_MASK_FILL_LAYER: LayerProps = {
  id: "pueblo-county-mask-fill",
  type: "fill",
  paint: {
    "fill-color": "#000000",
    "fill-opacity": 0.5,
  },
};

const COUNTY_BORDER_LAYER: LayerProps = {
  id: "pueblo-county-border",
  type: "line",
  paint: {
    "line-color": BRAND_NAVY,
    "line-width": 1.5,
    "line-opacity": 0.7,
  },
};

interface MapProps {
  venues: Array<Venue & { distanceMiles?: number }>;
  selectedVenueId: string | null;
  userLocation: { lat: number; lng: number } | null;
  onSelectVenue: (id: string) => void;
  onMapReady?: (map: mapboxgl.Map) => void;
  locale?: Locale;
  /** Bumped on each explicit locate tap so flyTo fires again even when coordinates haven't changed. */
  recenterRequestId?: number;
  onMoveEnd?: (bounds: mapboxgl.LngLatBounds) => void;
  walkingRoute?: WalkingRouteGeoJSON | null;
  /** Target [lng,lat] for walk step-through camera focus (zoom 17). */
  focusPoint?: { lng: number; lat: number } | null;
  /** Monotonic counter so tapping back to a previously focused turn still flies. */
  focusRequestId?: number;
  events?: readonly PublicEvent[];
  selectedEventId?: string | null;
  onSelectEvent?: (id: string | null) => void;
  allUpcomingEvents?: boolean;
}

// Stable defaults so omitted props don't churn references across renders.
const NO_EVENTS: readonly PublicEvent[] = [];
const noopSelectEvent = () => {};

type CameraTarget = { center: [number, number]; zoom: number };

function moveCamera(
  map: MapRef | null,
  target: CameraTarget,
  duration: number,
  reducedMotion: boolean,
): void {
  if (!map) return;
  if (reducedMotion) {
    map.jumpTo(target);
  } else {
    map.flyTo({ ...target, duration });
  }
}

export default function Map({
  venues,
  selectedVenueId,
  userLocation,
  onSelectVenue,
  onMapReady,
  locale = "en",
  recenterRequestId = 0,
  onMoveEnd,
  walkingRoute = null,
  focusPoint = null,
  focusRequestId = 0,
  events = NO_EVENTS,
  selectedEventId = null,
  onSelectEvent = noopSelectEvent,
  allUpcomingEvents = false,
}: MapProps) {
  // Single Popup shared across markers avoids per-marker mount churn.
  const [hoveredVenueId, setHoveredVenueId] = useState<string | null>(null);
  const [countyRing, setCountyRing] = useState<number[][] | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(COUNTY_BOUNDARY_URL)
      .then((r) => r.json())
      .then((geojson) => {
        if (cancelled) return;
        const ring = geojson?.features?.[0]?.geometry?.coordinates?.[0];
        if (Array.isArray(ring) && ring.length > 0) {
          setCountyRing(ring as number[][]);
        }
      })
      .catch(() => {
        // Mask is non-essential; degrade silently if static GeoJSON fails to load.
      });
    return () => { cancelled = true; };
  }, []);

  const maskGeoJSON = useMemo(() => {
    if (!countyRing) return null;
    // GeoJSON winding: exterior ring CCW, hole CW (Census ring is CCW).
    const holeRing = [...countyRing].reverse();
    return {
      type: "Feature" as const,
      properties: {},
      geometry: {
        type: "Polygon" as const,
        coordinates: [
          MASK_OUTER_RING,
          holeRing,
        ],
      },
    };
  }, [countyRing]);

  const mapRef = useRef<MapRef>(null);
  const lastRecenterIdRef = useRef(-1);
  const passiveFlownRef = useRef(false);

  // Fly once per selection (ignores `venues` array rebuilds on location refresh,
  // while keeping `venues` in deps so async deep-linked boxes still fly once loaded).
  const flownVenueIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (selectedVenueId === null) {
      flownVenueIdRef.current = null;
      return;
    }
    if (flownVenueIdRef.current === selectedVenueId || !mapRef.current) return;

    const venue = venues.find((v) => v.id === selectedVenueId);
    if (!venue) return;

    flownVenueIdRef.current = selectedVenueId;
    moveCamera(mapRef.current, { center: [venue.lng, venue.lat], zoom: 16 }, 800, prefersReducedMotion());
  }, [selectedVenueId, venues]);

  // Center on user location: once passively on first fix (unless a venue is
  // already selected), and on every explicit recenter tap (overrides venue selection).
  useEffect(() => {
    if (!userLocation) return;

    const isExplicitTap = recenterRequestId > 0 && recenterRequestId !== lastRecenterIdRef.current;
    const isPassiveFirst = recenterRequestId === 0 && !passiveFlownRef.current;

    if (!isExplicitTap && !isPassiveFirst) return;
    if (selectedVenueId !== null && !isExplicitTap) return;

    if (isExplicitTap) {
      lastRecenterIdRef.current = recenterRequestId;
    } else {
      passiveFlownRef.current = true;
    }

    moveCamera(mapRef.current, { center: [userLocation.lng, userLocation.lat], zoom: 14 }, 600, prefersReducedMotion());
  }, [userLocation, selectedVenueId, recenterRequestId]);

  // Step-through turn focus: gated on `focusRequestId` so repeat coordinates still fly.
  const lastFocusIdRef = useRef(0);
  useEffect(() => {
    if (!focusPoint) return;
    if (focusRequestId === lastFocusIdRef.current) return;
    lastFocusIdRef.current = focusRequestId;

    moveCamera(mapRef.current, { center: [focusPoint.lng, focusPoint.lat], zoom: 17 }, 600, prefersReducedMotion());
  }, [focusPoint, focusRequestId]);

  const handleMarkerHover = useCallback((id: string) => {
    setHoveredVenueId(id);
  }, []);

  const handleMarkerLeave = useCallback(() => {
    setHoveredVenueId(null);
  }, []);

  const hoveredVenue = hoveredVenueId
    ? venues.find((v) => v.id === hoveredVenueId) ?? null
    : null;

  const youAreHere = t("distance.youAreHere", locale);

  const handleLoad = useCallback(
    (e: { target: mapboxgl.Map }) => {
      onMapReady?.(e.target);
    },
    [onMapReady],
  );

  // `originalEvent` is set only on user-initiated pans/zooms (not flyTo/fitBounds);
  // debounce 1s and emit only rounded zoom (never coordinates).
  const moveTrackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (moveTrackTimerRef.current) clearTimeout(moveTrackTimerRef.current);
  }, []);
  const handleMoveEnd = useCallback(
    (e: { target: mapboxgl.Map; originalEvent?: unknown }) => {
      if (e.originalEvent) {
        if (moveTrackTimerRef.current) clearTimeout(moveTrackTimerRef.current);
        const zoom = Math.round(e.target.getZoom());
        moveTrackTimerRef.current = setTimeout(() => void track(EVENTS.MAP_MOVED, { zoom }), 1000);
      }
      if (!onMoveEnd) return;
      const bounds = e.target.getBounds();
      if (bounds) onMoveEnd(bounds);
    },
    [onMoveEnd],
  );

  return (
    <MapGL
      ref={mapRef}
      mapboxAccessToken={MAPBOX_TOKEN}
      initialViewState={PUEBLO_CENTER}
      mapStyle="mapbox://styles/mapbox/streets-v12"
      style={{ width: "100%", height: "100%" }}
      attributionControl={false}
      logoPosition="bottom-right"
      onLoad={handleLoad}
      onMoveEnd={handleMoveEnd}
      maxBounds={PUEBLO_COUNTY_BBOX}
      minZoom={PUEBLO_COUNTY_MIN_ZOOM}
      onError={(e) => {
        // Observation-only: onError fires for transient tile/network failures too,
        // so switching to list fallback here would break a working map. Fatal init
        // failures are handled by the WebGL probe and MapErrorBoundary.
        console.warn("[Map] Mapbox error:", e.error);
      }}
    >
      <AttributionControl position="bottom-right" compact={true} />

      {maskGeoJSON && (
        <Source
          id="pueblo-county-mask"
          type="geojson"
          data={maskGeoJSON}
        >
          <Layer {...COUNTY_MASK_FILL_LAYER} />
        </Source>
      )}
      {countyRing && (
        <Source
          id="pueblo-county-boundary"
          type="geojson"
          data={{
            type: "Feature" as const,
            properties: {},
            geometry: {
              type: "Polygon" as const,
              coordinates: [countyRing],
            },
          }}
        >
          <Layer {...COUNTY_BORDER_LAYER} />
        </Source>
      )}

      {/* Conditionally mounted so clearing a route avoids stale-data races with in-flight fetches. */}
      {walkingRoute && (
        <Source
          id={WALKING_ROUTE_SOURCE_ID}
          type="geojson"
          data={walkingRoute}
        >
          <Layer {...WALKING_ROUTE_LINE_LAYER} />
        </Source>
      )}

      {venues.map((venue) => (
        <VenueMarker
          key={venue.id}
          venue={venue}
          selected={venue.id === selectedVenueId}
          distanceMiles={venue.distanceMiles}
          onSelect={onSelectVenue}
          onHover={handleMarkerHover}
          onLeave={handleMarkerLeave}
          locale={locale}
        />
      ))}

      {/* Rendered after place pins so event stars draw on top; omitted when empty to avoid timer/DOM cost. */}
      {events.length > 0 && (
        <EventLayer
          events={events}
          selectedEventId={selectedEventId}
          onSelectEvent={onSelectEvent}
          allUpcoming={allUpcomingEvents}
          locale={locale}
        />
      )}

      {hoveredVenue && (
        <Popup
          longitude={hoveredVenue.lng}
          latitude={hoveredVenue.lat}
          anchor="top"
          offset={12}
          closeButton={false}
          closeOnClick={false}
          className="pfm-tooltip"
        >
          <div className="pfm-tooltip__content">
            <span className="pfm-tooltip__name">{hoveredVenue.name}</span>
            <span className="pfm-tooltip__category">
              {t(`category.full.${hoveredVenue.category}`, locale)}
            </span>
          </div>
        </Popup>
      )}

      {userLocation && (
        <>
          <Marker
            longitude={userLocation.lng}
            latitude={userLocation.lat}
            anchor="center"
          >
            <div
              className="pfm-user-dot"
              aria-hidden="true"
              style={{
                width: 16,
                height: 16,
                borderRadius: "50%",
                backgroundColor: SAGE_500,
                border: `3px solid ${BRAND_NAVY}`,
                boxShadow: `0 0 0 2px rgba(255,255,255,0.8), 0 2px 4px rgba(0,0,0,0.3)`,
              }}
            />
          </Marker>

          <Popup
            longitude={userLocation.lng}
            latitude={userLocation.lat}
            anchor="top"
            offset={14}
            closeButton={false}
            closeOnClick={false}
            className="pfm-tooltip pfm-tooltip--location"
          >
            <div className="pfm-tooltip__content">
              <span className="pfm-tooltip__name">{youAreHere}</span>
            </div>
          </Popup>
        </>
      )}
    </MapGL>
  );
}
