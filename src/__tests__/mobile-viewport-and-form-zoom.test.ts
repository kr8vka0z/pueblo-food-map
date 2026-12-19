/**
 * Regression checks for PR A of the mobile review
 * (pfm-mobile-review-2026-09-15.md, items 1 + 3):
 *
 *   1. ROOT_VIEWPORT (src/lib/site.ts — the (site) root layout's viewport
 *      export, #689 PR 1 extracted it there so app/global-not-found.tsx can
 *      reuse it too) carries viewportFit: "cover" — required before any
 *      env(safe-area-inset-*) rule (item 2) does anything at all.
 *   2. No form-field input/select/textarea in src/components regresses back
 *      to a bare 14px text-sm — iOS Safari auto-zooms the page on focusing
 *      any field under 16px.
 *
 * Both read source as plain text rather than importing the modules: the
 * (site) root layout is a Server Component that calls react-dom's preload()
 * at module scope, and pulling that (plus every downstream import) into a
 * jsdom vitest run is far more fragile than a small regex over the file the
 * export actually lives in.
 */

import { describe, test, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

describe("mobile viewport + form field zoom", () => {
  test("ROOT_VIEWPORT sets viewportFit to cover", () => {
    const source = readFileSync(
      join(process.cwd(), "src", "lib", "site.ts"),
      "utf-8",
    );
    expect(source).toMatch(/export const ROOT_VIEWPORT:\s*Viewport\s*=\s*\{/);
    // Pull just the object literal so a stray `viewportFit` mentioned in a
    // comment elsewhere in the file can't produce a false pass.
    const match = source.match(/export const ROOT_VIEWPORT:\s*Viewport\s*=\s*\{([\s\S]*?)\};/);
    expect(match, "ROOT_VIEWPORT export not found or not closed with `};`").not.toBeNull();
    expect(match![1]).toMatch(/viewportFit:\s*"cover"/);
  });

  test("no form-field element in src/components uses bare text-sm (iOS zooms fields under 16px)", () => {
    // Fingerprint, not a full JSX/class parser: every input/select/textarea
    // field class in this codebase is built as
    // `border(...) px-3 py-2 text-sm ...` (or `text-base md:text-sm` once
    // fixed) — labels/hints/errors never carry that px-3 py-2 padding, so
    // this substring reliably targets only actual field boxes, not prose.
    const componentsDir = join(process.cwd(), "src", "components");
    const offenders: string[] = [];
    for (const file of readdirSync(componentsDir)) {
      if (!file.endsWith(".tsx") || /^__\w+Probe\.tsx?$/.test(file)) continue;
      const source = readFileSync(join(componentsDir, file), "utf-8");
      if (/px-3\s+py-2\s+text-sm\b/.test(source)) {
        offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });

  test("overlays anchored below the search bar track its safe-area-shifted top", () => {
    // These sit at a fixed offset below SearchBar, which now shifts down on
    // a notched phone — each must reference the same inset, or it rides up
    // under the bar again.
    const files = [
      "FilterPanel.tsx",
      "EmptySearchPopover.tsx",
      "SearchResultsPopover.tsx",
    ];
    for (const file of files) {
      const source = readFileSync(join(process.cwd(), "src", "components", file), "utf-8");
      expect(source, `${file} should reference env(safe-area-inset-top)`).toMatch(
        /env\(safe-area-inset-top\)/,
      );
    }
  });
});
