/**
 * BottomSheet `forceExpanded` (#159 guided tour): true holds the card open,
 * false folds it, undefined (every normal render) leaves the grab bar in
 * charge.
 */
import { describe, test, expect, vi } from "vitest";
import { render, fireEvent } from "@testing-library/react";
import BottomSheet from "@/components/BottomSheet";
import type { Venue } from "@/types/venue";

const VENUE: Venue & { distanceMiles?: number } = {
  id: "test-venue-force",
  name: "Pueblo Test Pantry",
  category: "pantry",
  lat: 38.2544,
  lng: -104.6091,
  address: "123 Main St, Pueblo, CO 81003",
  source: "test",
  last_verified: "2026-01-01",
};

/** The grab bar is the one control carrying the sheet's expanded state. */
const grabBar = () => document.querySelector<HTMLButtonElement>("button[aria-controls][aria-expanded]")!;

describe("BottomSheet forceExpanded", () => {
  test("true expands the card (and reports it), false folds it back", () => {
    const onExpandedChange = vi.fn();
    const { rerender } = render(
      <BottomSheet venue={VENUE} onClose={() => {}} onExpandedChange={onExpandedChange} forceExpanded />,
    );
    expect(grabBar().getAttribute("aria-expanded")).toBe("true");
    expect(onExpandedChange).toHaveBeenLastCalledWith(true);
    rerender(<BottomSheet venue={VENUE} onClose={() => {}} onExpandedChange={onExpandedChange} forceExpanded={false} />);
    expect(grabBar().getAttribute("aria-expanded")).toBe("false");
  });

  test("undefined is a no-op: the card stays as the grab bar left it", () => {
    const onExpandedChange = vi.fn();
    const { rerender } = render(<BottomSheet venue={VENUE} onClose={() => {}} onExpandedChange={onExpandedChange} />);
    expect(grabBar().getAttribute("aria-expanded")).toBe("false");
    expect(onExpandedChange).not.toHaveBeenCalled();

    fireEvent.click(grabBar());
    expect(grabBar().getAttribute("aria-expanded")).toBe("true");
    rerender(<BottomSheet venue={VENUE} onClose={() => {}} onExpandedChange={onExpandedChange} />);
    expect(grabBar().getAttribute("aria-expanded")).toBe("true");
  });

  test("inert reaches the card container", () => {
    render(<BottomSheet venue={VENUE} onClose={() => {}} inert />);
    expect(document.querySelector("[data-scroll-sheet]")!.hasAttribute("inert")).toBe(true);
  });
});
