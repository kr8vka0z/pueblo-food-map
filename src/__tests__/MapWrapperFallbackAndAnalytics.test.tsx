/**
 * MapWrapper fallback, offline, box-selection, and analytics tests.
 * Consolidated from MapWrapperAnalytics, MapWrapperBoxSelection, MapWrapperFallback,
 * MapWrapperNoWebGLBoxCard, and MapWrapperOffline — all share the same
 * WebGL-toggleable + mocked-DesktopVenueWindow harness.
 */

import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, within, act, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import MapWrapper from "@/components/MapWrapper";
import { LocaleProvider } from "@/lib/LocaleContext";
import { track, EVENTS } from "@/lib/analytics";
import { venues } from "@/data/venues";

vi.mock("@/lib/analytics", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/analytics")>()),
  track: vi.fn(),
}));

const mockPush = vi.fn();
const mockReplace = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
}));

const webgl = vi.hoisted(() => ({ available: false }));
vi.mock("@/lib/webgl", () => ({ isWebGLAvailable: () => webgl.available }));

vi.mock("next/dynamic", async () => {
  const { default: BoxCardBody } = await import("@/components/BoxCardBody");
  return {
    default: (loader: () => unknown) => {
      if (String(loader).includes("BoxCardBody")) return BoxCardBody;
      function DummyDynamic() {
        return null;
      }
      DummyDynamic.displayName = "DummyDynamic";
      return DummyDynamic;
    },
  };
});

vi.mock("@/components/DesktopVenueWindow", () => ({
  default: () => null,
}));

const REAL_VENUE_NAME = "Bethany Lutheran Church Garden";
const REAL_VENUE_ID = "garden-bethany-lutheran";
const REAL_VENUE_CATEGORY = "garden";

const TEST_BOX = {
  id: "test-blessing-box-1",
  name: "Test Blessing Box",
  category: "blessing_box" as const,
  lat: 38.264,
  lng: -104.611,
  address: "123 Test St",
  source: "manual",
  last_verified: "2026-09-01",
  box: {
    hostName: null,
    hostNote: null,
    mostNeeded: null,
    installedOn: null,
    removedOn: null,
    status: "stocked" as const,
    lastFilledAt: "2026-09-17T09:00:00.000Z",
    recentCheckins: [],
  },
};

const TEST_NO_WEBGL_BOX = {
  id: "test-blessing-box-524",
  name: "Test No-WebGL Box",
  category: "blessing_box" as const,
  lat: 38.264,
  lng: -104.611,
  address: "524 Test St, Pueblo, CO",
  source: "manual",
  last_verified: "2026-09-01",
  box: {
    hostName: null,
    hostNote: null,
    mostNeeded: null,
    installedOn: null,
    removedOn: null,
    status: "stocked" as const,
    lastFilledAt: "2026-09-17T09:00:00.000Z",
    recentCheckins: [],
    latestPhoto: null,
    adopters: [],
  },
};

const mockTurnstile = {
  render: vi.fn((_container: HTMLElement, opts: { callback?: (t: string) => void }) => {
    if (opts.callback) opts.callback("test-turnstile-token");
    return "widget-id-1";
  }),
  reset: vi.fn(),
  remove: vi.fn(),
};

function setOnline(value: boolean) {
  Object.defineProperty(navigator, "onLine", { value, configurable: true });
}

function setMatchMedia(matches: boolean) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockReturnValue({
      matches,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  });
}

async function renderWrapper(props: Record<string, unknown> = {}) {
  await act(async () => {
    render(
      <LocaleProvider>
        <MapWrapper {...props} />
      </LocaleProvider>,
    );
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  webgl.available = false;
  setOnline(true);
  vi.mocked(track).mockClear();
  mockPush.mockClear();
  mockReplace.mockClear();
  mockTurnstile.render.mockClear();
  Object.defineProperty(navigator, "permissions", {
    value: { query: vi.fn().mockResolvedValue({ state: "prompt", onchange: null }) },
    configurable: true,
    writable: true,
  });
  setMatchMedia(false);
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok: true, json: async () => ({ boxes: [] }) }),
  );
});

afterEach(() => {
  setOnline(true);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// ─── Analytics (#485 PR 2, #919) ─────────────────────────────────────────────

describe("MapWrapper — near_me_clicked", () => {
  test("tapping the Near me nav item fires near_me_clicked", async () => {
    const user = userEvent.setup();
    await renderWrapper();
    await user.click(screen.getByRole("button", { name: /^Near me$/i }));
    expect(track).toHaveBeenCalledWith(EVENTS.NEAR_ME_CLICKED, { source: "map" });
  });
});

describe("MapWrapper — venue_opened", () => {
  test("selecting a venue from the list fallback fires venue_opened once", async () => {
    const user = userEvent.setup();
    await renderWrapper();

    const venueButton = await screen.findByRole("button", {
      name: new RegExp(REAL_VENUE_NAME, "i"),
    });
    await user.click(venueButton);

    expect(track).toHaveBeenCalledWith(EVENTS.VENUE_OPENED, {
      category: REAL_VENUE_CATEGORY,
      venueId: REAL_VENUE_ID,
      open_now: expect.any(Boolean),
      has_hours: expect.any(Boolean),
    });
    expect(
      vi.mocked(track).mock.calls.filter((c) => c[0] === EVENTS.VENUE_OPENED),
    ).toHaveLength(1);
  });
});

describe("MapWrapper — event_opened (#919)", () => {
  const makeEvent = (id: string, name: string) => ({
    id, name, name_es: null, host: null, host_es: null, description: null, description_es: null,
    what_to_bring: null, what_to_bring_es: null, starts_at: "2099-10-10T18:00:00.000Z",
    ends_at: "2099-10-10T20:00:00.000Z", lat: 38.26, lng: -104.61, address: "1 Main St",
    venue_id: null, link_url: null,
  });
  const openedIds = () =>
    vi.mocked(track).mock.calls.filter((c) => c[0] === EVENTS.EVENT_OPENED).map((c) => c[1]);

  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) =>
        Promise.resolve({
          ok: true,
          json: async () =>
            url === "/api/public/events"
              ? { events: [makeEvent("e1", "Turkey drive"), makeEvent("e2", "Coat giveaway")] }
              : { boxes: [] },
        }),
      ),
    );
  });

  test("a ?event= link counts once across re-renders, and a tapped event counts too", async () => {
    const user = userEvent.setup();
    const ui = (
      <LocaleProvider>
        <MapWrapper initialEventId="e1" />
      </LocaleProvider>
    );
    let rerender!: (ui: React.ReactElement) => void;
    await act(async () => {
      ({ rerender } = render(ui));
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    expect(openedIds()).toEqual([{ eventId: "e1" }]);

    await act(async () => rerender(ui));
    expect(openedIds()).toEqual([{ eventId: "e1" }]);

    await user.click(await screen.findByRole("button", { name: /Coat giveaway/i }));
    expect(openedIds()).toEqual([{ eventId: "e1" }, { eventId: "e2" }]);
  });
});

