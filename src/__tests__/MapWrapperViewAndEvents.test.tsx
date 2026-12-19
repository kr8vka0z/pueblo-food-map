/**
 * MapWrapper view-switch, search popover, and special-event wiring tests
 * (#514, #516, #758, #761).
 * Consolidated from MapWrapperViewSwitch, MapWrapperSearchPopoverCloses,
 * MapWrapperEvents, and MapWrapperEventStrip — all share the same sentinel-Map
 * + available-WebGL harness.
 */

import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import MapWrapper from "@/components/MapWrapper";
import { LocaleProvider } from "@/lib/LocaleContext";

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
    events,
    selectedEventId,
    allUpcomingEvents,
    onSelectEvent,
    onMapReady,
    locale,
  }: {
    venues?: Array<{ id: string }>;
    selectedVenueId?: string | null;
    events?: Array<{ id: string }>;
    selectedEventId?: string | null;
    allUpcomingEvents?: boolean;
    onSelectEvent?: (id: string | null) => void;
    onMapReady?: (map: unknown) => void;
    locale?: string;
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
        "data-event-count": events?.length ?? 0,
        "data-selected-event-id": selectedEventId ?? "",
        "data-locale": locale ?? "",
        "data-all-upcoming": allUpcomingEvents ? "true" : "false",
      },
      React.createElement("button", { "data-testid": "pin-event", onClick: () => onSelectEvent?.("live") }),
      React.createElement("button", { "data-testid": "pin-event-other", onClick: () => onSelectEvent?.("other") }),
      React.createElement("button", { "data-testid": "map-deselect", onClick: () => onSelectEvent?.(null) }),
      React.createElement("button", { onClick: () => onSelectEvent?.("e2") }, "tap e2"),
    );
  }
  return { default: MapMock };
});

