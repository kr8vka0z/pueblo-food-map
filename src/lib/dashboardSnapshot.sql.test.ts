// @vitest-environment node
/**
 * Real-SQLite proof for the Dashboard's analytics snapshot (migration 0029,
 * src/lib/dashboardSnapshot.ts, #992): which rows the page may show, that a
 * failed loader never overwrites a good row, and that a database without the
 * table (production before 0029 is applied) reads and writes softly.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { sqliteD1 } from "@/lib/sqliteD1.testutil";

vi.mock("@/lib/cloudflareContext", () => ({
  getCloudflareContext: async () => ({ env: { CF_ANALYTICS_ACCOUNT_ID: "acct" } }),
}));

import { readDashboardSnapshot, refreshDashboardSnapshot, snapshotFreshness } from "@/lib/dashboardSnapshot";

const NOW = new Date("2026-12-18T18:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const ENV = { POSTHOG_PROJECT_ID: "630731", POSTHOG_API_HOST: undefined };

function withTable(): Database.Database {
  const db = new Database(":memory:");
  db.exec(readFileSync(join(process.cwd(), "migrations", "0029_dashboard_snapshots.sql"), "utf-8"));
  return db;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("snapshotFreshness", () => {
  test.each([
    ["10 minutes old", NOW.getTime() - 10 * 60 * 1000, "fresh"],
    ["just under 1 hour", NOW.getTime() - HOUR + 1, "fresh"],
    ["exactly 1 hour", NOW.getTime() - HOUR, "stale"],
    ["23 hours old", NOW.getTime() - 23 * HOUR, "stale"],
    ["25 hours old", NOW.getTime() - 25 * HOUR, "missing"],
  ])("%s -> %s", (_label, fetchedMs, expected) => {
    expect(snapshotFreshness({ data: {}, fetchedAt: new Date(fetchedMs).toISOString() }, NOW)).toBe(expected);
  });

  test("no row or an unreadable date -> missing", () => {
    expect(snapshotFreshness(null, NOW)).toBe("missing");
    expect(snapshotFreshness({ data: {}, fetchedAt: "not a date" }, NOW)).toBe("missing");
  });
});

describe("readDashboardSnapshot / refreshDashboardSnapshot — real SQLite", () => {
  test("no table (0029 not applied): read is empty and refresh still returns its numbers without throwing", async () => {
    const db = sqliteD1(new Database(":memory:"));
    vi.stubEnv("POSTHOG_PERSONAL_API_KEY", "ph-test");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ results: [] }), { status: 200 })));

    await expect(readDashboardSnapshot(db, "30d")).resolves.toEqual({ visitors: null, mapUsage: null });
    const live = await refreshDashboardSnapshot(db, ENV, "30d", NOW);
    expect(live.mapUsage).not.toBeNull();
  });

  test("a section whose loader fails keeps its old row; the one that succeeded is replaced; bad JSON reads as null", async () => {
    const raw = withTable();
    const db = sqliteD1(raw);
    const old = "2026-12-17T12:00:00.000Z";
    raw.prepare("INSERT INTO dashboard_snapshots (key, payload, fetched_at) VALUES (?, ?, ?)").run("visitors:v1:30d", JSON.stringify({ visits: 42 }), old);
    raw.prepare("INSERT INTO dashboard_snapshots (key, payload, fetched_at) VALUES (?, ?, ?)").run("mapUsage:v1:30d", "{not json", old);
    expect((await readDashboardSnapshot(db, "30d")).mapUsage).toBeNull();

    // Cloudflare has no token (its loader returns null); PostHog answers.
    vi.stubEnv("CF_ANALYTICS_API_TOKEN", "");
    vi.stubEnv("POSTHOG_PERSONAL_API_KEY", "ph-test");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ results: [] }), { status: 200 })));

    const live = await refreshDashboardSnapshot(db, ENV, "30d", NOW);
    expect(live.visitors).toBeNull();

    const after = await readDashboardSnapshot(db, "30d");
    expect(after.visitors).toEqual({ data: { visits: 42 }, fetchedAt: old });
    expect(after.mapUsage).toEqual({ data: live.mapUsage, fetchedAt: NOW.toISOString() });
    // Other periods are separate rows.
    expect(await readDashboardSnapshot(db, "7d")).toEqual({ visitors: null, mapUsage: null });
  });

  test("a slower refresh started earlier never overwrites a newer row", async () => {
    const raw = withTable();
    const db = sqliteD1(raw);
    vi.stubEnv("POSTHOG_PERSONAL_API_KEY", "ph-test");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ results: [] }), { status: 200 })));

    await refreshDashboardSnapshot(db, ENV, "30d", NOW);
    await refreshDashboardSnapshot(db, ENV, "30d", new Date(NOW.getTime() - HOUR));

    expect((await readDashboardSnapshot(db, "30d")).mapUsage?.fetchedAt).toBe(NOW.toISOString());
  });
});
