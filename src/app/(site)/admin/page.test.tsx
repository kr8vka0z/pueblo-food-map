/**
 * DashboardPage (/admin) test — the #680 Dashboard ("Admin Dashboard
 * overhaul").
 *
 * Still covers the SAME auth-guard contract every other admin page's own
 * page.test.tsx pins (this page's getAdminDb() -> forbidden() fail-closed
 * wiring), plus a render smoke test that every new #680 section reaches the
 * page with SOME data. The actual data shaping (period math, KPI deltas,
 * box-stats aggregation, most-needed ranking) is covered by dedicated tests
 * against the pure functions themselves (boxStats.test.ts, cfAnalytics.test.ts,
 * KpiCard.test.tsx, BarList.test.tsx, DailyBars.test.tsx,
 * DashboardNeedsStrip.test.tsx) — this file does not re-derive any of that.
 *
 * The fake db below is deliberately lenient (every `.all()` resolves to
 * zero rows, every `.first()` to `{n: 0}`) rather than routing by exact SQL
 * text, same convention this file has always used — with zero rows
 * everywhere, every section lands on its own already-tested empty state.
 * The analytics sections' snapshot and live paths are covered by
 * page.snapshot.test.tsx.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { AccessDeniedError } from "@/lib/adminOrigin";

const mockGetAdminDb = vi.fn();
vi.mock("@/lib/adminDb", () => ({
  getAdminDb: (...args: unknown[]) => mockGetAdminDb(...args),
}));

// Same mock shape as /admin/places' own page.test.tsx (#673) — this page
// now also calls getCloudflareContext() directly, to gate the Publish bar
// on isProductionWorker(). BETTER_AUTH_RP_ID undefined = production, same
// default that file uses; the dedicated staging behavior is unit-tested at
// isProductionWorker()'s own call sites, not re-proven here.
const mockGetCloudflareContext = vi.fn();
vi.mock("@/lib/cloudflareContext", () => ({
  getCloudflareContext: (...args: unknown[]) => mockGetCloudflareContext(...args),
}));

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => ({ get: () => null })),
}));

vi.mock("next/navigation", () => ({
  forbidden: vi.fn(() => {
    throw new Error("FORBIDDEN_CALLED");
  }),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  // AllBoxesTable (the Boxes link test) reads the address; null = none yet, as on first render.
  useSearchParams: () => null,
}));

vi.mock("@/lib/logger", () => ({
  logAdminAuthFailure: vi.fn(),
}));

import DashboardPage from "@/app/(site)/admin/page";
import AllBoxesTable from "@/components/AllBoxesTable";
import { forbidden } from "next/navigation";
import { logAdminAuthFailure } from "@/lib/logger";

/** Every query this page (and every lib function it calls) issues resolves to zero rows — see file header for why nothing deeper ever fires with this input. */
function makeFakeDb() {
  const stmt = {
    bind: () => stmt,
    all: async () => ({ success: true, results: [], meta: {} }),
    first: async () => ({ n: 0 }),
  };
  return { prepare: () => stmt } as unknown as object;
}

function noSearchParams() {
  return { searchParams: Promise.resolve({}) };
}

describe("DashboardPage (/admin) — auth guard", () => {
  afterEach(() => {
    vi.clearAllMocks();
    delete process.env.CF_ANALYTICS_API_TOKEN;
    delete process.env.POSTHOG_PERSONAL_API_KEY;
  });

  test("success: renders the greeting and every #680 section's empty state, forbidden() not called", async () => {
    mockGetAdminDb.mockResolvedValue({ db: makeFakeDb(), identity: { email: "admin@example.com" } });
    mockGetCloudflareContext.mockResolvedValue({ env: { BETTER_AUTH_RP_ID: undefined } });

    render(await DashboardPage(noSearchParams()));

    expect(screen.getByText("Hi Admin")).toBeDefined();
    // #992: with no snapshot the Visitors and map-usage sections stream in
    // live inside Suspense, which jsdom leaves on its fallback. Their
    // "unavailable" branches are covered by page.snapshot.test.tsx.
    expect(screen.getByText("Blessing boxes")).toBeDefined();
    expect(screen.getByText("Map data health")).toBeDefined();
    expect(screen.getByText("No automated data refresh has run yet.")).toBeDefined();
    // The period slider (real radios, #926) defaults to 30 days and offers the other two.
    expect(screen.getByRole("radio", { name: "30 days" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "7 days" })).not.toBeChecked();
    expect(screen.getByRole("radio", { name: "90 days" })).not.toBeChecked();
    // No unpublished changes -> the Publish bar itself never renders.
    expect(screen.queryByText(/waiting to go live/i)).toBeNull();
    expect(forbidden).not.toHaveBeenCalled();
  });

  test("an explicit ?period= is honored; an unrecognized one falls back to 30 days", async () => {
    mockGetAdminDb.mockResolvedValue({ db: makeFakeDb(), identity: { email: "admin@example.com" } });
    mockGetCloudflareContext.mockResolvedValue({ env: { BETTER_AUTH_RP_ID: undefined } });

    const first = render(await DashboardPage({ searchParams: Promise.resolve({ period: "7d" }) }));
    expect(screen.getByRole("radio", { name: "7 days" })).toBeChecked();
    first.unmount();

    render(await DashboardPage({ searchParams: Promise.resolve({ period: "not-a-real-period" }) }));
    expect(screen.getByRole("radio", { name: "30 days" })).toBeChecked();
  });

  // #992 slice C (W2): the Boxes empty or low card opens the Boxes list on
  // its Needs help filter, read through AllBoxesTable's own ?status= parser.
  test("the Boxes empty or low card links to a ?status= the Boxes list accepts as Needs help", async () => {
    mockGetAdminDb.mockResolvedValue({ db: makeFakeDb(), identity: { email: "admin@example.com" } });
    mockGetCloudflareContext.mockResolvedValue({ env: { BETTER_AUTH_RP_ID: undefined } });
    const page = render(await DashboardPage(noSearchParams()));

    const href = screen.getByRole("link", { name: /Boxes empty or low/ }).getAttribute("href") ?? "";
    page.unmount();

    const url = new URL(href, "https://example.test");
    expect(url.pathname).toBe("/admin/boxes");
    render(
      <AllBoxesTable
        entries={[
          {
            venueId: "box-1",
            name: "Box 1",
            address: "1 Main St",
            lat: 38.27,
            lng: -104.6,
            health: { status: "empty", latest: null, daysSinceLastReport: 2 },
            sponsors: [],
            removedOn: null,
          },
        ]}
        initialStatusFilter={url.searchParams.get("status") ?? undefined}
      />,
    );
    expect(await screen.findByRole("button", { name: /^Needs help/ })).toHaveAttribute("aria-pressed", "true");
  });

  test("access denied -> fails closed: forbidden() fires and the denial is logged", async () => {
    mockGetAdminDb.mockRejectedValue(new AccessDeniedError("not_allowlisted"));

    await expect(DashboardPage(noSearchParams())).rejects.toThrow("FORBIDDEN_CALLED");

    expect(logAdminAuthFailure).toHaveBeenCalledWith("not_allowlisted");
    expect(forbidden).toHaveBeenCalledTimes(1);
  });

  test("unexpected error -> re-thrown, not swallowed; forbidden() and the logger are untouched", async () => {
    mockGetAdminDb.mockRejectedValue(new Error("boom"));

    await expect(DashboardPage(noSearchParams())).rejects.toThrow("boom");

    expect(forbidden).not.toHaveBeenCalled();
    expect(logAdminAuthFailure).not.toHaveBeenCalled();
  });
});
