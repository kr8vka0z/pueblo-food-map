/**
 * MapWrapper deferred map load, splash hold, stand-in takeover, and
 * LocationHelpCard tests (#226, #588, #730, #739).
 * Consolidated from MapWrapperDeferredLoad, MapWrapperSplashHold,
 * MapWrapperStandInTakeover, and MapWrapperLocationHelpCard — all share the
 * same sentinel-Map + available-WebGL harness.
 */

import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act, waitFor } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import React from "react";
import MapWrapper from "@/components/MapWrapper";
import MapScreenStandIn from "@/components/MapScreenStandIn";
import { LocaleProvider } from "@/lib/LocaleContext";
import { venues } from "@/data/venues";
import { IDLE_TIMEOUT_MS, FALLBACK_DELAY_MS } from "@/lib/useDeferredMapLoad";
import type { LocationFailure } from "@/lib/useGeolocation";

vi.mock("@/lib/webgl", () => ({ isWebGLAvailable: () => true }));

vi.mock("next/dynamic", () => ({
  default: (factory: () => Promise<{ default: React.ComponentType<Record<string, unknown>> }>) => {
    let ResolvedComponent: React.ComponentType<Record<string, unknown>> | null = null;
    factory().then((mod) => { ResolvedComponent = mod.default; });
    function DynamicWrapper(props: Record<string, unknown>) {
      return ResolvedComponent ? React.createElement(ResolvedComponent, props) : null;
    }
    DynamicWrapper.displayName = "DynamicWrapper";
    return DynamicWrapper;
  },
}));

