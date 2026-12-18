/**
 * /admin (Dashboard) analytics snapshot (#992): the page's first paint must
 * never wait on Cloudflare, PostHog or GitHub. Runs the page against a real
 * SQLite schema built from the migration files, with snapshot rows written by
 * the real refreshDashboardSnapshot(), and counts every outbound fetch.
 */

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { sqliteD1 } from "@/lib/sqliteD1.testutil";

const mockGetAdminDb = vi.fn();
vi.mock("@/lib/adminDb", () => ({ getAdminDb: (...a: unknown[]) => mockGetAdminDb(...a) }));
const waitUntil = vi.fn();
const ENV = { BETTER_AUTH_RP_ID: undefined, POSTHOG_PROJECT_ID: "630731", POSTHOG_API_HOST: undefined, CF_ANALYTICS_ACCOUNT_ID: "acct" };
vi.mock("@/lib/cloudflareContext", () => ({
  getCloudflareContext: async () => ({ env: ENV, ctx: { waitUntil } }),
}));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => ({ get: () => null })) }));
vi.mock("next/navigation", () => ({
  forbidden: vi.fn(),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/lib/logger", () => ({ logAdminAuthFailure: vi.fn() }));

import DashboardPage from "@/app/(site)/admin/page";
import { LiveDashboardAnalytics } from "@/components/DashboardAnalyticsSections";
import { readDashboardSnapshot, refreshDashboardSnapshot } from "@/lib/dashboardSnapshot";

const HOUR = 60 * 60 * 1000;
const MIGRATIONS = join(process.cwd(), "migrations");

function buildDb(withSnapshotTable = true): D1Database {
  const db = new Database(":memory:");
  for (const f of readdirSync(MIGRATIONS).filter((n) => n.endsWith(".sql")).sort()) {
    if (withSnapshotTable || f !== "0029_dashboard_snapshots.sql") db.exec(readFileSync(join(MIGRATIONS, f), "utf-8"));
  }
  return sqliteD1(db);
}

/** Cloudflare answers with 37 visits today; PostHog with empty results. */
function analyticsFetch() {
  const today = new Date().toISOString().slice(0, 10);
  return vi.fn(async (url: string) =>
    url.includes("cloudflare")
      ? new Response(
          JSON.stringify({
            data: {
              viewer: {
                accounts: [
                  {
                    rumPageloadEventsAdaptiveGroups: [{ count: 50, sum: { visits: 37 }, dimensions: { date: today, deviceType: "mobile", refererHost: "" } }],
                    rumWebVitalsEventsAdaptiveGroups: [],
                  },
                ],
              },
            },
          }),
          { status: 200 },
        )
      : new Response(JSON.stringify({ results: [] }), { status: 200 }),
  );
}

beforeEach(() => {
  vi.stubEnv("CF_ANALYTICS_API_TOKEN", "cf-test");
  vi.stubEnv("POSTHOG_PERSONAL_API_KEY", "ph-test");
  vi.stubEnv("GITHUB_PUBLISH_TOKEN", "gh-test");
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("DashboardPage — analytics snapshot", () => {
  test.each([
    { label: "just fetched (1 min)", ageMs: 60 * 1000, live: false, background: false, updated: false },
    { label: "fresh (10 min)", ageMs: 10 * 60 * 1000, live: false, background: false, updated: true },
    { label: "stale (2 h)", ageMs: 2 * HOUR, live: false, background: true, updated: true },
    { label: "too old (25 h)", ageMs: 25 * HOUR, live: true, background: false, updated: false },
  ])("$label snapshot: the page awaits no outside fetch; live=$live, background refresh=$background, age shown=$updated", async ({ ageMs, live, background, updated }) => {
    const db = buildDb();
    vi.stubGlobal("fetch", analyticsFetch());
    await refreshDashboardSnapshot(db, ENV, "30d", new Date(Date.now() - ageMs));
    mockGetAdminDb.mockResolvedValue({ db, identity: { email: "admin@example.com" } });
    // Never answers: the page resolving at all proves it awaits no outside call.
    const pageFetch = vi.fn(() => new Promise<Response>(() => {}));
    vi.stubGlobal("fetch", pageFetch);

    const tree = await DashboardPage({ searchParams: Promise.resolve({}) });

    // A stale snapshot's refresh starts fetching, but only inside waitUntil.
    if (!background) expect(pageFetch).not.toHaveBeenCalled();
    expect(waitUntil).toHaveBeenCalledTimes(background ? 1 : 0);
    render(tree); // rendering in jsdom starts the Suspense children (GitHub, live analytics)
    expect(screen.queryByText("Loading visitor and map numbers…") !== null).toBe(live);
    // The age of stored numbers is shown once they are more than 5 minutes old.
    expect(screen.queryAllByText(/^Updated /).length > 0).toBe(updated);
    if (!live) {
      expect(screen.getByText("Page views")).toBeDefined();
      expect(screen.queryByText("Visitor numbers are unavailable right now.")).toBeNull();
    }
  });

  test("stale: the background refresh rewrites the snapshot", async () => {
    const db = buildDb();
    vi.stubGlobal("fetch", analyticsFetch());
    await refreshDashboardSnapshot(db, ENV, "30d", new Date(Date.now() - 2 * HOUR));
    mockGetAdminDb.mockResolvedValue({ db, identity: { email: "admin@example.com" } });

    await DashboardPage({ searchParams: Promise.resolve({}) });
    await waitUntil.mock.calls[0][0];

    const after = await readDashboardSnapshot(db, "30d");
    expect(Date.now() - Date.parse(after.visitors!.fetchedAt)).toBeLessThan(HOUR);
    expect(Date.now() - Date.parse(after.mapUsage!.fetchedAt)).toBeLessThan(HOUR);
  });

  test("no dashboard_snapshots table (0029 not applied): the page still renders and the live path shows the numbers", async () => {
    const db = buildDb(false);
    mockGetAdminDb.mockResolvedValue({ db, identity: { email: "admin@example.com" } });
    const pageFetch = vi.fn();
    vi.stubGlobal("fetch", pageFetch);

    const tree = await DashboardPage({ searchParams: Promise.resolve({}) });
    expect(pageFetch).not.toHaveBeenCalled();
    render(tree);
    expect(screen.getByText("Loading visitor and map numbers…")).toBeDefined();
    expect(screen.getByText("Blessing boxes")).toBeDefined();

    vi.stubGlobal("fetch", analyticsFetch());
    render(await LiveDashboardAnalytics({ db, env: ENV, period: "30d", now: new Date(), venues: [] }));
    expect(screen.getByText("Page views")).toBeDefined();
    expect(screen.getByText("What people do on the map")).toBeDefined();
  });

  test("live path: loaders that fail render each section's unavailable line", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("boom", { status: 500 })));

    render(await LiveDashboardAnalytics({ db: buildDb(), env: ENV, period: "30d", now: new Date(), venues: [] }));

    expect(screen.getByText("Visitor numbers are unavailable right now.")).toBeDefined();
    expect(screen.getByText("Usage numbers are unavailable right now.")).toBeDefined();
  });
});
