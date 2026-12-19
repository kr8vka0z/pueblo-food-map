/**
 * SplashScreen tests — issue #100 splash refresh + review revisions.
 *
 * Covers:
 *   - Renders purpose line in EN and ES
 *   - Sponsor credit has correct href, target, and rel
 *   - "How it works" element is absent
 *   - Category list (mobile swatches) is absent
 *   - Secondary CTA ("Show the Pueblo map") is absent (removed in review)
 *   - Primary CTA still present
 *   - Tagline, microcopy still present
 *   - Sponsor credit renders in bottom-right corner (absolute/fixed position)
 *   - No sponsor link (moved to the Menu)
 */

import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { axe } from "vitest-axe";
import type AxeCore from "axe-core";
import SplashScreen from "@/components/SplashScreen";
import * as LocaleContext from "@/lib/LocaleContext";
import * as SplashGate from "@/lib/splashGate";

// ── Mock navigator.permissions ────────────────────────────────────────────────
beforeEach(() => {
  Object.defineProperty(navigator, "permissions", {
    value: {
      query: vi.fn().mockResolvedValue({ state: "prompt", onchange: null }),
    },
    configurable: true,
    writable: true,
  });
});

// ── Helpers ───────────────────────────────────────────────────────────────────

function renderSplash(locale: "en" | "es" = "en") {
  // Default EN-tree helper; cross-tree /es navigation is covered in
  // "SplashScreen cross-tree CTA navigation" below.
  vi.spyOn(LocaleContext, "useLocale").mockReturnValue({
    locale,
    setLocale: vi.fn(),
    tree: "en",
  });
  return render(<SplashScreen onPrimary={vi.fn()} />);
}

// ── Dialog aria-label (#162) ──────────────────────────────────────────────────

describe("dialog aria-label", () => {
  test("EN locale uses English dialog label", () => {
    renderSplash("en");
    expect(screen.getByRole("dialog").getAttribute("aria-label")).toMatch(
      /Welcome/i,
    );
  });

  test("ES locale uses Spanish dialog label", () => {
    renderSplash("es");
    expect(screen.getByRole("dialog").getAttribute("aria-label")).toMatch(
      /Bienvenido/i,
    );
  });
});

// ── Purpose line ──────────────────────────────────────────────────────────────

describe("purpose line", () => {
  test("renders EN purpose line", () => {
    renderSplash("en");
    expect(
      screen.getByText(
        "A free, community-built map of food resources across Pueblo County.",
      ),
    ).toBeTruthy();
  });

  test("renders ES purpose line", () => {
    renderSplash("es");
    expect(
      screen.getByText(
        "Un mapa comunitario y gratuito de recursos alimentarios en el condado de Pueblo.",
      ),
    ).toBeTruthy();
  });
});

// ── Sponsor credit — removed (Kyle, 2026-09-16; it lives in the Menu) ──────────

describe("sponsor credit", () => {
  test("the splash shows no sponsor link", () => {
    renderSplash("en");
    expect(screen.queryByText(/sponsored by/i)).toBeNull();
    expect(document.querySelector('a[href*="pueblofoodproject.org"]')).toBeNull();
  });
});

// ── Removed elements ──────────────────────────────────────────────────────────