vi.mock("@/components/Map", async () => {
  const React = await import("react");
  function MapMock({
    venues: mapVenues,
    selectedVenueId,
    onSelectVenue,
    onMapReady,
  }: {
    venues?: Array<{ id: string }>;
    selectedVenueId?: string | null;
    onSelectVenue?: (id: string) => void;
    onMapReady?: (map: unknown) => void;
  }) {
    React.useEffect(() => {
      onMapReady?.({ fitBounds: vi.fn(), flyTo: vi.fn(), jumpTo: vi.fn() });
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return React.createElement(
      "div",
      {
        "data-testid": "map-canvas",
        "data-venue-count": mapVenues?.length ?? 0,
        "data-selected-venue-id": selectedVenueId ?? "",
      },
      React.createElement(
        "button",
        { "data-testid": "pick-venue", onClick: () => onSelectVenue?.(mapVenues![0].id) },
        "pick",
      ),
    );
  }
  return { default: MapMock };
});

vi.mock("@/components/DesktopVenueWindow", () => ({
  default: () => null,
}));

beforeEach(() => {
  Object.defineProperty(navigator, "permissions", {
    value: { query: vi.fn().mockResolvedValue({ state: "prompt", onchange: null }) },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

async function tick() {
  if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(0);
  else await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

async function renderMapWrapper(props: Partial<React.ComponentProps<typeof MapWrapper>> = {}) {
  let result!: ReturnType<typeof render>;
  await act(async () => {
    result = render(
      <LocaleProvider>
        <MapWrapper {...props} />
      </LocaleProvider>,
    );
    await tick();
  });
  return result;
}

const REAL_VENUE_ID = venues[0].id;

// ─── Deferred map load (#226) ────────────────────────────────────────────────

describe("MapWrapper — cold load with no deep link (#226)", () => {
  // Fake timers so useDeferredMapLoad's real 200ms idle fallback (jsdom has no
  // requestIdleCallback) can't fire mid-test under CI load and mount the map
  // before these "not yet mounted" assertions run (#577, #526).
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test("renders the ListView placeholder in the map's place", async () => {
    await renderMapWrapper();
    expect(screen.getByText(/sorted by/i)).toBeTruthy();
  });

  test("does NOT mount the interactive map", async () => {
    await renderMapWrapper();
    expect(screen.queryByTestId("map-canvas")).toBeNull();
  });

  test("mounts the interactive map, and the placeholder is replaced, once a pointerdown fires", async () => {
    await renderMapWrapper();
    expect(screen.queryByTestId("map-canvas")).toBeNull();

    await act(async () => {
      window.dispatchEvent(new Event("pointerdown"));
      await tick();
    });

    expect(screen.getByTestId("map-canvas")).toBeTruthy();
  });

  test("mounts the interactive map on focusin — the trigger is not pointer-only (keyboard/AT reachability)", async () => {
    await renderMapWrapper();
    expect(screen.queryByTestId("map-canvas")).toBeNull();

    await act(async () => {
      window.dispatchEvent(new Event("focusin"));
      await tick();
    });

    expect(screen.getByTestId("map-canvas")).toBeTruthy();
  });
});

describe("MapWrapper — cold load with a venue deep link bypasses the gate (#226)", () => {
  test("mounts the interactive map immediately — no placeholder frame", async () => {
    await renderMapWrapper({ initialVenueId: REAL_VENUE_ID });
    expect(screen.getByTestId("map-canvas")).toBeTruthy();
  });

  test("opens the deep-linked venue once the map reports ready (existing #132 effect, unchanged)", async () => {
    await renderMapWrapper({ initialVenueId: REAL_VENUE_ID });
    const canvas = await screen.findByTestId("map-canvas");
    expect(canvas.getAttribute("data-selected-venue-id")).toBe(REAL_VENUE_ID);
  });

  test("an unknown deep-link id still loads the map eagerly (fails open, matches pre-existing #132 guard)", async () => {
    await renderMapWrapper({ initialVenueId: "not-a-real-venue-id" });
    expect(screen.getByTestId("map-canvas")).toBeTruthy();
  });
});

describe("MapWrapper — placeholder/map swap introduces no layout shift (#226)", () => {
  // Same "not yet mounted" assertion as the cold-load block — same fake-timer
  // guard against the 200ms idle fallback firing under CI load (#577).
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test("the same fill-parent wrapper hosts both the placeholder and the live map", async () => {
    const { container } = await renderMapWrapper();
    const wrapper = container.querySelector(":scope > div");
    expect(wrapper).not.toBeNull();
    expect(wrapper!.className).toBe("relative h-full w-full");
    expect(screen.queryByTestId("map-canvas")).toBeNull();

    await act(async () => {
      window.dispatchEvent(new Event("pointerdown"));
      await tick();
    });

    const wrapperAfter = container.querySelector(":scope > div");
    expect(wrapperAfter).toBe(wrapper);
    expect(wrapperAfter!.className).toBe("relative h-full w-full");
    expect(screen.getByTestId("map-canvas")).toBeTruthy();
  });
});

// ─── Splash hold (#588) ──────────────────────────────────────────────────────

describe("MapWrapper — holdMapLoad=true (splash showing, #588)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test("does NOT mount the interactive map, even after the idle timeout + fallback budget elapses", async () => {
    await renderMapWrapper({ holdMapLoad: true });
    expect(screen.queryByTestId("map-canvas")).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_TIMEOUT_MS + FALLBACK_DELAY_MS + 1000);
    });
    expect(screen.queryByTestId("map-canvas")).toBeNull();
  });

  test("still mounts the interactive map on a pointerdown (splash-CTA tap) while held", async () => {
    await renderMapWrapper({ holdMapLoad: true });
    expect(screen.queryByTestId("map-canvas")).toBeNull();

    await act(async () => {
      window.dispatchEvent(new Event("pointerdown"));
      await tick();
    });
    expect(screen.getByTestId("map-canvas")).toBeTruthy();
  });
});

describe("MapWrapper — holdMapLoad flips true→false (splash dismissed, #588)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test("mounts the interactive map immediately on dismiss, with no interaction and no elapsed timer", async () => {
    const { rerender } = await renderMapWrapper({ holdMapLoad: true });
    expect(screen.queryByTestId("map-canvas")).toBeNull();

    await act(async () => {
      rerender(
        <LocaleProvider>
          <MapWrapper holdMapLoad={false} />
        </LocaleProvider>,
      );
      await tick();
    });
    expect(screen.getByTestId("map-canvas")).toBeTruthy();
  });
});

// ─── Stand-in takeover (#730) ────────────────────────────────────────────────

describe("MapWrapper — stand-in search takeover (#730)", () => {
  const labels = {
    search: "Search",
    filters: "Filters",
    nearMe: "Near me",
    saved: "Saved",
    boxes: "Boxes",
    help: "Help",
    menu: "Menu",
  };

  test("text typed into the stand-in carries into the real search field, focused and searched", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve({ ok: true, json: async () => ({ boxes: [], events: [] }) })),
    );

    const host = document.createElement("div");
    host.innerHTML = renderToString(<MapScreenStandIn labels={labels} />);
    document.body.appendChild(host);
    const standInInput = host.querySelector<HTMLInputElement>("input")!;
    expect(standInInput.getAttribute("aria-label")).toBe("Search");
    standInInput.focus();
    standInInput.value = "pan";

    await act(async () => {
      render(
        <LocaleProvider>
          <MapWrapper />
        </LocaleProvider>,
      );
      await new Promise<void>((r) => setTimeout(r, 0));
    });

    const real = screen.getByRole("combobox") as HTMLInputElement;
    expect(real.value).toBe("pan");
    expect(document.activeElement).toBe(real);
    expect(real.selectionStart).toBe(3);
    expect(real.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getAllByRole("option").length).toBeGreaterThan(0);
  });
});