vi.mock("@/components/DesktopVenueWindow", () => ({
  default: () => null,
}));

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  window.localStorage.clear();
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
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function renderAndLoadMap(
  props: React.ComponentProps<typeof MapWrapper> = {},
  initialLocale?: "en" | "es",
) {
  let result!: ReturnType<typeof render>;
  await act(async () => {
    result = render(
      <LocaleProvider initialLocale={initialLocale}>
        <MapWrapper {...props} />
      </LocaleProvider>,
    );
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
  await act(async () => {
    window.dispatchEvent(new Event("pointerdown"));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
  return result;
}

function switchViewViaMenu(label: "List view" | "Map view") {
  fireEvent.click(screen.getByRole("button", { name: /^Menu$/i }));
  fireEvent.click(screen.getByRole("button", { name: label }));
}

// ─── View switch & bottom nav (#514, #516) ───────────────────────────────────

describe("MapWrapper — default view is map; the Menu line reaches the list", () => {
  test("map-canvas renders by default; List view switches to the list overlay", async () => {
    await renderAndLoadMap();
    expect(screen.getByTestId("map-canvas")).toBeTruthy();

    switchViewViaMenu("List view");
    expect(screen.getByText(/sorted by/i)).toBeTruthy();
  });
});

describe("MapWrapper — ViewSuggestion on an empty, focused search bar (#514)", () => {
  test('on the map, focusing the empty bar offers "See all places as a list" with a count', async () => {
    await renderAndLoadMap();
    fireEvent.focus(screen.getByRole("combobox"));
    const row = screen.getByRole("button", { name: /See all places as a list/i });
    expect(row.textContent).toMatch(/\d+ places/);
  });

  test("clicking it switches to list view and closes the popover", async () => {
    await renderAndLoadMap();
    fireEvent.focus(screen.getByRole("combobox"));
    fireEvent.click(screen.getByRole("button", { name: /See all places as a list/i }));
    expect(screen.getByText(/sorted by/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Back to the map/i })).toBeNull();
  });

  test("clicking a suggestion row blurs the input — search actually closes", async () => {
    await renderAndLoadMap();
    const input = screen.getByRole("combobox") as HTMLInputElement;
    act(() => input.focus());
    expect(document.activeElement).toBe(input);

    fireEvent.click(screen.getByRole("button", { name: /See all places as a list/i }));
    expect(document.activeElement).not.toBe(input);
  });

  test("real flow: tapping the (now-blurred) bar again after switching still offers the other direction", async () => {
    await renderAndLoadMap();
    const input = screen.getByRole("combobox") as HTMLInputElement;
    act(() => input.focus());
    fireEvent.click(screen.getByRole("button", { name: /See all places as a list/i }));
    expect(screen.getByText(/sorted by/i)).toBeTruthy();

    act(() => input.focus());
    expect(screen.getByRole("button", { name: /Back to the map/i })).toBeDefined();
  });

  test('on the list, focusing the empty bar offers "Back to the map"; clicking returns to the map', async () => {
    await renderAndLoadMap();
    switchViewViaMenu("List view");

    fireEvent.focus(screen.getByRole("combobox"));
    const row = screen.getByRole("button", { name: /Back to the map/i });
    expect(row).toBeDefined();

    fireEvent.click(row);
    expect(screen.getByTestId("map-canvas")).toBeTruthy();
  });

  test("the count honours an active category filter (#514 spec: 'honours active filters')", async () => {
    await renderAndLoadMap();
    const input = screen.getByRole("combobox");
    fireEvent.focus(input);
    const baseline = Number(
      screen.getByRole("button", { name: /See all places as a list/i }).textContent!.match(/(\d+) places/)![1],
    );

    fireEvent.click(screen.getByRole("button", { name: /^Filters$/i }));
    fireEvent.click(screen.getByRole("switch", { name: /Food Pantry/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Show \d+ places?$/i }));

    const filtered = Number(
      screen.getByRole("button", { name: /See all places as a list/i }).textContent!.match(/(\d+) places/)![1],
    );
    expect(filtered).toBeGreaterThan(0);
    expect(filtered).toBeLessThan(baseline);
  });
});

describe("MapWrapper — typed query's 'See all N matches as a list' row (#514, map only)", () => {
  test("appears while on the map, with the match count; clicking switches to list and keeps the query", async () => {
    const user = userEvent.setup();
    await renderAndLoadMap();
    const input = screen.getByRole("combobox");
    await user.type(input, "pantry");

    const row = screen.getByRole("button", { name: /See all \d+ matches as a list/i });
    fireEvent.click(row);

    expect(screen.getByText(/sorted by/i)).toBeTruthy();
    expect((screen.getByRole("combobox") as HTMLInputElement).value).toBe("pantry");
  });

  test("does not appear once already on the list — typing there already filters ListView live", async () => {
    const user = userEvent.setup();
    await renderAndLoadMap();
    switchViewViaMenu("List view");

    const input = screen.getByRole("combobox");
    await user.type(input, "pantry");

    expect(screen.queryByRole("button", { name: /matches as a list/i })).toBeNull();
    expect(screen.getAllByRole("option").length).toBeGreaterThan(0);
  });
});

describe("MapWrapper — keyboard a11y: Tab reaches the suggestion rows (fix, reviewer, PR #522)", () => {
  // Regression guard for PR #522: Tabbing out of the search input used to arm
  // handleSearchBlur's 150ms close timer AND handleSearchKeyDown force-closed
  // the popover synchronously on Tab, unmounting the row before focus could
  // land on it. Fixed by dropping the Tab force-close and checking
  // relatedTarget/containment on blur (searchAreaRef) instead of a blind timer.
  test("Tab from the empty search input lands on the ViewSuggestion row, which stays mounted", async () => {
    const user = userEvent.setup();
    await renderAndLoadMap();
    const input = screen.getByRole("combobox");
    await user.click(input);
    const row = screen.getByRole("button", { name: /See all places as a list/i });

    await user.tab();

    expect(document.activeElement).toBe(row);
    expect(screen.getByRole("button", { name: /See all places as a list/i })).toBe(row);
  });

  test("Tab from a typed query lands on the 'See all N matches' row, which stays mounted", async () => {
    const user = userEvent.setup();
    await renderAndLoadMap();
    const input = screen.getByRole("combobox");
    await user.click(input);
    await user.type(input, "pantry");
    const row = screen.getByRole("button", { name: /See all \d+ matches as a list/i });

    await user.tab();

    expect(document.activeElement).toBe(row);
    expect(screen.getByRole("button", { name: /See all \d+ matches as a list/i })).toBe(row);
  });

  test("Tab-ing past the ViewSuggestion row still closes the popover (relatedTarget/containment, not a blind timer)", async () => {
    const user = userEvent.setup();
    await renderAndLoadMap();
    const input = screen.getByRole("combobox");
    await user.click(input);
    await user.tab();
    await user.tab();

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: /See all places as a list/i })).toBeNull();
    });
  });
});

