/**
 * MapWrapper desktop side panel, no-WebGL desktop card, and nearest-boxes
 * fitBounds tests (#524, #670, #682).
 * Consolidated from MapWrapperDesktopPanel, MapWrapperBoxesFit, and
 * MapWrapperNoWebGLDesktopCard — all mount the real MapWrapper + real
 * DesktopVenueWindow through next/dynamic with mocked react-map-gl/mapbox.
 */

import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { LocaleProvider } from "@/lib/LocaleContext";
import MapWrapper from "@/components/MapWrapper";
import { DESKTOP_PANEL_RIGHT_CLEARANCE_PX } from "@/components/DesktopSidePanel";
import { computeCategoryBounds, nearestBoundsAround } from "@/lib/mapBounds";
import { venues as allRealVenues } from "@/data/venues";
import { addFavorite, __resetFavoritesForTests } from "@/lib/favorites";
import type { PublicBlessingBox } from "@/lib/blessingBoxes";

const mockPush = vi.fn();
const mockReplace = vi.fn();
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
}));

vi.mock("mapbox-gl/dist/mapbox-gl.css", () => ({}));

vi.mock("next/dynamic", () => ({
  default: (
    factory: () => Promise<{ default: React.ComponentType<Record<string, unknown>> }>,
  ) => {
    function DynamicWrapper(props: Record<string, unknown>) {
      const [Comp, setComp] = React.useState<
        React.ComponentType<Record<string, unknown>> | null
      >(null);
      React.useEffect(() => {
        let cancelled = false;
        factory().then((mod) => {
          if (!cancelled) setComp(() => mod.default);
        });
        return () => {
          cancelled = true;
        };
      }, []);
      return Comp ? React.createElement(Comp, props) : null;
    }
    DynamicWrapper.displayName = "DynamicWrapper";
    return DynamicWrapper;
  },
}));

const mockOnLoadHolder: { current?: (e: { target: unknown }) => void } = {};

vi.mock("react-map-gl/mapbox", async () => {
  const ReactActual = await import("react");
  const MapGLMock = ReactActual.forwardRef(function MapGLMock(
    {
      children,
      onLoad,
    }: {
      children: React.ReactNode;
      onLoad?: (e: { target: unknown }) => void;
      initialViewState?: unknown;
    },
    ref: React.Ref<{ flyTo: () => void; jumpTo: () => void; fitBounds: () => void }>,
  ) {
    mockOnLoadHolder.current = onLoad;
    ReactActual.useImperativeHandle(ref, () => ({
      flyTo: () => {},
      jumpTo: () => {},
      fitBounds: () => {},
    }));
    return ReactActual.createElement("div", { "data-testid": "mapgl-root" }, children);
  });
  return {
    default: MapGLMock,
    Marker: ({ children }: { children: React.ReactNode }) =>
      ReactActual.createElement("div", { "data-testid": "mapbox-marker" }, children),
    Popup: () => null,
    NavigationControl: () => null,
    GeolocateControl: () => null,
    AttributionControl: () => null,
    Source: (
      { children, "data-testid": testId }: { children?: React.ReactNode; "data-testid"?: string },
    ) => ReactActual.createElement("div", { "data-testid": testId ?? "mapbox-source" }, children),
    Layer: () => null,
    useMap: () => ({ current: null }),
  };
});

const TEST_VENUE = allRealVenues[0];
const SAVED_VENUE = allRealVenues[1];

beforeEach(() => {
  mockOnLoadHolder.current = undefined;
  mockPush.mockClear();
  mockReplace.mockClear();
  __resetFavoritesForTests();

  HTMLCanvasElement.prototype.getContext = (() => ({
    getExtension: () => null,
  })) as unknown as typeof HTMLCanvasElement.prototype.getContext;

  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  });

  Object.defineProperty(navigator, "permissions", {
    value: { query: vi.fn().mockResolvedValue({ state: "prompt", onchange: null }) },
    configurable: true,
    writable: true,
  });

  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) => {
      if (url.includes("/api/public/blessing-boxes")) {
        return Promise.resolve({ ok: true, json: async () => ({ boxes: [] }) });
      }
      return Promise.resolve({ ok: true, json: async () => ({ features: [] }) });
    }),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function renderMapWrapper(props: Record<string, unknown> = {}) {
  render(
    <LocaleProvider>
      <MapWrapper {...props} />
    </LocaleProvider>,
  );
  await waitFor(() => {
    if (!mockOnLoadHolder.current) {
      throw new Error("Map's onLoad was not captured — dynamic import has not resolved yet");
    }
  });
  await act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}