// ─── LocationHelpCard (#739) ─────────────────────────────────────────────────

const DENIED: LocationFailure = { permission: "denied", position: null };
const FAILED: LocationFailure = { permission: "failed", position: null, reason: "timeout" };

type GeoCall = (ok: PositionCallback, err: PositionErrorCallback) => void;
let getCurrentPosition: ReturnType<typeof vi.fn>;

function stubGeolocation(impl: GeoCall) {
  getCurrentPosition = vi.fn(impl);
  Object.defineProperty(navigator, "geolocation", {
    value: { getCurrentPosition },
    configurable: true,
  });
}
const failGeo = (code: number): GeoCall => (_ok, err) =>
  err({ code, message: "", PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 } as GeolocationPositionError);
const succeedGeo: GeoCall = (ok) =>
  ok({ coords: { latitude: 38.2544, longitude: -104.6091 } } as GeolocationPosition);

async function renderLocationMap(props: { splashLocationFailure?: LocationFailure | null } = {}) {
  await renderMapWrapper(props);
  await act(async () => {
    window.dispatchEvent(new Event("pointerdown"));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}

const nearMe = () => screen.getByTestId("nav-near-me");

describe("splash failure handed in", () => {
  test("denied → 'Location is off' with no Try again", async () => {
    await renderLocationMap({ splashLocationFailure: DENIED });
    expect(await screen.findByRole("heading", { name: "Location is off" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  test("failed → 'We couldn't find you' with Try again", async () => {
    await renderLocationMap({ splashLocationFailure: FAILED });
    expect(await screen.findByRole("heading", { name: "We couldn't find you" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  test("Try again that succeeds closes the card", async () => {
    stubGeolocation(succeedGeo);
    await renderLocationMap({ splashLocationFailure: FAILED });
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });

  test("a later splash success (prop back to null) clears a stale card (PR #741 review)", async () => {
    let rerenderMap: (ui: React.ReactElement) => void = () => {};
    await act(async () => {
      const r = render(
        <LocaleProvider>
          <MapWrapper splashLocationFailure={FAILED} />
        </LocaleProvider>,
      );
      rerenderMap = r.rerender;
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    expect(await screen.findByRole("heading", { name: "We couldn't find you" })).toBeTruthy();
    await act(async () => {
      rerenderMap(
        <LocaleProvider>
          <MapWrapper splashLocationFailure={null} />
        </LocaleProvider>,
      );
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });

  test("Try again that fails again keeps the card, with the new reason", async () => {
    stubGeolocation(failGeo(2));
    await renderLocationMap({ splashLocationFailure: FAILED });
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/couldn't work out where you are/)).toBeTruthy();
  });

  test("'See all places as a list' switches to the list and closes the card", async () => {
    await renderLocationMap({ splashLocationFailure: DENIED });
    fireEvent.click(await screen.findByRole("button", { name: "See all places as a list" }));
    expect(screen.getByText(/sorted by/i)).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });

  test("X closes it", async () => {
    await renderLocationMap({ splashLocationFailure: DENIED });
    fireEvent.click(await screen.findByRole("button", { name: "Close" }));
    expect(screen.queryByRole("status")).toBeNull();
  });

  test("opening a venue closes it for good", async () => {
    await renderLocationMap({ splashLocationFailure: DENIED });
    await screen.findByRole("status");
    fireEvent.click(screen.getByTestId("pick-venue"));
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });
});

describe("map Near me tap", () => {
  test("a refusal shows 'Location is off'", async () => {
    stubGeolocation(failGeo(1));
    await renderLocationMap();
    fireEvent.click(nearMe());
    expect(await screen.findByRole("heading", { name: "Location is off" })).toBeTruthy();
  });

  test("a timeout shows 'We couldn't find you' after one try (#921)", async () => {
    stubGeolocation(failGeo(3));
    await renderLocationMap();
    fireEvent.click(nearMe());
    expect(await screen.findByRole("heading", { name: "We couldn't find you" })).toBeTruthy();
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
  });

  test("a success shows no card", async () => {
    stubGeolocation(succeedGeo);
    await renderLocationMap();
    fireEvent.click(nearMe());
    await waitFor(() => expect(getCurrentPosition).toHaveBeenCalled());
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("plain page load", () => {
  test("no card even when the Permissions API already says denied", async () => {
    Object.defineProperty(navigator, "permissions", {
      value: { query: vi.fn().mockResolvedValue({ state: "denied", onchange: null }) },
      configurable: true,
      writable: true,
    });
    await renderLocationMap();
    expect(screen.queryByRole("status")).toBeNull();
  });
});