describe("MapWrapper — search query survives a view switch (#514)", () => {
  test("typed query is unchanged after switching to list and back to map", async () => {
    const user = userEvent.setup();
    await renderAndLoadMap();

    const input = screen.getByRole("combobox");
    await user.type(input, "pantry");
    expect((input as HTMLInputElement).value).toBe("pantry");

    switchViewViaMenu("List view");
    expect((screen.getByRole("combobox") as HTMLInputElement).value).toBe("pantry");

    switchViewViaMenu("Map view");
    expect((screen.getByRole("combobox") as HTMLInputElement).value).toBe("pantry");
  });
});

describe("MapWrapper — category filter survives a view switch (#514, rewired to FilterPanel by #513)", () => {
  test("an active category filter is still on (Filters button badge) after switching views", async () => {
    await renderAndLoadMap();

    fireEvent.click(screen.getByRole("button", { name: /^Filters$/i }));
    fireEvent.click(screen.getByRole("switch", { name: /Food Pantry/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Show \d+ places?$/i }));
    expect(screen.getByRole("button", { name: /^Filters, 1 on$/i })).toBeDefined();

    switchViewViaMenu("List view");
    expect(screen.getByRole("button", { name: /^Filters, 1 on$/i })).toBeDefined();

    switchViewViaMenu("Map view");
    expect(screen.getByRole("button", { name: /^Filters, 1 on$/i })).toBeDefined();
  });
});

describe("MapWrapper — bottom nav (docs/bottom-nav-spec.md)", () => {
  test("no nav item is current until its panel opens; then only that one is (§3.3)", async () => {
    await renderAndLoadMap();
    const nav = screen.getByRole("navigation");
    expect(nav.querySelectorAll("[aria-current]")).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: /^Saved$/i }));
    const current = nav.querySelectorAll("[aria-current]");
    expect(current).toHaveLength(1);
    expect(current[0].textContent).toBe("Saved");

    fireEvent.click(screen.getByRole("button", { name: /^Saved$/i }));
    expect(screen.queryByRole("menu")).toBeNull();
    expect(nav.querySelectorAll("[aria-current]")).toHaveLength(0);
  });

  test("Near me from list view returns to the map (§6)", async () => {
    await renderAndLoadMap();
    switchViewViaMenu("List view");
    expect(screen.getByText(/sorted by/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /^Near me$/i }));
    expect(screen.getByTestId("map-canvas")).toBeTruthy();
  });
});

describe("MapWrapper — Boxes bottom-nav shortcut (#516)", () => {
  test("tapping Boxes sets aria-pressed and lights up the Filters badge; tapping again clears both", async () => {
    await renderAndLoadMap();
    const boxesBtn = screen.getByTestId("nav-boxes");
    expect(boxesBtn.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("button", { name: /^Filters$/i })).toBeDefined();

    fireEvent.click(boxesBtn);
    expect(boxesBtn.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: /^Filters, 1 on$/i })).toBeDefined();

    fireEvent.click(boxesBtn);
    expect(boxesBtn.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("button", { name: /^Filters$/i })).toBeDefined();
  });

  test("two ways into one state: ticking Blessing Box in the Filters panel also lights up the bar item", async () => {
    await renderAndLoadMap();
    fireEvent.click(screen.getByRole("button", { name: /^Filters$/i }));
    fireEvent.click(screen.getByRole("switch", { name: /Blessing Box/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Show \d+ places?$/i }));

    expect(screen.getByTestId("nav-boxes").getAttribute("aria-pressed")).toBe("true");
  });

  test("Boxes doesn't disturb other active filters (e.g. Open now)", async () => {
    await renderAndLoadMap();
    fireEvent.click(screen.getByRole("button", { name: /^Filters$/i }));
    fireEvent.click(screen.getByRole("switch", { name: /^Open now$/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Show \d+ places?$/i }));

    fireEvent.click(screen.getByTestId("nav-boxes"));
    expect(screen.getByRole("button", { name: /^Filters, 2 on$/i })).toBeDefined();
  });
});

