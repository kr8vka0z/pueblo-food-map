"use client";

/** Venue filter, distance-sort, and search-analytics pipeline for MapWrapper. */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { venues as allVenues } from "@/data/venues";
import { haversineMiles } from "@/lib/distance";
import { computeVenueOpenStatus } from "@/lib/hours";
import { searchVenues } from "@/lib/searchVenues";
import { useFavorites } from "@/lib/favorites";
import { track, EVENTS } from "@/lib/analytics";
import type { Venue, VenueCategory } from "@/types/venue";

// Idle delay before an uncommitted search query is recorded (long enough to skip mid-word pauses).
const SEARCH_TRACK_IDLE_MS = 2000;

export interface LatLng {
  lat: number;
  lng: number;
}

/**
 * Merges live `extraVenues` (blessing boxes, excluded from static `venues.ts`) into the same
 * filter/count/distance pipeline. `initialQuery` carries text typed into the pre-hydration stand-in.
 */
export function useMapFilters(origin: LatLng, extraVenues: Venue[] = [], initialQuery = "") {
  const combinedVenues = useMemo(() => [...allVenues, ...extraVenues], [extraVenues]);
  const [query, setQuery] = useState(initialQuery);
  const [selectedCategories, setSelectedCategories] =
    useState<Set<VenueCategory> | null>(null);
  const [filterOpenNow, setFilterOpenNow] = useState(false);
  const [filterSnap, setFilterSnap] = useState(false);
  const [filterWic, setFilterWic] = useState(false);
  const [filterEvents, setFilterEvents] = useState(false);

  const favoriteIds = useFavorites();

  const venuesWithDistance = useMemo(() => {
    return combinedVenues.map((v) => ({
      ...v,
      distanceMiles: haversineMiles(origin, { lat: v.lat, lng: v.lng }),
    }));
  }, [combinedVenues, origin]);

  const savedVenues = useMemo(() => {
    const ids = new Set(favoriteIds);
    return venuesWithDistance
      .filter((v) => ids.has(v.id))
      .sort((a, b) => a.distanceMiles - b.distanceMiles);
  }, [favoriteIds, venuesWithDistance]);

  // Counts confirmed-open venues only (excludes `no_hours`, even though the filter keeps `no_hours`).
  const openNowCount = useMemo(
    () =>
      venuesWithDistance.filter(
        (v) => computeVenueOpenStatus(v, new Date()).state === "open",
      ).length,
    [venuesWithDistance],
  );
  const snapCount = useMemo(
    () => venuesWithDistance.filter((v) => v.accepts_snap).length,
    [venuesWithDistance],
  );
  const wicCount = useMemo(
    () => venuesWithDistance.filter((v) => v.accepts_wic).length,
    [venuesWithDistance],
  );
  const categoryCounts = useMemo(() => {
    const counts: Partial<Record<VenueCategory, number>> = {};
    for (const v of venuesWithDistance) counts[v.category] = (counts[v.category] ?? 0) + 1;
    return counts;
  }, [venuesWithDistance]);

  const filteredVenues = useMemo(() => {
    if (filterEvents) return [];
    const now = new Date();
    const openState = new Map<object, string>();

    const afterFilters = venuesWithDistance
      .filter((v) => {
        if (selectedCategories !== null && selectedCategories.size > 0) {
          if (!selectedCategories.has(v.category)) return false;
        }
        if (filterOpenNow) {
          const status = computeVenueOpenStatus(v, now);
          openState.set(v, status.state);
          // Keep `no_hours` so venues lacking schedule data (most food pantries) aren't hidden.
          if (status.state !== "open" && status.state !== "no_hours") return false;
        }
        if (filterSnap && !v.accepts_snap) return false;
        if (filterWic && !v.accepts_wic) return false;
        return true;
      })
      .sort((a, b) => {
        // Under Open now, rank confirmed-open venues ahead of `no_hours`, distance-sorted within each group.
        if (filterOpenNow) {
          const aOpen = openState.get(a) === "open";
          const bOpen = openState.get(b) === "open";
          if (aOpen !== bOpen) return aOpen ? -1 : 1;
        }
        return a.distanceMiles - b.distanceMiles;
      });

    return searchVenues(afterFilters, query);
  }, [
    venuesWithDistance,
    selectedCategories,
    filterOpenNow,
    filterSnap,
    filterWic,
    filterEvents,
    query,
  ]);

  // Ref reads live result count at analytics fire time without re-triggering on filter/origin changes.
  const filteredVenuesRef = useRef(filteredVenues);
  useEffect(() => {
    filteredVenuesRef.current = filteredVenues;
  }, [filteredVenues]);

  const queryRef = useRef(query);
  useEffect(() => {
    queryRef.current = query;
  }, [query]);
  const lastSentTermRef = useRef<string | null>(null);
  // Paused during guided tour sample typing so demo queries aren't logged as visitor searches.
  const searchTrackingPausedRef = useRef(false);
  const setSearchTrackingPaused = useCallback((paused: boolean) => {
    searchTrackingPausedRef.current = paused;
  }, []);

  const commitSearch = useCallback(() => {
    if (searchTrackingPausedRef.current) return;
    const term = queryRef.current.trim().toLowerCase();
    if (term === "" || term === lastSentTermRef.current) return;
    lastSentTermRef.current = term;
    void track(EVENTS.SEARCH_USED, {
      results: filteredVenuesRef.current.length,
      term: queryRef.current,
    });
  }, []);

  useEffect(() => {
    if (query.trim() === "") return;
    const timer = setTimeout(commitSearch, SEARCH_TRACK_IDLE_MS);
    return () => clearTimeout(timer);
  }, [query, commitSearch]);

  const anyFilterActive =
    (selectedCategories !== null && selectedCategories.size > 0) ||
    filterOpenNow ||
    filterSnap ||
    filterWic ||
    filterEvents;

  // Normalizes empty Set back to null so `selectedCategories !== null` stays a reliable active check.
  const toggleCategory = useCallback((cat: VenueCategory) => {
    setSelectedCategories((prev) => {
      const next = new Set(prev ?? []);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next.size > 0 ? next : null;
    });
  }, []);

  // Clears filter toggles only (preserves typed `query`).
  const clearFilters = useCallback(() => {
    setSelectedCategories(null);
    setFilterOpenNow(false);
    setFilterSnap(false);
    setFilterWic(false);
    setFilterEvents(false);
  }, []);

  const handleClearAllFilters = useCallback(() => {
    clearFilters();
    setQuery("");
  }, [clearFilters]);

  return {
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
  };
}
