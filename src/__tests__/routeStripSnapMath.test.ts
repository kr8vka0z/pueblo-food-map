/**
 * routeStripSnapMath.test.ts — guards the #549/#976 route strip layout contract.
 *
 * The walking route strip used to live in a vaul drawer whose px snap math
 * fought iOS Safari's toolbar height (#549). It is now a plain fixed bottom
 * bar (`[data-bottom-sheet][data-route-strip-sheet]`) with no vaul dependency
 * and no JS transform snap points; ScrollSheet handles the card view with
 * `MAP_PEEK_PX = 100`.
 */

import { describe, test, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROUTE_STRIP_HEIGHT_PX } from "@/components/RouteStrip";

const readSrc = (relPath: string) => readFileSync(join(process.cwd(), relPath), "utf-8");

describe("#549/#976 — native route strip layout contract (no vaul snap math)", () => {
  const bottomSheetSrc = readSrc("src/components/BottomSheet.tsx");
  const scrollSheetSrc = readSrc("src/components/ScrollSheet.tsx");

  test("MAP_PEEK_PX stays 100 on ScrollSheet and ROUTE_STRIP_HEIGHT_PX stays 112 for MapWrapper fitBounds", () => {
    expect(scrollSheetSrc).toMatch(/export const MAP_PEEK_PX = 100;/);
    expect(ROUTE_STRIP_HEIGHT_PX).toBe(112);
  });

  test("BottomSheet uses the fixed native route strip container and no longer imports vaul", () => {
    expect(bottomSheetSrc).not.toMatch(/from\s+["']vaul["']/);
    expect(bottomSheetSrc).toMatch(/data-route-strip-sheet/);
    expect(bottomSheetSrc).toMatch(/data-bottom-sheet/);
  });
});