describe("MapWrapper — phone venue sheet hides the bottom chrome (§10)", () => {
  test("the nav steps aside while a venue sheet is open (§10)", async () => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
    });
    const { venues } = await import("@/data/venues");
    await act(async () => {
      render(
        <LocaleProvider>
          <MapWrapper initialVenueId={venues[0].id} />
        </LocaleProvider>,
      );
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.getByTestId("map-canvas").getAttribute("data-selected-venue-id")).toBe(venues[0].id);
    expect(document.querySelector("[data-bottom-nav]")).toBeNull();
  });
});

describe("MapWrapper — sponsor credit lives in the Menu, not on the map (Kyle, 2026-09-16)", () => {
  test("the map shows no sponsor link; Menu opens with one to pueblofoodproject.org", async () => {
    await renderAndLoadMap();
    expect(document.querySelector('a[href="https://pueblofoodproject.org/"]')).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Menu$/i }));
    const card = screen.getByTestId("menu-sponsor");
    expect(card.getAttribute("href")).toBe("https://pueblofoodproject.org/");
    expect(card.getAttribute("target")).toBe("_blank");
  });
});

// ─── Search popover dismissal & strip coordination ───────────────────────────

const MIN = 60_000;
const HOUR = 60 * MIN;
const NOW = Date.parse("2026-10-10T18:00:00.000Z"); // 12:00 in Pueblo

function ev(id: string, startMs: number, endMs: number) {
  return {
    id, name: `Event ${id}`, name_es: null, host: null, host_es: null, description: null,
    description_es: null, what_to_bring: null, what_to_bring_es: null,
    starts_at: new Date(startMs).toISOString(), ends_at: new Date(endMs).toISOString(),
    lat: 38.26, lng: -104.61, address: `${id} Main St`, venue_id: null, link_url: null,
  };
}

const LIVE = ev("live", NOW - HOUR, NOW + HOUR);
const FEED = [
  LIVE,
  ev("t1", NOW + 2 * HOUR, NOW + 3 * HOUR),
  ev("t2", NOW + 4 * HOUR, NOW + 5 * HOUR),
  ev("d3", NOW + 72 * HOUR, NOW + 73 * HOUR),
  ev("w3", NOW + 21 * 24 * HOUR, NOW + 21 * 24 * HOUR + HOUR),
];
const FAR_ONLY = [ev("far10", NOW + 10 * 24 * HOUR, NOW + 10 * 24 * HOUR + HOUR)];

function stubFeed(feed: () => Promise<unknown>) {
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) =>
      url === "/api/public/events" ? feed() : Promise.resolve({ ok: true, json: async () => ({ boxes: [] }) }),
    ),
  );
}
const feedOf = (events: unknown[]) => () => Promise.resolve({ ok: true, json: async () => ({ events }) });

const row = () => screen.queryByRole("button", { name: /See all places as a list/i });
const strip = () => screen.queryByTestId("event-strip");
const moreButton = () => screen.queryByTestId("event-strip-more");
const eventList = () => screen.queryByTestId("event-list");
const map = () => screen.getByTestId("map-canvas");
const openSearch = () => fireEvent.focus(screen.getByRole("combobox"));