function firePanelMapReady(projectX: number) {
  const fakeMap = {
    fitBounds: vi.fn(),
    jumpTo: vi.fn(),
    flyTo: vi.fn(),
    panBy: vi.fn(),
    project: vi.fn(() => ({ x: projectX, y: 300 })),
    getContainer: vi.fn(() => ({ offsetWidth: 1200, offsetHeight: 800 })),
    on: vi.fn(),
    off: vi.fn(),
  };
  act(() => {
    mockOnLoadHolder.current!({ target: fakeMap });
  });
  return fakeMap;
}

// ─── Desktop side panel (#682) ───────────────────────────────────────────────

describe("MapWrapper desktop side panel (#682)", () => {
  test("selecting a venue renders its card inside DesktopSidePanel", async () => {
    await renderMapWrapper({ initialVenueId: TEST_VENUE.id });
    firePanelMapReady(400);

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getAllByText(new RegExp(TEST_VENUE.name, "i")).length).toBeGreaterThan(0);
  });

  test("SearchBar and BottomNav get a nonzero rightInset while the panel is open", async () => {
    await renderMapWrapper({ initialVenueId: TEST_VENUE.id });
    firePanelMapReady(400);
    await screen.findByRole("dialog");

    const nav = screen.getByRole("navigation");
    expect(nav.style.getPropertyValue("--panel-right-inset")).toBe(
      `${DESKTOP_PANEL_RIGHT_CLEARANCE_PX}px`,
    );

    const searchInput = screen.getByRole("combobox");
    const paddedAncestor = searchInput.closest('[style*="padding-right"]');
    expect(paddedAncestor).not.toBeNull();
    expect(paddedAncestor?.getAttribute("style")).toContain(
      `padding-right: ${DESKTOP_PANEL_RIGHT_CLEARANCE_PX}px`,
    );
  });

  test("closing the panel resets rightInset back to 0", async () => {
    await renderMapWrapper({ initialVenueId: TEST_VENUE.id });
    firePanelMapReady(400);
    const dialog = await screen.findByRole("dialog");

    const closeButton = within(dialog).getByRole("button", { name: /close/i });
    await act(async () => {
      closeButton.click();
    });

    await waitFor(() => expect(screen.queryByTestId("desktop-side-panel")).toBeNull());
    const nav = screen.getByRole("navigation");
    expect(nav.style.getPropertyValue("--panel-right-inset")).toBe("0px");
  });

  test("pans the map when the selected pin would land under the panel", async () => {
    await renderMapWrapper({ initialVenueId: TEST_VENUE.id });
    const overflowX = 1200 - DESKTOP_PANEL_RIGHT_CLEARANCE_PX + 50;
    const fakeMap = firePanelMapReady(overflowX);
    await screen.findByRole("dialog");

    await waitFor(() => expect(fakeMap.panBy).toHaveBeenCalledTimes(1));
    expect(fakeMap.panBy).toHaveBeenCalledWith([50, 0], expect.objectContaining({ duration: expect.any(Number) }));
  });

  test("does NOT pan when the selected pin is already clear of the panel", async () => {
    await renderMapWrapper({ initialVenueId: TEST_VENUE.id });
    const fakeMap = firePanelMapReady(100);
    await screen.findByRole("dialog");

    await act(async () => {
      await Promise.resolve();
    });
    expect(fakeMap.panBy).not.toHaveBeenCalled();
  });
});