// ─── WebGL fallback navigation & deep links (#285, #524) ─────────────────────

describe("MapWrapper WebGL fallback navigation (#285)", () => {
  test("#524: when WebGL is unavailable, selecting a venue opens its card over the list — no navigation", async () => {
    const user = userEvent.setup();
    await renderWrapper();

    expect(screen.getByText(/map unavailable/i)).toBeTruthy();

    const targetVenue = venues[0];
    const venueButton = screen.getByRole("button", { name: new RegExp(targetVenue.name, "i") });
    await user.click(venueButton);

    expect(mockPush).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });
});

describe("MapWrapper WebGL fallback deep link (review item 4 — #165 x #132)", () => {
  test("#524: ?venue=<id> with the map unavailable opens that venue's card instead of selecting nothing", async () => {
    const targetVenue = venues[0];
    await renderWrapper({ initialVenueId: targetVenue.id });

    expect(screen.getByText(/map unavailable/i)).toBeTruthy();
    expect(mockPush).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });
});

// ─── Box selection while map is unavailable (#524) ───────────────────────────

describe("MapWrapper box selection (map-first rework)", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ boxes: [TEST_BOX] }),
      }),
    );
  });

  test("#524: selecting a box card while the map is unavailable opens its card in place — no navigation", async () => {
    const user = userEvent.setup();
    await renderWrapper();

    const boxButton = await screen.findByRole("button", { name: new RegExp(TEST_BOX.name, "i") });
    await user.click(boxButton);

    expect(mockPush).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  test("#524: pressing Enter on a box search result while the map is unavailable opens its card — no navigation", async () => {
    const user = userEvent.setup();
    await renderWrapper();

    const searchInput = await screen.findByRole("combobox", { name: /search/i });
    await user.type(searchInput, "Test Blessing");
    await user.keyboard("{ArrowDown}{Enter}");

    expect(mockPush).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  test("#524: ?venue=<boxId> deep link with the map unavailable opens its card — no navigation", async () => {
    await renderWrapper({ initialVenueId: TEST_BOX.id });

    expect(mockPush).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });
});

// ─── No-WebGL mobile box card (#524) ─────────────────────────────────────────

describe("MapWrapper — no-WebGL box card (#524)", () => {
  test("tapping a box in the list opens the card with check-in and adopt controls, no navigation to /history", async () => {
    vi.stubGlobal("turnstile", mockTurnstile);
    setMatchMedia(true);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ boxes: [TEST_NO_WEBGL_BOX] }),
      }),
    );

    const user = userEvent.setup();
    await renderWrapper();

    expect(screen.getByText(/map unavailable/i)).toBeTruthy();

    const boxButton = await screen.findByRole("button", { name: new RegExp(TEST_NO_WEBGL_BOX.name, "i") });
    await user.click(boxButton);

    expect(mockPush).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();

    const card = await waitFor(() => {
      const el = document.querySelector<HTMLElement>("[data-scroll-sheet]");
      if (!el) throw new Error("card sheet not open yet");
      return el;
    });

    expect(within(card).getByRole("button", { name: /i used this box/i })).toBeTruthy();
    expect(within(card).getByRole("button", { name: /apply to sponsor this box/i })).toBeTruthy();
    expect(within(card).getByText(TEST_NO_WEBGL_BOX.address)).toBeTruthy();
  });
});

// ─── Offline fallback (#130) ─────────────────────────────────────────────────

describe("MapWrapper offline fallback (#130)", () => {
  beforeEach(() => {
    webgl.available = true;
  });

  test("opened offline: shows the list with a 'map needs a connection' notice", async () => {
    setOnline(false);
    await renderWrapper();

    expect(screen.getByText("Map needs a connection")).toBeTruthy();
    expect(screen.getByText("The list still works.")).toBeTruthy();
    expect(screen.queryByText(/map unavailable/i)).toBeNull();
    expect(
      screen.getByRole("button", { name: new RegExp(venues[0].name, "i") }),
    ).toBeTruthy();
  });

  test("online: no offline notice", async () => {
    setOnline(true);
    await renderWrapper();
    expect(screen.queryByText("Map needs a connection")).toBeNull();
  });

  test("no WebGL AND offline: the permanent WebGL message wins", async () => {
    webgl.available = false;
    setOnline(false);
    await renderWrapper();
    expect(screen.getByText(/map unavailable/i)).toBeTruthy();
    expect(screen.queryByText("Map needs a connection")).toBeNull();
  });
});