describe("search popover closes on outside interaction", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    stubFeed(feedOf([LIVE]));
  });

  test("a press on the map closes it", async () => {
    await renderAndLoadMap();
    openSearch();
    expect(row()).not.toBeNull();
    fireEvent.pointerDown(screen.getByTestId("map-canvas"));
    expect(row()).toBeNull();
  });

  test("selecting an event while it is open closes it, with no press and focus never leaving the input", async () => {
    await renderAndLoadMap();
    openSearch();
    expect(row()).not.toBeNull();
    fireEvent.click(screen.getByTestId("pin-event"));
    expect(row()).toBeNull();
  });

  test("a press inside the popover does not close it before the row's click lands", async () => {
    await renderAndLoadMap();
    openSearch();
    fireEvent.pointerDown(row()!);
    expect(row()).not.toBeNull();
    fireEvent.click(row()!);
    expect(row()).toBeNull();
    expect(screen.getByText(/sorted by/i)).toBeTruthy();
  });

  test("with a card already open, focusing the search box opens it and it stays open; a different selection then closes it", async () => {
    await renderAndLoadMap();
    fireEvent.click(screen.getByTestId("pin-event"));
    openSearch();
    expect(row()).not.toBeNull();
    fireEvent.click(screen.getByTestId("pin-event-other"));
    expect(row()).toBeNull();
  });

  test("typing keeps it open", async () => {
    await renderAndLoadMap();
    openSearch();
    const box = screen.getByRole("combobox");
    fireEvent.pointerDown(box);
    fireEvent.change(box, { target: { value: "pantry" } });
    fireEvent.pointerDown(box);
    expect(screen.getAllByRole("option").length).toBeGreaterThan(0);
    fireEvent.pointerDown(screen.getByTestId("map-canvas"));
    expect(screen.queryAllByRole("option").length).toBe(0);
  });
});

describe("events strip while the search popover is open", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    stubFeed(feedOf([LIVE]));
  });

  test("hidden while it is open, back once it closes", async () => {
    await renderAndLoadMap();
    expect(strip()).not.toBeNull();
    openSearch();
    expect(strip()).toBeNull();
    fireEvent.pointerDown(screen.getByTestId("map-canvas"));
    expect(strip()).not.toBeNull();
  });

  test("open search, pick a pin: popover closes and the strip stays hidden until the card closes", async () => {
    await renderAndLoadMap();
    openSearch();
    fireEvent.click(screen.getByTestId("pin-event"));
    expect(row()).toBeNull();
    expect(strip()).toBeNull();
    fireEvent.click(screen.getByTestId("map-deselect"));
    expect(strip()).not.toBeNull();
  });
});

// ─── Special events wiring (#758) ────────────────────────────────────────────

describe("MapWrapper special events (#758)", () => {
  const EVENT = {
    id: "e1", name: "Turkey drive", name_es: null, host: null, host_es: null, description: null,
    description_es: null, what_to_bring: null, what_to_bring_es: null,
    starts_at: "2026-10-10T18:00:00.000Z", ends_at: "2026-10-10T20:00:00.000Z",
    lat: 38.26, lng: -104.61, address: "1 Main St", venue_id: null, link_url: null,
  };

  test("the feed is fetched on load and handed to the map", async () => {
    stubFeed(async () => ({ ok: true, json: async () => ({ events: [EVENT] }) }));
    await renderAndLoadMap({ initialEventId: "e1" });
    expect(screen.getByTestId("map-canvas")).toHaveAttribute("data-event-count", "1");
  });

  test("the visitor's language reaches the map, so pin labels are Spanish on /es", async () => {
    stubFeed(async () => ({ ok: true, json: async () => ({ events: [EVENT] }) }));
    await renderAndLoadMap({ initialEventId: "e1" }, "es");
    expect(screen.getByTestId("map-canvas")).toHaveAttribute("data-locale", "es");
  });

  test("a failed feed hands the map no events and raises no error", async () => {
    stubFeed(() => Promise.reject(new Error("offline")));
    await renderAndLoadMap({ initialEventId: "e1" });
    expect(screen.getByTestId("map-canvas")).toHaveAttribute("data-event-count", "0");
  });

  test("a shared ?event= link starts selected and stays in the address bar", async () => {
    window.history.replaceState(null, "", "/?event=e1");
    stubFeed(async () => ({ ok: true, json: async () => ({ events: [EVENT] }) }));
    await renderAndLoadMap({ initialEventId: "e1" });
    expect(screen.getByTestId("map-canvas")).toHaveAttribute("data-selected-event-id", "e1");
    expect(window.location.search).toBe("?event=e1");
  });

  test("tapping a pin sets ?event=, deselecting clears it", async () => {
    stubFeed(async () => ({ ok: true, json: async () => ({ events: [EVENT] }) }));
    await renderAndLoadMap({ initialEventId: "e1" });

    fireEvent.click(screen.getByText("tap e2"));
    expect(screen.getByTestId("map-canvas")).toHaveAttribute("data-selected-event-id", "e2");
    expect(window.location.search).toBe("?event=e2");

    fireEvent.click(screen.getByTestId("map-deselect"));
    expect(screen.getByTestId("map-canvas")).toHaveAttribute("data-selected-event-id", "");
    expect(window.location.search).toBe("");
  });
});