describe("MapWrapper desktop side panel — Saved/Menu views (#682 8b)", () => {
  test("venue open -> tap Saved: venue card is replaced by the Saved list, and Saved lights up in the bar", async () => {
    addFavorite(SAVED_VENUE.id);
    const user = userEvent.setup();
    await renderMapWrapper({ initialVenueId: TEST_VENUE.id });
    firePanelMapReady(400);
    await screen.findByRole("dialog", { name: new RegExp(TEST_VENUE.name, "i") });

    await user.click(screen.getByTestId("nav-saved"));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("Saved places")).toBeDefined();
    expect(screen.getByText(SAVED_VENUE.name)).toBeDefined();
    expect(screen.getByTestId("nav-saved").getAttribute("aria-current")).toBe("true");
  });

  test("saved row -> venue card with a '← Saved' back-link; clicking it returns to the list", async () => {
    addFavorite(SAVED_VENUE.id);
    const user = userEvent.setup();
    await renderMapWrapper({ initialVenueId: TEST_VENUE.id });
    firePanelMapReady(400);
    await screen.findByRole("dialog", { name: new RegExp(TEST_VENUE.name, "i") });

    await user.click(screen.getByTestId("nav-saved"));
    await screen.findByText("Saved places");
    await user.click(screen.getByText(SAVED_VENUE.name));

    const dialog = await screen.findByRole("dialog", { name: new RegExp(SAVED_VENUE.name, "i") });
    const backLink = within(dialog).getByRole("button", { name: "← Saved" });
    expect(screen.getByTestId("nav-saved").getAttribute("aria-current")).toBeNull();

    await user.click(backLink);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText("Saved places")).toBeDefined();
    expect(screen.getByText(SAVED_VENUE.name)).toBeDefined();
  });

  test("Menu while Saved is open: switches to the Menu view", async () => {
    addFavorite(SAVED_VENUE.id);
    const user = userEvent.setup();
    await renderMapWrapper({ initialVenueId: TEST_VENUE.id });
    firePanelMapReady(400);
    await screen.findByRole("dialog");

    await user.click(screen.getByTestId("nav-saved"));
    await screen.findByText("Saved places");

    await user.click(screen.getByTestId("nav-top"));

    expect(screen.queryByText("Saved places")).toBeNull();
    expect(screen.getByRole("menu")).toBeDefined();
    expect(screen.getByTestId("nav-top").getAttribute("aria-current")).toBe("true");
  });

  test("re-clicking the lit Menu item closes the panel entirely", async () => {
    const user = userEvent.setup();
    await renderMapWrapper({ initialVenueId: TEST_VENUE.id });
    firePanelMapReady(400);
    await screen.findByRole("dialog");

    await user.click(screen.getByTestId("nav-top"));
    await screen.findByRole("menu");

    await user.click(screen.getByTestId("nav-top"));

    await waitFor(() => expect(screen.queryByTestId("desktop-side-panel")).toBeNull());
    expect(screen.getByTestId("nav-top").getAttribute("aria-current")).toBeNull();
  });

  test("Menu opens over the list view too (unlike a venue card, which needs the map)", async () => {
    const user = userEvent.setup();
    await renderMapWrapper({ initialVenueId: TEST_VENUE.id });
    firePanelMapReady(400);
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: /close/i }));
    await waitFor(() => expect(screen.queryByTestId("desktop-side-panel")).toBeNull());

    await user.click(screen.getByTestId("nav-top"));
    await screen.findByRole("menu");
    await user.click(screen.getByRole("button", { name: /list view/i }));
    await waitFor(() => expect(screen.queryByTestId("desktop-side-panel")).toBeNull());

    await user.click(screen.getByTestId("nav-top"));
    expect(screen.getByRole("menu")).toBeDefined();
  });

  test("Filters opened over an open Saved panel: Escape closes Filters only (#527/#604)", async () => {
    addFavorite(SAVED_VENUE.id);
    const user = userEvent.setup();
    await renderMapWrapper({ initialVenueId: TEST_VENUE.id });
    firePanelMapReady(400);
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: /close/i }));
    await waitFor(() => expect(screen.queryByTestId("desktop-side-panel")).toBeNull());

    await user.click(screen.getByTestId("nav-saved"));
    await screen.findByText("Saved places");

    await user.click(screen.getByRole("button", { name: "Filters" }));
    await screen.findByRole("dialog", { name: /filters/i });

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /filters/i })).toBeNull());
    expect(screen.getByText("Saved places")).toBeDefined();

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByTestId("desktop-side-panel")).toBeNull());
  });

  // PR #688 review: VenueMarker renders a sage (#4A8466) ring <circle> around
  // the pin ONLY when selected — the plain MapPin glyph also has its own
  // decorative circle in both states, so match on the ring's stroke color.
  function getMarkerButton(venueName: string): HTMLElement {
    // VenueMarker's aria-label is "<name>, <category>[, <distance>]" — match
    // on that exact prefix, not a bare substring, because the open venue card
    // has its own Share/Favorite buttons whose aria-labels also contain the name.
    const escaped = venueName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return screen.getByRole("button", { name: new RegExp(`^${escaped},`) });
  }

  function markerIsSelected(venueName: string): boolean {
    return getMarkerButton(venueName).querySelector('circle[stroke="#4A8466"]') !== null;
  }

  // "← Saved" is a pure back control (keeps the venue selected); ✕/Escape
  // always do a real close, even on a card opened from Saved.
  test("'← Saved' keeps the venue selected and shows the list; ✕ on that same card does a real close", async () => {
    addFavorite(SAVED_VENUE.id);
    const user = userEvent.setup();
    await renderMapWrapper({ initialVenueId: TEST_VENUE.id });
    firePanelMapReady(400);
    const initialDialog = await screen.findByRole("dialog", { name: new RegExp(TEST_VENUE.name, "i") });
    await user.click(within(initialDialog).getByRole("button", { name: /close/i }));
    await waitFor(() => expect(screen.queryByTestId("desktop-side-panel")).toBeNull());

    expect(markerIsSelected(SAVED_VENUE.name)).toBe(false);

    await user.click(screen.getByTestId("nav-saved"));
    await screen.findByText("Saved places");
    await user.click(screen.getByText(SAVED_VENUE.name));
    const dialog = await screen.findByRole("dialog", { name: new RegExp(SAVED_VENUE.name, "i") });
    expect(markerIsSelected(SAVED_VENUE.name)).toBe(true);

    await user.click(within(dialog).getByRole("button", { name: "← Saved" }));
    await screen.findByText("Saved places");
    expect(markerIsSelected(SAVED_VENUE.name)).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(screen.getByText(SAVED_VENUE.name));
    const reopenedDialog = await screen.findByRole("dialog", { name: new RegExp(SAVED_VENUE.name, "i") });
    await user.click(within(reopenedDialog).getByRole("button", { name: /close/i }));
    await waitFor(() => expect(screen.queryByTestId("desktop-side-panel")).toBeNull());
    expect(markerIsSelected(SAVED_VENUE.name)).toBe(false);
  });

  test("focus returns to the Saved bar button after Saved -> row -> '← Saved' -> reopen -> ✕ close", async () => {
    addFavorite(SAVED_VENUE.id);
    const user = userEvent.setup();
    await renderMapWrapper({ initialVenueId: TEST_VENUE.id });
    firePanelMapReady(400);
    const initialDialog = await screen.findByRole("dialog", { name: new RegExp(TEST_VENUE.name, "i") });
    await user.click(within(initialDialog).getByRole("button", { name: /close/i }));
    await waitFor(() => expect(screen.queryByTestId("desktop-side-panel")).toBeNull());

    const savedNavButton = screen.getByTestId("nav-saved");
    await user.click(savedNavButton);
    await screen.findByText("Saved places");

    await user.click(screen.getByText(SAVED_VENUE.name));
    const dialog = await screen.findByRole("dialog", { name: new RegExp(SAVED_VENUE.name, "i") });

    await user.click(within(dialog).getByRole("button", { name: "← Saved" }));
    await screen.findByText("Saved places");

    await user.click(screen.getByText(SAVED_VENUE.name));
    const reopenedDialog = await screen.findByRole("dialog", { name: new RegExp(SAVED_VENUE.name, "i") });
    await user.click(within(reopenedDialog).getByRole("button", { name: /close/i }));

    await waitFor(() => expect(screen.queryByTestId("desktop-side-panel")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(savedNavButton));
  });

  test("focus returns to the pin that opened a venue card while Menu was showing (Menu -> venue -> close)", async () => {
    const user = userEvent.setup();
    await renderMapWrapper({ initialVenueId: TEST_VENUE.id });
    firePanelMapReady(400);
    const initialDialog = await screen.findByRole("dialog", { name: new RegExp(TEST_VENUE.name, "i") });
    await user.click(within(initialDialog).getByRole("button", { name: /close/i }));
    await waitFor(() => expect(screen.queryByTestId("desktop-side-panel")).toBeNull());

    await user.click(screen.getByTestId("nav-top"));
    await screen.findByRole("menu");

    const otherVenue = allRealVenues[2];
    const pinButton = getMarkerButton(otherVenue.name);
    await user.click(pinButton);

    const venueDialog = await screen.findByRole("dialog", { name: new RegExp(otherVenue.name, "i") });
    await user.click(within(venueDialog).getByRole("button", { name: /close/i }));

    await waitFor(() => expect(screen.queryByTestId("desktop-side-panel")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(pinButton));
  });
});

