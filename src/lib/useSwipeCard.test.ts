/**
 * useSwipeCard's pure parts (#1004): when a released drag decides, springs
 * back or is refused, and how fast a release counts as moving.
 */

import { describe, expect, test } from "vitest";
import { releaseOutcome, releaseSpeed } from "@/lib/useSwipeCard";

const W = 320;

describe("releaseOutcome", () => {
  test("past a quarter of the card's width decides in that direction", () => {
    expect(releaseOutcome({ dx: 81, speed: 0, width: W, right: "decide" })).toBe("yes");
    expect(releaseOutcome({ dx: -81, speed: 0, width: W, right: "decide" })).toBe("reject");
  });

  test("a short, slow drag springs back", () => {
    expect(releaseOutcome({ dx: 79, speed: 0.2, width: W, right: "decide" })).toBe("back");
    expect(releaseOutcome({ dx: -30, speed: -0.2, width: W, right: "decide" })).toBe("back");
    expect(releaseOutcome({ dx: 0, speed: 0, width: W, right: "decide" })).toBe("back");
  });

  test("a fast flick of at least 40 px decides; under 40 px, or flicked back the other way, it does not", () => {
    expect(releaseOutcome({ dx: 45, speed: 0.8, width: W, right: "decide" })).toBe("yes");
    expect(releaseOutcome({ dx: -45, speed: -0.8, width: W, right: "decide" })).toBe("reject");
    expect(releaseOutcome({ dx: 35, speed: 1.5, width: W, right: "decide" })).toBe("back");
    expect(releaseOutcome({ dx: 60, speed: -0.9, width: W, right: "decide" })).toBe("back");
  });

  test("a right swipe on a card whose yes must be pressed is refused; a short one just springs back", () => {
    expect(releaseOutcome({ dx: 200, speed: 0, width: W, right: "refuse" })).toBe("refused");
    expect(releaseOutcome({ dx: 45, speed: 0.8, width: W, right: "refuse" })).toBe("refused");
    expect(releaseOutcome({ dx: 30, speed: 0, width: W, right: "refuse" })).toBe("back");
  });

  test("a left swipe rejects any card, refused right or not", () => {
    expect(releaseOutcome({ dx: -200, speed: 0, width: W, right: "refuse" })).toBe("reject");
  });
});

describe("releaseSpeed", () => {
  test("measures the last 100 ms of moves, in px per ms", () => {
    expect(releaseSpeed([[0, 0], [50, 10], [100, 60], [150, 110]], 150)).toBeCloseTo(1);
  });

  test("a pause before lifting (last move over 80 ms ago) counts as stopped", () => {
    expect(releaseSpeed([[0, 0], [20, 40], [40, 80]], 130)).toBe(0);
  });

  test("one sample or no time between samples is no speed", () => {
    expect(releaseSpeed([[10, 50]], 10)).toBe(0);
    expect(releaseSpeed([[10, 50], [10, 90]], 10)).toBe(0);
  });
});
