// @vitest-environment node
/**
 * Real-SQLite proof for the events table (migrations/0018_events.sql + 0019) and
 * the public feed's query (PUBLIC_EVENTS_SQL, src/lib/events.ts). A fake-D1
 * mock can't catch a wrong WHERE clause, so this runs the actual exported
 * query string against a schema built from the real migration files (same
 * pattern as adminBoxes.sql.test.ts).
 */

import { describe, test, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { sqliteD1 } from "@/lib/sqliteD1.testutil";
import { loadPublicEventById, loadPublicEvents, PUBLIC_EVENT_BY_ID_SQL, PUBLIC_EVENTS_SQL } from "@/lib/events";

function buildDb(): Database.Database {
  const db = new Database(":memory:");
  for (const f of ["0018_events.sql", "0019_event_flyer.sql", "0026_event_venue_and_button.sql"]) db.exec(readFileSync(join(process.cwd(), "migrations", f), "utf-8"));
  return db;
}

function insertEvent(
  db: Database.Database,
  row: { id: string; status: string; startsAt?: string; endsAt: string },
) {
  db.prepare(
    `INSERT INTO events (id, name, starts_at, ends_at, lat, lng, address, status, created_by, updated_by)
     VALUES (?, ?, ?, ?, 38.25, -104.6, '123 Test St', ?, 'a@example.com', 'a@example.com')`,
  ).run(row.id, `Event ${row.id}`, row.startsAt ?? "2026-01-01T00:00:00.000Z", row.endsAt, row.status);
}

const NOW = "2026-10-10T12:00:00.000Z";

describe("PUBLIC_EVENTS_SQL — real SQLite", () => {
  test("returns only published events that have not ended — never drafts, cancelled, archived or ended", () => {
    const db = buildDb();
    insertEvent(db, { id: "live", status: "published", endsAt: "2026-10-11T00:00:00.000Z" });
    insertEvent(db, { id: "draft", status: "draft", endsAt: "2026-10-11T00:00:00.000Z" });
    insertEvent(db, { id: "cancelled", status: "cancelled", endsAt: "2026-10-11T00:00:00.000Z" });
    insertEvent(db, { id: "archived", status: "archived", endsAt: "2026-10-11T00:00:00.000Z" });
    insertEvent(db, { id: "ended", status: "published", endsAt: "2026-10-10T11:59:59.000Z" });

    const rows = db.prepare(PUBLIC_EVENTS_SQL).all(NOW) as { id: string }[];

    expect(rows.map((r) => r.id)).toEqual(["live"]);
  });

  test("an event ending exactly now is over (strictly in the future only)", () => {
    const db = buildDb();
    insertEvent(db, { id: "edge", status: "published", endsAt: NOW });

    expect(db.prepare(PUBLIC_EVENTS_SQL).all(NOW)).toEqual([]);
  });

  test("never selects internal columns", () => {
    const db = buildDb();
    insertEvent(db, { id: "live", status: "published", endsAt: "2026-10-11T00:00:00.000Z" });

    const row = db.prepare(PUBLIC_EVENTS_SQL).get(NOW) as Record<string, unknown>;

    // flyer_key IS selected (the loaders fold it into `flyer`); that it never
    // reaches the public JSON is asserted in events.flyer.sql.test.ts.
    for (const internal of ["created_by", "updated_by", "created_at", "updated_at", "status", "cancel_note"]) {
      expect(row).not.toHaveProperty(internal);
    }
  });

  test("the table refuses an event that ends before it starts, and an unknown status", () => {
    const db = buildDb();
    expect(() => insertEvent(db, { id: "x", status: "published", startsAt: "2026-10-12T00:00:00.000Z", endsAt: "2026-10-11T00:00:00.000Z" })).toThrow();
    expect(() => insertEvent(db, { id: "y", status: "live", endsAt: "2026-10-11T00:00:00.000Z" })).toThrow();
  });
});

// ─── Public flyer reads & visibility rules (#760) ───────────────────────────

describe("public flyer reads (#760)", () => {
  const NOW_DATE = new Date("2026-10-10T12:00:00.000Z");
  const KEY = "evt-1/22222222-2222-4222-8222-222222222222.jpg";

  function buildFlyerD1() {
    const db = buildDb();
    db.prepare(
      `INSERT INTO events (id, name, starts_at, ends_at, lat, lng, address, status, flyer_key, created_by, updated_by)
       VALUES ('evt-1', 'E', '2026-10-11T00:00:00.000Z', '2026-10-11T04:00:00.000Z', 38.25, -104.6, 'x', 'published', ?, 'a', 'a')`,
    ).run(KEY);
    db.prepare("UPDATE events SET flyer_width = 300, flyer_height = 420, flyer_alt = 'Flyer', flyer_alt_es = 'Volante' WHERE id = 'evt-1'").run();
    return sqliteD1(db);
  }

  test("feed and detail expose a flyer object with a site path, size and alt texts, never the raw key", async () => {
    const d1 = buildFlyerD1();
    const expected = {
      src: "/api/public/events/evt-1/flyer/22222222-2222-4222-8222-222222222222.jpg",
      width: 300,
      height: 420,
      alt: "Flyer",
      alt_es: "Volante",
    };

    const [feedEvent] = await loadPublicEvents(d1, NOW_DATE);
    const detail = await loadPublicEventById(d1, "evt-1");

    expect(feedEvent.flyer).toEqual(expected);
    expect(detail?.flyer).toEqual(expected);
    for (const e of [feedEvent, detail]) expect(e).not.toHaveProperty("flyer_key");
  });

  test("an event without a flyer has flyer null", async () => {
    const d1 = buildFlyerD1();
    await d1.prepare("UPDATE events SET flyer_key = NULL").run();
    expect((await loadPublicEvents(d1, NOW_DATE))[0].flyer).toBeNull();
  });

  test("by id: published (even ended) and cancelled are readable, never draft or archived", () => {
    const db = buildDb();
    const rows = [
      { id: "live", status: "published", endsAt: "2026-10-11T00:00:00.000Z" },
      { id: "draft", status: "draft", endsAt: "2026-10-11T00:00:00.000Z" },
      { id: "cancelled", status: "cancelled", endsAt: "2026-10-11T00:00:00.000Z" },
      { id: "archived", status: "archived", endsAt: "2026-10-11T00:00:00.000Z" },
      { id: "ended", status: "published", endsAt: "2026-10-10T11:59:59.000Z" },
      { id: "edge", status: "published", endsAt: NOW_DATE.toISOString() },
    ];
    for (const r of rows) insertEvent(db, r);
    const found = (id: string) => db.prepare(PUBLIC_EVENT_BY_ID_SQL).get(id) !== undefined;
    expect(["live", "ended", "edge", "cancelled"].map(found)).toEqual([true, true, true, true]);
    expect(["draft", "archived", "nope"].map(found)).toEqual([false, false, false]);
  });

  test("database errors propagate to the route (which turns them into its degraded answer)", async () => {
    const boom = async () => {
      throw new Error("D1_ERROR: network connection lost");
    };
    const failing = { prepare: () => ({ bind: () => ({ all: boom, first: boom }) }) } as unknown as D1Database;
    await expect(loadPublicEvents(failing, NOW_DATE)).rejects.toThrow("network connection lost");
    await expect(loadPublicEventById(failing, "evt-1")).rejects.toThrow("network connection lost");
  });
});
