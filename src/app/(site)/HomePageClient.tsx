'use client';

/**
 * Client-side splash gate and map shell for the homepage (mounted inside
 * `HomeShell.tsx`, which emits SSR JSON-LD, the sr-only `<h1>`, and the
 * inline `SPLASH_GATE_SCRIPT` that hides the pending splash for returning
 * visitors). Keeps `i18n.ts` out of this blocking entry chunk (`useDocumentTitle`
 * runs inside the lazy `MapWrapper` instead).
 */

import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { readSplashGate, markSplashSeen, resolveVenueId, shouldSkipSplash, type SplashViewport } from '@/lib/splashGate';
// Static import (not dynamic) because the splash's purpose copy is the mobile LCP element.
import SplashScreen from '@/components/SplashScreen';
import type { LocationFailure } from '@/lib/useGeolocation';
import MapScreenStandIn, { type StandInLabels } from '@/components/MapScreenStandIn';
import { track, EVENTS } from '@/lib/analytics';

// Context passes the dynamic loading placeholder into next/dynamic's prop-less `loading`.
const MapLoadingContext = createContext<ReactNode>(null);
function MapLoading() {
  return useContext(MapLoadingContext);
}

// Deferred client-only chunk so ~200 KB of map/venue UI stays off initial parse/TBT.
const MapWrapper = dynamic(() => import('@/components/MapWrapper'), {
  ssr: false,
  loading: MapLoading,
});

/**
 * `standInLabels`, from `HomeShell`, enables the CSS-gated map stand-in for
 * returning visitors until `MapWrapper` mounts.
 */
export default function HomePageClient({ standInLabels }: { standInLabels?: StandInLabels }) {
  // null while unresolved (localStorage/URL unavailable on SSR) so server and
  // first client render match before the layout effect resolves the gate.
  const [splashShown, setSplashShown] = useState<boolean | null>(null);
  const [viewport, setViewport] = useState<SplashViewport>('pueblo-center');
  const [splashLocationFailure, setSplashLocationFailure] = useState<LocationFailure | null>(null);
  const [initialVenueId, setInitialVenueId] = useState<string | null>(null);
  // Read with plain URLSearchParams (not eventPins.ts) to keep i18n out of the blocking bundle.
  const [initialEventId, setInitialEventId] = useState<string | null>(null);
  const [initialBoxesFilter, setInitialBoxesFilter] = useState(false);
  // Counter (not boolean) so re-launching the tour still triggers a state change.
  const [tourRequestId, setTourRequestId] = useState(0);

  const mapContainerRef = useRef<HTMLElement | null>(null);
  const initialized = useRef(false);

  // Layout effect (not useEffect) so client-side navigation back to "/" resolves
  // the splash gate synchronously before paint (inline SPLASH_GATE_SCRIPT only
  // runs on full page loads).
  /* eslint-disable react-hooks/set-state-in-effect -- see WHY above */
  useLayoutEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    // Capture before stripping one-shot params so shouldSkipSplash still sees them.
    const { search, hash } = window.location;
    const params = new URLSearchParams(search);
    // One-shot PageNav links stripped from the URL so refresh doesn't repeat them.
    let stripped = false;
    if (params.get('near') === '1') {
      setViewport('located');
      params.delete('near');
      stripped = true;
    }
    if (params.get('boxes') === '1') {
      setInitialBoxesFilter(true);
      params.delete('boxes');
      stripped = true;
    }
    if (params.get('tour') === '1') {
      setTourRequestId(1);
      params.delete('tour');
      stripped = true;
    }
    if (stripped) {
      const qs = params.toString();
      window.history.replaceState(null, '', window.location.pathname + (qs ? '?' + qs : '') + window.location.hash);
    }
    setInitialVenueId(resolveVenueId(search, hash));
    // ?event= stays in the URL so refresh reopens the same event pin.
    setInitialEventId(params.get('event') || null);
    setSplashShown(!shouldSkipSplash({ search, hash, gateSeen: readSplashGate() }));
  }, []);
  /* eslint-enable react-hooks/set-state-in-effect */

  const dismissSplash = useCallback((mode: SplashViewport, failure?: LocationFailure) => {
    markSplashSeen();
    setViewport(mode);
    setSplashLocationFailure(failure ?? null);
    setSplashShown(false);
    // Defer focus until React removes `inert` from `<main>`.
    setTimeout(() => {
      mapContainerRef.current?.focus();
    }, 0);
  }, []);

  // Skips dismissSplash's focus move because GuidedTour owns focus until it ends.
  const startTourFromSplash = useCallback(() => {
    void track(EVENTS.WELCOME_CLOSED_WITHOUT_NEAR_ME, { via: 'tour' });
    markSplashSeen();
    setViewport('pueblo-center');
    setSplashShown(false);
    setTourRequestId((n) => n + 1);
  }, []);

  // Re-shows the splash on demand without clearing the localStorage gate.
  const showSplashAgain = useCallback(() => {
    setSplashShown(true);
  }, []);

  return (
    <MapLoadingContext value={splashShown === false && standInLabels ? <MapScreenStandIn labels={standInLabels} /> : null}>
      {splashShown === null && standInLabels && <MapScreenStandIn labels={standInLabels} pending />}
      {/* Mount only after gate resolution: useDeferredMapLoad treats a hold
          true->false edge as an immediate load trigger. */}
      {splashShown !== null && (
        <main
          className="flex-1 flex flex-col min-h-0"
          ref={mapContainerRef}
          tabIndex={-1}
          inert={splashShown || undefined}
          aria-hidden={splashShown || undefined}
        >
          <MapWrapper
            viewport={viewport}
            splashLocationFailure={splashLocationFailure}
            onShowWelcome={showSplashAgain}
            initialVenueId={initialVenueId}
            initialEventId={initialEventId}
            initialBoxesFilter={initialBoxesFilter}
            holdMapLoad={splashShown === true}
            tourRequestId={tourRequestId}
          />
        </main>
      )}

      {/* Rendered while unresolved (null) so SSR HTML includes it; `pending` lets CSS hide it for returning visitors. */}
      {splashShown !== false && (
        <SplashScreen
          pending={splashShown === null}
          onPrimary={dismissSplash}
          onTour={startTourFromSplash}
        />
      )}
    </MapLoadingContext>
  );
}
