/**
 * BottomSheet tests — closing transition, Escape/PhotoViewer guard, event card,
 * forceExpanded/inert, box card focus/grab-bar, route strip, and box walk wiring.
 * Snap/detent layout geometry tests live in BottomSheet.snap.test.tsx.
 */

import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import BottomSheet from "@/components/BottomSheet";
import type { Venue } from "@/types/venue";
import type { PublicBlessingBox } from "@/lib/blessingBoxes";
import type { PublicEventDetail } from "@/lib/events";
import { waitForBoxCard } from "@/lib/testing/waitForBoxCard.testutil";
import { makeWalk } from "@/__tests__/helpers/walkTestHelpers";

beforeAll(() => {
  if (!Element.prototype.setPointerCapture) Element.prototype.setPointerCapture = vi.fn();
  if (!Element.prototype.releasePointerCapture) Element.prototype.releasePointerCapture = vi.fn();
  if (!Element.prototype.hasPointerCapture) Element.prototype.hasPointerCapture = vi.fn().mockReturnValue(false);
});

const mockTurnstile = {
  render: vi.fn((_container: HTMLElement, opts: { callback?: (t: string) => void }) => {
    if (opts.callback) opts.callback("test-turnstile-token");
    return "widget-id-1";
  }),
  reset: vi.fn(),
  remove: vi.fn(),
};

function makeVenue(overrides: Partial<Venue> = {}): Venue & { distanceMiles?: number } {
  return {
    id: "test-venue-509",
    name: "Pueblo Test Pantry",
    category: "pantry",
    lat: 38.2544,
    lng: -104.6091,
    address: "123 Main St, Pueblo, CO 81003",
    source: "test",
    last_verified: "2026-01-01",
    ...overrides,
  };
}

function makeBoxVenue(overrides: Partial<Venue> = {}): Venue & { distanceMiles?: number } {
  return {
    id: "test-box-1",
    name: "Test Blessing Box",
    category: "blessing_box",
    lat: 38.27,
    lng: -104.61,
    address: "123 Test St, Pueblo, CO",
    source: "manual",
    last_verified: "2026-09-01T00:00:00.000Z",
    ...overrides,
  };
}

function makeBox(overrides: Partial<PublicBlessingBox["box"]> = {}): PublicBlessingBox {
  return {
    id: "test-box-1",
    name: "Test Blessing Box",
    category: "blessing_box",
    lat: 38.27,
    lng: -104.61,
    address: "123 Test St, Pueblo, CO",
    source: "manual",
    last_verified: "2026-09-01T00:00:00.000Z",
    box: {
      hostName: null,
      hostNote: null,
      mostNeeded: null,
      installedOn: "2026-01-01",
      removedOn: null,
      status: "stocked",
      lastFilledAt: "2026-09-17T09:00:00.000Z",
      recentCheckins: [],
      latestPhoto: null,
      adopters: [],
      ...overrides,
    },
  };
}