describe("removed elements", () => {
  test("secondary CTA is not rendered (EN)", () => {
    renderSplash("en");
    expect(screen.queryByRole("button", { name: /show the pueblo map/i })).toBeNull();
  });

  test("secondary CTA is not rendered (ES)", () => {
    renderSplash("es");
    expect(screen.queryByRole("button", { name: /ver el mapa de pueblo/i })).toBeNull();
  });

  test("'How it works' tile is not rendered", () => {
    renderSplash("en");
    expect(screen.queryByText(/how it works/i)).toBeNull();
  });

  test("'How it works' ES variant is not rendered", () => {
    renderSplash("es");
    expect(screen.queryByText(/cómo funciona/i)).toBeNull();
  });

  test("'What you'll find' header is not rendered", () => {
    renderSplash("en");
    expect(screen.queryByText(/what you'll find/i)).toBeNull();
  });

  test("'Coming soon' toast is not rendered", () => {
    renderSplash("en");
    expect(screen.queryByText(/coming soon/i)).toBeNull();
  });

  test("mobile category list is not rendered (Food pantry swatch absent)", () => {
    renderSplash("en");
    expect(screen.queryByText("Food pantry")).toBeNull();
    expect(screen.queryByText("Grocery store")).toBeNull();
  });
});

// ── Preserved elements ────────────────────────────────────────────────────────

describe("preserved elements", () => {
  test("purpose subtitle is present (EN)", () => {
    renderSplash("en");
    expect(
      screen.getByText(
        /a free, community-built map/i,
      ),
    ).toBeTruthy();
  });

  test("primary CTA is present (EN)", () => {
    renderSplash("en");
    expect(
      screen.getByRole("button", { name: /find food near me/i }),
    ).toBeTruthy();
  });

  test("Spanish-entry CTA is present (switches site to ES on click)", () => {
    renderSplash("en");
    expect(
      screen.getByRole("button", { name: /encuentra comida/i }),
    ).toBeTruthy();
  });

  test("microcopy is present (EN)", () => {
    renderSplash("en");
    expect(
      screen.getByText(/we only use your location/i),
    ).toBeTruthy();
  });
});

// ── Light theme — background and wordmark color ───────────────────────────────

describe("light theme", () => {
  test("root element uses a frosted, semi-transparent scrim background (not opaque navy)", () => {
    const { container } = renderSplash("en");
    const root = container.firstElementChild as HTMLElement;
    // Background is a frosted translucent scrim: rgba(<tint>, var(--splash-scrim-opacity, …)).
    // The tint color is tunable, so assert the STRUCTURE (rgba + the scrim-opacity var),
    // not a specific color value — keeps this test stable across tint adjustments.
    expect(root.style.backgroundColor).toMatch(/^rgba\(/);
    expect(root.style.backgroundColor).toContain("--splash-scrim-opacity");
  });

  test("root element is a fixed overlay with dialog role", () => {
    const { container } = renderSplash("en");
    const root = container.firstElementChild as HTMLElement;
    expect(root.getAttribute("role")).toBe("dialog");
    expect(root.className).toContain("fixed");
    expect(root.className).toContain("inset-0");
  });

  test("wordmark uses navy text class", () => {
    const { container } = renderSplash("en");
    const wordmark = container.querySelector(".wordmark");
    expect(wordmark?.className).toContain("text-[var(--color-brand-navy)]");
  });

  test("orange CTA button retains navy text (navy-on-orange)", () => {
    renderSplash("en");
    const cta = screen.getByRole("button", { name: /find food near me/i });
    expect(cta.className).toContain("text-[var(--color-brand-navy)]");
  });

  test("no dark radial glow overlay rendered", () => {
    const { container } = renderSplash("en");
    // The old dark-era glow was an aria-hidden div with a radial-gradient style
    const glowDivs = Array.from(container.querySelectorAll('[aria-hidden="true"]')).filter(
      (el) => (el as HTMLElement).style.background?.includes("radial-gradient"),
    );
    expect(glowDivs).toHaveLength(0);
  });
});

function describeAxeViolations(results: AxeCore.AxeResults): string {
  if (results.violations.length === 0) return "no violations";
  return results.violations
    .map((v) => `[${v.id}] ${v.help}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)
    .join("\n");
}

describe("dialog accessible description (#590)", () => {
  test("dialog has aria-describedby pointing at a real, non-empty element", () => {
    renderSplash("en");
    const dialog = screen.getByRole("dialog");
    const describedBy = dialog.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();

    const descriptionEl = document.getElementById(describedBy as string);
    expect(descriptionEl).not.toBeNull();
    expect(descriptionEl?.textContent?.trim().length).toBeGreaterThan(0);
  });

  test("described element is the existing purpose intro text, not new copy", () => {
    renderSplash("en");
    const dialog = screen.getByRole("dialog");
    const describedBy = dialog.getAttribute("aria-describedby") as string;
    const descriptionEl = document.getElementById(describedBy);
    const purposeEl = screen.getByTestId("splash-purpose");
    expect(descriptionEl).toBe(purposeEl);
  });

  test("ES locale also wires aria-describedby to the ES purpose text", () => {
    renderSplash("es");
    const dialog = screen.getByRole("dialog");
    const describedBy = dialog.getAttribute("aria-describedby") as string;
    const descriptionEl = document.getElementById(describedBy);
    expect(descriptionEl?.textContent).toMatch(/mapa comunitario/i);
  });

  test("no console warning about a missing dialog description on render", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    renderSplash("en");
    const allCalls = [...warnSpy.mock.calls, ...errorSpy.mock.calls].map((c) => String(c[0]));
    const describedByWarning = allCalls.find((msg) =>
      /Description.*aria-describedby|aria-describedby.*Description/i.test(msg),
    );
    expect(describedByWarning).toBeUndefined();
    warnSpy.mockRestore();
    errorSpy.mockRestore();
  });
});

describe("SplashScreen axe pass with description present (#590)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("has no axe violations, and an accessible description is present", async () => {
    const { container } = renderSplash("en");
    const dialog = screen.getByRole("dialog");
    expect(dialog.getAttribute("aria-describedby")).toBeTruthy();

    const results = await axe(container, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations.length, `Violations found:\n${describeAxeViolations(results)}`).toBe(0);
  });
});

describe("SplashScreen cross-tree CTA navigation", () => {
  let assign: ReturnType<typeof vi.fn>;
  let callOrder: string[];
  const originalLocation = window.location;
  let writeLocaleCookieSpy: ReturnType<typeof vi.spyOn>;
  let markSplashSeenSpy: ReturnType<typeof vi.spyOn>;

  function renderSplashWithTree(opts: { locale: "en" | "es"; tree: "en" | "es" }) {
    const setLocale = vi.fn();
    vi.spyOn(LocaleContext, "useLocale").mockReturnValue({
      locale: opts.locale,
      setLocale,
      tree: opts.tree,
    });
    return { setLocale, ...render(<SplashScreen onPrimary={vi.fn()} />) };
  }

  beforeEach(() => {
    callOrder = [];
    assign = vi.fn(() => callOrder.push("assign"));
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, assign },
    });
    writeLocaleCookieSpy = vi.spyOn(LocaleContext, "writeLocaleCookie");
    markSplashSeenSpy = vi.spyOn(SplashGate, "markSplashSeen").mockImplementation(() => {
      callOrder.push("markSplashSeen");
    });
  });

  afterEach(() => {
    Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
    vi.restoreAllMocks();
  });

  test("on the /es tree, picking English marks the splash seen, writes the cookie, and navigates to /?near=1 (no setLocale)", () => {
    const { setLocale } = renderSplashWithTree({ locale: "es", tree: "es" });
    fireEvent.click(screen.getByRole("button", { name: /find food near me/i }));

    expect(setLocale).not.toHaveBeenCalled();
    expect(markSplashSeenSpy).toHaveBeenCalledTimes(1);
    expect(writeLocaleCookieSpy).toHaveBeenCalledWith("en");
    expect(assign).toHaveBeenCalledWith("/?near=1");
    // The gate MUST be marked before navigating away, or a later visit
    // with no ?near=1 in the URL re-shows the EN splash — fails if order regresses.
    expect(callOrder).toEqual(["markSplashSeen", "assign"]);
  });

  test("on the EN tree, picking Spanish uses the in-place setLocale flow — no navigation (Kyle's decision 2)", () => {
    const { setLocale } = renderSplashWithTree({ locale: "en", tree: "en" });
    fireEvent.click(screen.getByRole("button", { name: /encuentra comida/i }));

    expect(setLocale).toHaveBeenCalledWith("es");
    expect(assign).not.toHaveBeenCalled();
    expect(markSplashSeenSpy).not.toHaveBeenCalled();
    expect(writeLocaleCookieSpy).not.toHaveBeenCalled();
  });

  test("picking the language that MATCHES the current tree still uses the in-place setLocale flow (unchanged)", () => {
    const { setLocale } = renderSplashWithTree({ locale: "en", tree: "en" });
    fireEvent.click(screen.getByRole("button", { name: /find food near me/i }));

    expect(setLocale).toHaveBeenCalledWith("en");
    expect(assign).not.toHaveBeenCalled();
  });

  test("on the ES tree, picking Spanish (matches tree) also stays in-place — no navigation", () => {
    const { setLocale } = renderSplashWithTree({ locale: "es", tree: "es" });
    fireEvent.click(screen.getByRole("button", { name: /encuentra comida/i }));

    expect(setLocale).toHaveBeenCalledWith("es");
    expect(assign).not.toHaveBeenCalled();
  });
});

// Baseline className pinned byte-for-byte for #600 (English CTA unaffected by
// ES wrap fix), updated in #917 (no hover brightness on orange buttons) and
// #957 (focus-visible outline switched from brand-orange to brand-navy).
const EN_BASELINE_CLASSNAME =
  "w-full rounded-[var(--radius-md)] px-6 py-4 md:py-5 text-lg md:text-xl font-semibold leading-none bg-[var(--color-brand-orange)] text-[var(--color-brand-navy)] active:brightness-95 transition-[filter] duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-brand-navy)]";

describe("Spanish CTA wrap fix (#600)", () => {
  test("English CTA classes are unchanged (button must look the same)", () => {
    renderSplash("en");
    const enCta = screen.getByRole("button", { name: /find food near me/i });
    expect(enCta.className).toBe(EN_BASELINE_CLASSNAME);
  });

  test("Spanish CTA keeps the same vertical padding as English (tap target not shrunk)", () => {
    renderSplash("en");
    const esCta = screen.getByRole("button", { name: /encuentra comida/i });
    expect(esCta.className).toContain("py-4");
    expect(esCta.className).toContain("md:py-5");
  });

  test("Spanish CTA gains text-balance to avoid a lone wrapped word", () => {
    renderSplash("en");
    const esCta = screen.getByRole("button", { name: /encuentra comida/i });
    expect(esCta.className).toContain("text-balance");
  });

  test("English CTA does not get text-balance (unaffected, single line already)", () => {
    renderSplash("en");
    const enCta = screen.getByRole("button", { name: /find food near me/i });
    expect(enCta.className).not.toContain("text-balance");
  });

  test("Spanish CTA has less horizontal padding than English below sm (more room for the longer label)", () => {
    renderSplash("en");
    const esCta = screen.getByRole("button", { name: /encuentra comida/i });
    const classes = esCta.className.split(" ");
    expect(classes).toContain("px-4");
    expect(classes).not.toContain("px-6");
    expect(classes).toContain("sm:px-6");
  });
});