// ─── Event strip, Events filter, and events list (#761) ──────────────────────

async function openFilters() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /^Filters/ }));
  });
}
const eventsSwitch = () => screen.queryByTestId("filter-events-switch");
async function closeFilters() {
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Close filters" })); });
}
async function toList() {
  await act(async () => { fireEvent.click(moreButton()!); });
}

describe("no events: nothing new on screen", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });

  test.each([
    ["an empty feed", feedOf([])],
    ["a failed feed", () => Promise.reject(new Error("offline"))],
    ["a non-OK feed", () => Promise.resolve({ ok: false, json: async () => ({}) })],
  ])("%s shows no strip, no Events filter row and no events section", async (_name, feed) => {
    stubFeed(feed);
    await renderAndLoadMap();
    expect(strip()).toBeNull();
    await openFilters();
    expect(eventsSwitch()).toBeNull();
    expect(eventList()).toBeNull();
    expect(screen.queryByTestId("events-empty")).toBeNull();
    expect(screen.queryByTestId("events-empty-notice")).toBeNull();
  });
});

describe("the strip", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });

  test("opens the event like a pin tap, 'and 2 more' opens the list, and it steps aside while a card is open", async () => {
    stubFeed(feedOf(FEED));
    await renderAndLoadMap();
    expect(strip()).not.toBeNull();
    expect(moreButton()).not.toBeNull();

    fireEvent.click(screen.getByTestId("event-strip-open"));
    expect(map()).toHaveAttribute("data-selected-event-id", "live");
    expect(window.location.search).toBe("?event=live");
    expect(strip()).toBeNull();

    fireEvent.click(screen.getByTestId("map-deselect"));
    expect(map()).toHaveAttribute("data-selected-event-id", "");
    expect(strip()).not.toBeNull();

    await toList();
    expect(eventList()).not.toBeNull();
    expect(strip()).toBeNull();
  });

  test("it is gone for a feed with only far-out events (nothing today)", async () => {
    stubFeed(feedOf([FEED[3]!, FEED[4]!]));
    await renderAndLoadMap();
    expect(strip()).toBeNull();
  });
});