describe("BottomSheet closing", () => {
  test("keeps the last card (inert) while the sheet slides closed, then drops it", () => {
    vi.useFakeTimers();
    try {
      const venue = makeVenue({
        id: "v1",
        hours_weekly: { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] },
      });
      const view = render(<BottomSheet venue={venue} onClose={() => {}} />);
      expect(screen.getByRole("heading", { name: "Pueblo Test Pantry" })).toBeTruthy();

      view.rerender(<BottomSheet venue={null} onClose={() => {}} />);

      expect(screen.getByText("Pueblo Test Pantry", { selector: "h2, h2 *" })).toBeTruthy();
      expect(document.querySelector("[data-scroll-sheet]")!.hasAttribute("inert")).toBe(true);

      act(() => vi.advanceTimersByTime(700));

      expect(screen.queryByText("Pueblo Test Pantry")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("BottomSheet — Escape closes only the open PhotoViewer, not the sheet", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
    mockTurnstile.render.mockClear();
    vi.stubGlobal("turnstile", mockTurnstile);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const photoBox = () => makeBox({ latestPhoto: { id: 42, createdAt: "2026-09-17T09:00:00.000Z" } });

  test("photo open + Escape: sheet's onClose NOT called, photo closes", async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<BottomSheet venue={makeBoxVenue()} box={photoBox()} onClose={onClose} locale="en" />);
    await waitForBoxCard();

    await user.click(screen.getByRole("button", { name: "View photo full size" }));
    const photoDialog = screen.getByRole("dialog", { name: /photo of test blessing box/i }) as HTMLDialogElement;
    expect(photoDialog.open).toBe(true);

    await user.keyboard("{Escape}");

    await waitFor(() => expect(photoDialog.open).toBe(false));
    expect(onClose).not.toHaveBeenCalled();
  });

  test("regression: with no photo open, Escape still closes the sheet as before", async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<BottomSheet venue={makeBoxVenue()} box={photoBox()} onClose={onClose} locale="en" />);
    await waitForBoxCard();
    screen.getByRole("button", { name: "View photo full size" }).focus();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});

describe("BottomSheet with an event", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const NOW = Date.now();
  const event: PublicEventDetail = {
    id: "evt-1",
    name: "Turkey drive",
    name_es: null,
    host: "Pueblo Food Project",
    host_es: null,
    description: "Free turkeys",
    description_es: null,
    what_to_bring: null,
    what_to_bring_es: null,
    starts_at: new Date(NOW + 2 * 3_600_000).toISOString(),
    ends_at: new Date(NOW + 6 * 3_600_000).toISOString(),
    lat: 38.25,
    lng: -104.6,
    address: "1 Main St, Pueblo, CO",
    venue_id: null,
    link_url: null,
    status: "published",
    cancel_note: null,
    cancel_note_es: null,
  };

  function Pin() {
    return (
      <button type="button" className="pfm-event-pin" aria-pressed="true">
        pin
      </button>
    );
  }

  test("opens on the card: badge, name and Get directions are there; focus lands in it", async () => {
    render(
      <>
        <Pin />
        <BottomSheet venue={null} event={event} onClose={vi.fn()} locale="en" />
      </>,
    );

    await screen.findByTestId("event-badge");
    expect(screen.getByRole("link", { name: /Get directions/i })).toBeTruthy();
    const heading = document.getElementById("event-card-title-evt-1");
    expect(heading?.tagName).toBe("H2");
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  test("Escape closes it, and the close button closes it", async () => {
    const onClose = vi.fn();
    render(<BottomSheet venue={null} event={event} onClose={onClose} locale="en" />);
    await screen.findByTestId("event-badge");

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));

    await userEvent.click(screen.getByRole("button", { name: /Close event details/i }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  test("closing returns focus to the pin that opened it", async () => {
    const view = render(
      <>
        <Pin />
        <BottomSheet venue={null} event={null} onClose={vi.fn()} locale="en" />
      </>,
    );
    const pin = document.querySelector<HTMLElement>(".pfm-event-pin")!;
    pin.focus();

    view.rerender(
      <>
        <Pin />
        <BottomSheet venue={null} event={event} onClose={vi.fn()} locale="en" />
      </>,
    );
    await screen.findByTestId("event-badge");
    await waitFor(() => expect(document.activeElement).toBe(document.getElementById("event-card-title-evt-1")));

    view.rerender(
      <>
        <Pin />
        <BottomSheet venue={null} event={null} onClose={vi.fn()} locale="en" />
      </>,
    );

    await waitFor(() => expect(document.activeElement).toBe(pin));
  });
});

describe("BottomSheet forceExpanded", () => {
  const venue = makeVenue({ id: "test-venue-force" });
  const grabBar = () => document.querySelector<HTMLButtonElement>("button[aria-controls][aria-expanded]")!;

  test("true expands the card (and reports it), false folds it back", () => {
    const onExpandedChange = vi.fn();
    const { rerender } = render(
      <BottomSheet venue={venue} onClose={() => {}} onExpandedChange={onExpandedChange} forceExpanded />,
    );
    expect(grabBar().getAttribute("aria-expanded")).toBe("true");
    expect(onExpandedChange).toHaveBeenLastCalledWith(true);
    rerender(<BottomSheet venue={venue} onClose={() => {}} onExpandedChange={onExpandedChange} forceExpanded={false} />);
    expect(grabBar().getAttribute("aria-expanded")).toBe("false");
  });

  test("undefined is a no-op: the card stays as the grab bar left it", () => {
    const onExpandedChange = vi.fn();
    const { rerender } = render(<BottomSheet venue={venue} onClose={() => {}} onExpandedChange={onExpandedChange} />);
    expect(grabBar().getAttribute("aria-expanded")).toBe("false");
    expect(onExpandedChange).not.toHaveBeenCalled();

    fireEvent.click(grabBar());
    expect(grabBar().getAttribute("aria-expanded")).toBe("true");
    rerender(<BottomSheet venue={venue} onClose={() => {}} onExpandedChange={onExpandedChange} />);
    expect(grabBar().getAttribute("aria-expanded")).toBe("true");
  });

  test("inert reaches the card container", () => {
    render(<BottomSheet venue={venue} onClose={() => {}} inert />);
    expect(document.querySelector("[data-scroll-sheet]")!.hasAttribute("inert")).toBe(true);
  });
});

describe("BottomSheet box card focus", () => {
  const boxVenue = makeBoxVenue({ id: "box-1", name: "Elm Street Blessing Box", address: "300 Example Ln, Pueblo, CO 81001" });
  const box = { ...makeBox({ mostNeeded: "Canned food" }), id: "box-1", name: "Elm Street Blessing Box", address: "300 Example Ln, Pueblo, CO 81001" };

  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
    vi.stubGlobal("turnstile", { render: vi.fn(() => "widget-id-1"), reset: vi.fn(), remove: vi.fn() });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function Page({ boxVenueShown, boxRecord }: { boxVenueShown: boolean; boxRecord: PublicBlessingBox | null }) {
    return (
      <>
        <button type="button" data-testid="pin">
          pin
        </button>
        <button type="button" data-testid="search">
          search
        </button>
        <BottomSheet venue={boxVenueShown ? boxVenue : null} box={boxRecord} onClose={() => {}} />
      </>
    );
  }

  const sheetName = () => document.querySelector<HTMLElement>("[data-scroll-sheet] h2");

  test("a box that loads after opening still gets focus on its name, and closing returns it to the pin", async () => {
    const view = render(<Page boxVenueShown={false} boxRecord={null} />);
    const pin = document.querySelector<HTMLElement>("[data-testid=pin]")!;
    pin.focus();

    view.rerender(<Page boxVenueShown boxRecord={null} />);
    expect(sheetName()).toBeNull();

    view.rerender(<Page boxVenueShown boxRecord={box} />);
    await waitForBoxCard();
    await waitFor(() => expect(document.activeElement).toBe(sheetName()));

    view.rerender(<Page boxVenueShown={false} boxRecord={null} />);
    await waitFor(() => expect(document.activeElement).toBe(pin));
  });

  test("a control the person moved to while the box loaded keeps focus", async () => {
    const view = render(<Page boxVenueShown={false} boxRecord={null} />);
    document.querySelector<HTMLElement>("[data-testid=pin]")!.focus();
    view.rerender(<Page boxVenueShown boxRecord={null} />);

    const search = document.querySelector<HTMLElement>("[data-testid=search]")!;
    search.focus();
    view.rerender(<Page boxVenueShown boxRecord={box} />);
    await waitForBoxCard();
    expect(sheetName()).not.toBeNull();
    await new Promise((r) => setTimeout(r, 20));
    expect(document.activeElement).toBe(search);
  });
});

describe("BottomSheet box card grab bar", () => {
  const boxVenue = makeBoxVenue({ id: "box-1", name: "Elm Street Blessing Box", address: "300 Example Ln, Pueblo, CO 81001" });
  const box = {
    ...makeBox({ mostNeeded: "Canned food, Diapers" }),
    id: "box-1",
    name: "Elm Street Blessing Box",
    address: "300 Example Ln, Pueblo, CO 81001",
  };

  function rectOf(el: HTMLElement): { top: number; bottom: number } {
    if (el.hasAttribute("data-scroll-sheet")) return { top: 100, bottom: 740 };
    if (el.hasAttribute("data-sheet")) return { top: 100, bottom: 800 };
    if (el.id === "bottomsheet-detail") return { top: 650, bottom: 650 };
    return { top: 0, bottom: 0 };
  }

  class FakeResizeObserver {
    constructor(private cb: ResizeObserverCallback) {}
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
    vi.stubGlobal("turnstile", { render: vi.fn(() => "widget-id-1"), reset: vi.fn(), remove: vi.fn() });
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const r = rectOf(this);
      return { top: r.top, bottom: r.bottom, height: r.bottom - r.top } as DOMRect;
    });
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute("data-scroll-sheet") ? 640 : 0;
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  test("a box card whose first view fills the sheet still draws the grab bar", async () => {
    render(<BottomSheet venue={boxVenue} box={box} onClose={() => {}} />);
    await waitForBoxCard();

    expect(document.querySelectorAll("[data-snap]").length).toBe(2);
    const bar = document.querySelector<HTMLButtonElement>("[data-bottom-sheet] button[aria-controls='bottomsheet-detail']");
    expect(bar).not.toBeNull();
    expect(bar!.disabled).toBe(true);
    expect(bar!.className).toContain("pointer-events-none");
    for (let el: HTMLElement | null = bar; el && !el.hasAttribute("data-bottom-sheet"); el = el.parentElement) {
      expect(el.className).not.toMatch(/\b(invisible|hidden|sr-only|opacity-0)\b/);
    }
    expect(bar!.querySelector("span")!.className).toContain("bg-[var(--color-bone-300)]");
  });
});

describe("BottomSheet — route strip mechanics (#509/#976)", () => {
  test("no route active: renders native scroll sheet and no strip", () => {
    render(<BottomSheet venue={makeVenue()} onClose={() => {}} />);
    expect(document.querySelector("[data-scroll-sheet]")).not.toBeNull();
    expect(document.querySelector("[data-route-strip-sheet]")).toBeNull();
    expect(screen.queryByTestId("route-strip")).toBeNull();
  });

  test("renders the fixed bottom route strip anchored with data-bottom-sheet, not ScrollSheet", () => {
    render(
      <BottomSheet
        venue={makeVenue()}
        onClose={() => {}}
        walk={makeWalk({ onWalk: vi.fn(), isActive: true, info: { distance: "0.4", duration: "8 min" }, onClear: vi.fn() })}
      />,
    );
    const stripSheet = document.querySelector("[data-route-strip-sheet]");
    expect(stripSheet).not.toBeNull();
    expect(stripSheet?.hasAttribute("data-bottom-sheet")).toBe(true);
    expect(document.querySelector("[data-scroll-sheet]")).toBeNull();
    expect(screen.getByTestId("route-strip")).toBeDefined();
    expect(screen.getByText("Pueblo Test Pantry")).toBeDefined();
    expect(screen.queryByTestId("walking-route-info")).toBeNull();
  });

  test("'Show card' reveals the full card in ScrollSheet with its active-route readout", async () => {
    const user = userEvent.setup();
    render(
      <BottomSheet
        venue={makeVenue()}
        onClose={() => {}}
        walk={makeWalk({ onWalk: vi.fn(), isActive: true, info: { distance: "0.4", duration: "8 min" }, onClear: vi.fn() })}
      />,
    );
    await user.click(screen.getByTestId("route-strip-show-card"));
    expect(document.querySelector("[data-scroll-sheet]")).not.toBeNull();
    expect(document.querySelector("[data-route-strip-sheet]")).toBeNull();
    expect(screen.queryByTestId("route-strip")).toBeNull();
    expect(screen.getByTestId("walking-route-info")).toBeDefined();
  });

  test("swiping the revealed route card closed returns to the route strip without closing or clearing", () => {
    vi.useFakeTimers();
    try {
      const onClose = vi.fn();
      const onClear = vi.fn();
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
        if (this.hasAttribute("data-scroll-sheet")) return { top: 100, bottom: 740, height: 640 } as DOMRect;
        if (this.hasAttribute("data-sheet")) return { top: 100, bottom: 1160, height: 1060 } as DOMRect;
        if (this.id === "bottomsheet-detail") return { top: 400, bottom: 400, height: 0 } as DOMRect;
        return { top: 0, bottom: 0, height: 0 } as DOMRect;
      });
      vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) {
        return this.hasAttribute("data-scroll-sheet") ? 640 : 0;
      });

      render(
        <BottomSheet
          venue={makeVenue()}
          onClose={onClose}
          walk={makeWalk({ onWalk: vi.fn(), isActive: true, info: { distance: "0.4", duration: "8 min" }, onClear })}
        />,
      );

      fireEvent.click(screen.getByTestId("route-strip-show-card"));
      const track = document.querySelector<HTMLElement>("[data-scroll-sheet]")!;
      expect(track).not.toBeNull();
      expect(screen.getByTestId("walking-route-info")).toBeDefined();

      let top = 0;
      Object.defineProperty(track, "scrollTop", { get: () => top, set: (v: number) => (top = v), configurable: true });
      track.scrollTo = vi.fn() as unknown as typeof track.scrollTo;

      top = 364;
      fireEvent.scroll(track);
      act(() => vi.advanceTimersByTime(200));

      fireEvent.touchStart(track);
      top = 200;
      fireEvent.scroll(track);
      fireEvent.touchEnd(track);
      top = 0;
      fireEvent.scroll(track);
      act(() => vi.advanceTimersByTime(200));

      expect(screen.getByTestId("route-strip")).toBeDefined();
      expect(document.querySelector("[data-route-strip-sheet]")).not.toBeNull();
      expect(document.querySelector("[data-scroll-sheet]")).toBeNull();
      expect(onClose).not.toHaveBeenCalled();
      expect(onClear).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });

  test("Escape while the full card is revealed collapses to the strip instead of closing", async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <BottomSheet
        venue={makeVenue()}
        onClose={onClose}
        walk={makeWalk({ onWalk: vi.fn(), isActive: true, info: { distance: "0.4", duration: "8 min" }, onClear: vi.fn() })}
      />,
    );
    await user.click(screen.getByTestId("route-strip-show-card"));
    expect(screen.getByTestId("walking-route-info")).toBeDefined();

    fireEvent.keyDown(document, { key: "Escape" });

    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId("route-strip")).toBeDefined();
    expect(document.querySelector("[data-route-strip-sheet]")).not.toBeNull();
  });

  test("Escape while the strip is already showing does not close the route", () => {
    const onClose = vi.fn();
    render(
      <BottomSheet
        venue={makeVenue()}
        onClose={onClose}
        walk={makeWalk({ onWalk: vi.fn(), isActive: true, info: { distance: "0.4", duration: "8 min" }, onClear: vi.fn() })}
      />,
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId("route-strip")).toBeDefined();
  });

  test("Clear route on the strip calls onClearWalkRoute", async () => {
    const user = userEvent.setup();
    const onClearWalkRoute = vi.fn();
    render(
      <BottomSheet
        venue={makeVenue()}
        onClose={() => {}}
        walk={makeWalk({ onWalk: vi.fn(), isActive: true, info: { distance: "0.4", duration: "8 min" }, onClear: onClearWalkRoute })}
      />,
    );
    await user.click(screen.getByTestId("route-strip-clear"));
    expect(onClearWalkRoute).toHaveBeenCalledTimes(1);
  });

  test("× on the revealed full card still calls onClose (unchanged)", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <BottomSheet
        venue={makeVenue()}
        onClose={onClose}
        walk={makeWalk({ onWalk: vi.fn(), isActive: true, info: { distance: "0.4", duration: "8 min" }, onClear: vi.fn() })}
      />,
    );
    await user.click(screen.getByTestId("route-strip-show-card"));
    await user.click(screen.getByRole("button", { name: /close/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("BottomSheet — forwards walk props into BoxCardBody", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
    mockTurnstile.render.mockClear();
    vi.stubGlobal("turnstile", mockTurnstile);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("tapping the address calls onWalkRoute with the box (a PublicBlessingBox, itself a Venue)", async () => {
    const user = userEvent.setup();
    const onWalkRoute = vi.fn();
    const box = makeBox();
    render(
      <BottomSheet venue={makeBoxVenue()} box={box} onClose={() => {}} walk={makeWalk({ onWalk: onWalkRoute })} />,
    );
    await waitForBoxCard();
    await user.click(screen.getByText("123 Test St, Pueblo, CO"));
    expect(onWalkRoute).toHaveBeenCalledTimes(1);
    expect(onWalkRoute).toHaveBeenCalledWith(box);
  });

  test("no onWalkRoute prop -> address stays a plain link (unchanged pre-restore behavior)", async () => {
    render(<BottomSheet venue={makeBoxVenue()} box={makeBox()} onClose={() => {}} />);
    await waitForBoxCard();
    const trigger = screen.getByText("123 Test St, Pueblo, CO");
    expect(trigger.tagName).toBe("A");
  });

  test("isWalkRouteActive + walkRouteInfo render the route strip, not the full box card", () => {
    render(
      <BottomSheet
        venue={makeBoxVenue()}
        box={makeBox()}
        onClose={() => {}}
        walk={makeWalk({ onWalk: vi.fn(), isActive: true, info: { distance: "0.4", duration: "8 min" } })}
      />,
    );
    expect(screen.getByTestId("route-strip")).toBeDefined();
    expect(screen.getByText("Test Blessing Box")).toBeDefined();
    expect(screen.getByTestId("route-strip-info").textContent).toMatch(/0\.4/);
    expect(screen.queryByTestId("walking-route-info")).toBeNull();
  });

  test("'Show card' restores the full box card with the active-route readout", async () => {
    const user = userEvent.setup();
    render(
      <BottomSheet
        venue={makeBoxVenue()}
        box={makeBox()}
        onClose={() => {}}
        walk={makeWalk({ onWalk: vi.fn(), isActive: true, info: { distance: "0.4", duration: "8 min" } })}
      />,
    );
    await user.click(screen.getByTestId("route-strip-show-card"));
    await waitForBoxCard();
    expect(screen.queryByTestId("route-strip")).toBeNull();
    expect(screen.getByTestId("walking-route-info")).toBeDefined();
  });
});
