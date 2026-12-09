/**
 * BottomSheet — native route strip mechanics (#509/#976).
 *
 * Covers the real (unmocked) BottomSheet behavior when a walking route is
 * active: fixed bottom RouteStrip bar by default, "Show card" revealing the
 * full card in ScrollSheet, Escape collapsing the revealed card back to the
 * strip without closing, "Clear route" calling walk.onClear, and the explicit
 * × button still calling onClose.
 *
 * Ordinary-venue Walk button behavior itself (DirectionButtons) is unchanged
 * and already covered by DirectionButtons.test.tsx.
 */

import { describe, test, expect, vi } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import BottomSheet from "@/components/BottomSheet";
import type { Venue } from "@/types/venue";
import { makeWalk } from "@/__tests__/helpers/walkTestHelpers";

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

describe("BottomSheet — no route active (baseline, unchanged)", () => {
  test("the card is the native scroll sheet and shows no strip", () => {
    render(<BottomSheet venue={makeVenue()} onClose={() => {}} />);
    expect(document.querySelector("[data-scroll-sheet]")).not.toBeNull();
    expect(document.querySelector("[data-route-strip-sheet]")).toBeNull();
    expect(screen.queryByTestId("route-strip")).toBeNull();
  });
});

describe("BottomSheet — route active, mounts straight to the fixed native strip", () => {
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

      // Rest at collapsed (364) so ScrollSheet is armed, then swipe down to closed (0).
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