// ─── No-WebGL desktop venue card (#524) ──────────────────────────────────────

describe("MapWrapper — no-WebGL, desktop, regular venue (#524)", () => {
  test("selecting a venue opens the real DesktopVenueWindow over the list; no navigation", async () => {
    HTMLCanvasElement.prototype.getContext = (() => null) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const user = userEvent.setup();
    await act(async () => {
      render(
        <LocaleProvider>
          <MapWrapper />
        </LocaleProvider>,
      );
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.getByText(/map unavailable/i)).toBeTruthy();

    const target = allRealVenues[0];
    await user.click(screen.getByRole("button", { name: new RegExp(target.name, "i") }));

    const dialog = await screen.findByRole("dialog", {}, { timeout: 5000 });
    expect(within(dialog).getAllByText(new RegExp(target.name, "i")).length).toBeGreaterThan(0);
    expect(mockPush).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });
});

// ─── Boxes bottom-nav fitBounds (#670) ───────────────────────────────────────

const TEST_POSITION = { lat: 38.2544, lng: -104.6091 };

const TEST_BOXES: PublicBlessingBox[] = Array.from({ length: 6 }, (_, i) => ({
  id: `box-${i}`,
  name: `Box ${i}`,
  category: "blessing_box" as const,
  lat: TEST_POSITION.lat + (i + 1) * 0.01,
  lng: TEST_POSITION.lng,
  address: `${i} Test St`,
  source: "manual",
  last_verified: "2026-09-01",
  box: {
    hostName: null,
    hostNote: null,
    mostNeeded: null,
    installedOn: null,
    removedOn: null,
    status: "stocked" as const,
    lastFilledAt: null,
    recentCheckins: [],
    latestPhoto: null,
    adopters: [],
  },
}));

const ALL_BOXES_BOUNDS = computeCategoryBounds(
  TEST_BOXES.map((b) => ({ lat: b.lat, lng: b.lng })),
);
const CLEAR_ALL_BOUNDS = computeCategoryBounds([
  ...allRealVenues,
  ...TEST_BOXES.map((b) => ({ lat: b.lat, lng: b.lng })),
]);
const EXPECTED_NEAREST_5_BOUNDS = nearestBoundsAround(
  TEST_POSITION,
  TEST_BOXES.map((b) => ({ lat: b.lat, lng: b.lng })),
  5,
);

function stubGeolocation(permission: "granted" | "prompt") {
  Object.defineProperty(navigator, "permissions", {
    value: { query: vi.fn().mockResolvedValue({ state: permission, onchange: null }) },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(navigator, "geolocation", {
    value: {
      getCurrentPosition: vi.fn(
        (success: (pos: { coords: { latitude: number; longitude: number } }) => void) => {
          success({ coords: { latitude: TEST_POSITION.lat, longitude: TEST_POSITION.lng } });
        },
      ),
    },
    configurable: true,
    writable: true,
  });
}

function fireBoxesMapReady() {
  const fakeMap = { fitBounds: vi.fn(), jumpTo: vi.fn(), flyTo: vi.fn() };
  act(() => {
    mockOnLoadHolder.current!({ target: fakeMap });
  });
  return fakeMap;
}

describe("#670 — Boxes bottom-nav button zooms to the visitor's nearest boxes", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.includes("/api/public/blessing-boxes")) {
          return Promise.resolve({ ok: true, json: async () => ({ boxes: TEST_BOXES }) });
        }
        return Promise.resolve({ ok: true, json: async () => ({ features: [] }) });
      }),
    );
  });

  test("location known (Near me already granted): Boxes-on fits the nearest-5 bounds, not all-boxes", async () => {
    stubGeolocation("granted");
    const user = userEvent.setup();
    await renderMapWrapper();
    const fakeMap = fireBoxesMapReady();

    await user.click(screen.getByTestId("nav-near-me"));
    fakeMap.fitBounds.mockClear();

    fireEvent.click(screen.getByTestId("nav-boxes"));

    await waitFor(() => expect(fakeMap.fitBounds).toHaveBeenCalledTimes(1));
    expect(fakeMap.fitBounds).toHaveBeenCalledWith(
      EXPECTED_NEAREST_5_BOUNDS,
      expect.objectContaining({ duration: 600 }),
    );
  });

  test("location unknown (permission never answered): Boxes-on fits ALL boxes, same as before #670", async () => {
    stubGeolocation("prompt");
    await renderMapWrapper();
    const fakeMap = fireBoxesMapReady();
    fakeMap.fitBounds.mockClear();

    fireEvent.click(screen.getByTestId("nav-boxes"));

    await waitFor(() => expect(fakeMap.fitBounds).toHaveBeenCalledTimes(1));
    expect(fakeMap.fitBounds).toHaveBeenCalledWith(
      ALL_BOXES_BOUNDS,
      expect.objectContaining({ duration: 600 }),
    );
  });

  test("location unknown: tapping Boxes never triggers the geolocation permission prompt", async () => {
    stubGeolocation("prompt");
    await renderMapWrapper();
    fireBoxesMapReady();

    const getCurrentPositionSpy = navigator.geolocation.getCurrentPosition as ReturnType<
      typeof vi.fn
    >;
    getCurrentPositionSpy.mockClear();

    fireEvent.click(screen.getByTestId("nav-boxes"));

    expect(getCurrentPositionSpy).not.toHaveBeenCalled();
  });

  test("Boxes off (after on) restores the all-venues fit", async () => {
    stubGeolocation("prompt");
    await renderMapWrapper();
    const fakeMap = fireBoxesMapReady();

    fireEvent.click(screen.getByTestId("nav-boxes"));
    await waitFor(() => expect(fakeMap.fitBounds).toHaveBeenCalledTimes(1));
    fakeMap.fitBounds.mockClear();

    fireEvent.click(screen.getByTestId("nav-boxes"));

    await waitFor(() => expect(fakeMap.fitBounds).toHaveBeenCalledTimes(1));
    expect(fakeMap.fitBounds).toHaveBeenCalledWith(
      CLEAR_ALL_BOUNDS,
      expect.objectContaining({ duration: 600 }),
    );
  });

  test("the /?boxes=1 hand-off (initialBoxesFilter) doesn't wait on geolocation — fits all boxes when position isn't resolved yet", async () => {
    stubGeolocation("granted");
    await renderMapWrapper({ initialBoxesFilter: true });
    const fakeMap = fireBoxesMapReady();

    await waitFor(() => expect(fakeMap.fitBounds).toHaveBeenCalledTimes(1));
    expect(fakeMap.fitBounds).toHaveBeenCalledWith(
      ALL_BOXES_BOUNDS,
      expect.objectContaining({ duration: 600 }),
    );
  });
});