describe("the Events filter and the list", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });

  test("does not inject the events section into the pre-load ListView placeholder before the map loads (#974)", async () => {
    stubFeed(feedOf(FEED));
    await act(async () => {
      render(
        <LocaleProvider>
          <MapWrapper holdMapLoad={true} />
        </LocaleProvider>,
      );
      await new Promise<void>((r) => setTimeout(r, 0));
    });

    expect(screen.queryByTestId("map-canvas")).toBeNull();
    expect(screen.getByText(/sorted by/i)).toBeInTheDocument();
    expect(eventList()).toBeNull();

    await act(async () => {
      window.dispatchEvent(new Event("pointerdown"));
      await new Promise<void>((r) => setTimeout(r, 0));
    });
    expect(map()).toBeInTheDocument();
    await toList();
    expect(eventList()).not.toBeNull();
  });

  test("lists events above places, going-on-now first then soonest, including the one three weeks out", async () => {
    stubFeed(feedOf(FEED));
    await renderAndLoadMap();
    await toList();

    const rowIds = Array.from(document.querySelectorAll("[data-testid^='event-row-']")).map((n) =>
      n.getAttribute("data-testid")!.replace("event-row-", ""),
    );
    expect(rowIds).toEqual(["live", "t1", "t2", "d3", "w3"]);

    const firstPlace = document.querySelector("ul li:not(:has([data-testid^='event-row-']))");
    expect(firstPlace).not.toBeNull();
    expect(eventList()!.compareDocumentPosition(firstPlace!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test("an event row opens that event's card over the map", async () => {
    stubFeed(feedOf(FEED));
    await renderAndLoadMap();
    await toList();
    await act(async () => { fireEvent.click(screen.getByTestId("event-row-w3")); });
    expect(map()).toHaveAttribute("data-selected-event-id", "w3");
  });

  test("the Events filter hides every place and box, pins every upcoming event, and turns off again", async () => {
    stubFeed(feedOf(FEED));
    await renderAndLoadMap();
    const placesBefore = Number(map().getAttribute("data-venue-count"));
    expect(placesBefore).toBeGreaterThan(0);
    expect(map()).toHaveAttribute("data-all-upcoming", "false");

    await openFilters();
    fireEvent.click(eventsSwitch()!);
    expect(map()).toHaveAttribute("data-venue-count", "0");
    expect(map()).toHaveAttribute("data-event-count", String(FEED.length));
    expect(map()).toHaveAttribute("data-all-upcoming", "true");

    fireEvent.click(eventsSwitch()!);
    expect(Number(map().getAttribute("data-venue-count"))).toBe(placesBefore);
    expect(map()).toHaveAttribute("data-all-upcoming", "false");
  });

  test("with the filter on the list shows only events, and says so once the last one has ended", async () => {
    stubFeed(feedOf([FEED[0]!, FEED[1]!]));
    await renderAndLoadMap();
    await openFilters();
    fireEvent.click(eventsSwitch()!);
    await closeFilters();
    await toList();

    expect(document.querySelectorAll("[data-testid^='event-row-']")).toHaveLength(2);
    expect(screen.queryByTestId("events-empty")).toBeNull();

    await act(async () => {
      vi.setSystemTime(NOW + 4 * HOUR);
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(screen.getByTestId("events-empty")).toBeInTheDocument();
  });
});

describe("Events filter on, nothing to show on the map", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });

  test("the map says so with a way out; the button turns the filter off", async () => {
    stubFeed(feedOf([FEED[0]!]));
    await renderAndLoadMap();
    await openFilters();
    fireEvent.click(eventsSwitch()!);
    await closeFilters();
    expect(screen.queryByTestId("events-empty-notice")).toBeNull();

    await act(async () => {
      vi.setSystemTime(NOW + 2 * HOUR);
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(screen.getByTestId("events-empty-notice")).toBeInTheDocument();
    expect(map()).toHaveAttribute("data-venue-count", "0");

    await act(async () => { fireEvent.click(screen.getByTestId("events-empty-show-places")); });
    expect(screen.queryByTestId("events-empty-notice")).toBeNull();
    expect(Number(map().getAttribute("data-venue-count"))).toBeGreaterThan(0);
  });

  test("a far-out event alone is enough: no notice, and the map is told to pin it", async () => {
    stubFeed(feedOf(FAR_ONLY));
    await renderAndLoadMap();
    await openFilters();
    fireEvent.click(eventsSwitch()!);
    await closeFilters();
    expect(screen.queryByTestId("events-empty-notice")).toBeNull();
    expect(map()).toHaveAttribute("data-all-upcoming", "true");
    expect(map()).toHaveAttribute("data-event-count", "1");
  });
});
