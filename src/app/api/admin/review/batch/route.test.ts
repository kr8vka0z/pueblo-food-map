// @vitest-environment node
/**
 * POST /api/admin/review/batch (#992) against real SQLite built from every
 * migration: items apply in order through the single routes' own functions,
 * one stale or throwing item never stops the rest, and a bad request applies
 * nothing.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { NextRequest } from "next/server";
import { AccessDeniedError, ADMIN_ORIGIN } from "@/lib/adminOrigin";
import { sqliteD1 } from "@/lib/sqliteD1.testutil";

const mockGetCloudflareContext = vi.fn();
vi.mock("@/lib/cloudflareContext", () => ({
  getCloudflareContext: (...args: unknown[]) => mockGetCloudflareContext(...args),
}));
const mockRequireAdminSession = vi.fn();
vi.mock("@/lib/adminSession", () => ({
  requireAdminSession: (...args: unknown[]) => mockRequireAdminSession(...args),
}));

import { POST } from "@/app/api/admin/review/batch/route";

let db: Database.Database;

beforeEach(() => {
  db = new Database(":memory:");
  const dir = join(process.cwd(), "migrations");
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) db.exec(readFileSync(join(dir, f), "utf-8"));
  db.prepare(
    `INSERT INTO venues (id, name, category, lat, lng, address, source, last_verified, status, source_type, created_by, updated_by)
     VALUES ('v1', 'Agape', 'pantry', 38.2, -104.6, '1 Main St, Pueblo, CO', 'manual', '2026-05-14', 'published', 'manual', 'seed', 'seed')`,
  ).run();
  const proposal = db.prepare(
    `INSERT INTO change_proposals (id, source, target_venue_id, change_type, proposed_diff, diff_hash, run_id, status) VALUES (?, 'plentiful', 'v1', 'update', ?, ?, 'r', ?)`,
  );
  const diff = (phone: string) => JSON.stringify({ before: { phone: null }, after: { phone }, fields_changed: ["phone"] });
  proposal.run(1, diff("719-555-0100"), "h1", "pending");
  // A different phone, so approving 1 does not supersede it as a duplicate card.
  proposal.run(2, diff("719-555-0199"), "h2", "pending");
  proposal.run(3, diff("719-555-0100"), "h3", "superseded");
  const submission = db.prepare(`INSERT INTO public_submissions (id, kind, payload, target_venue_id) VALUES (?, 'closure', '{}', 'v1')`);
  submission.run(10);
  submission.run(11);
  mockGetCloudflareContext.mockResolvedValue({ env: { ADMIN_DB: sqliteD1(db) } });
  mockRequireAdminSession.mockReset();
  mockRequireAdminSession.mockResolvedValue({ email: "admin@pueblofoodmap.com", sessionId: "sess-1" });
});

function post(body: unknown, origin: string | null = ADMIN_ORIGIN) {
  return POST(
    new NextRequest("https://pueblofoodmap.com/api/admin/review/batch", {
      method: "POST",
      headers: origin ? { Origin: origin } : {},
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

const statuses = () => ({
  proposals: db.prepare("SELECT id, status FROM change_proposals ORDER BY id").all(),
  submissions: db.prepare("SELECT id, status FROM public_submissions ORDER BY id").all(),
  phone: (db.prepare("SELECT phone FROM venues WHERE id = 'v1'").get() as { phone: string | null }).phone,
});

describe("POST /api/admin/review/batch", () => {
  it("applies a mixed batch in order, reports each item, and a stale item does not stop the rest", async () => {
    const res = await post({
      actions: [
        { kind: "proposal", id: 1, action: "approve" },
        { kind: "proposal", id: 3, action: "approve" },
        { kind: "submission", id: 10, action: "done", reason: "ignored" },
        { kind: "proposal", id: 2, action: "reject", reason: "  not this one  " },
        { kind: "submission", id: 11, action: "reject", reason: "spam" },
      ],
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      results: [
        { kind: "proposal", id: 1, ok: true, targetVenueId: "v1", changeType: "update" },
        { kind: "proposal", id: 3, ok: false, error: "stale", handled: true, message: expect.any(String) },
        { kind: "submission", id: 10, ok: true },
        { kind: "proposal", id: 2, ok: true },
        { kind: "submission", id: 11, ok: true },
      ],
    });
    expect(statuses()).toEqual({
      proposals: [
        { id: 1, status: "approved" },
        { id: 2, status: "rejected" },
        { id: 3, status: "superseded" },
      ],
      submissions: [
        { id: 10, status: "approved" },
        { id: 11, status: "rejected" },
      ],
      phone: "719-555-0100",
    });
    // Rejection memory: the refresh pipeline matches rejected rows on these three.
    expect(db.prepare("SELECT source, target_venue_id, diff_hash, review_reason FROM change_proposals WHERE id = 2").get()).toEqual({
      source: "plentiful",
      target_venue_id: "v1",
      diff_hash: "h2",
      review_reason: "not this one",
    });
    expect(db.prepare("SELECT review_reason FROM public_submissions WHERE id = 11").get()).toEqual({ review_reason: "spam" });
    // The approve and the done each wrote their audit row under this session.
    expect(db.prepare("SELECT action, session_id FROM audit_log ORDER BY id").all()).toEqual([
      { action: "update", session_id: "sess-1" },
      { action: "update", session_id: "sess-1" },
    ]);
  });

  it("an item that throws is reported and later items still run", async () => {
    const shim = sqliteD1(db);
    const prepare = shim.prepare.bind(shim);
    shim.prepare = (sql: string) => {
      if (sql.startsWith("SELECT * FROM change_proposals")) throw new Error("D1 down");
      return prepare(sql);
    };
    mockGetCloudflareContext.mockResolvedValue({ env: { ADMIN_DB: shim } });

    const res = await post({
      actions: [
        { kind: "proposal", id: 1, action: "approve" },
        { kind: "submission", id: 10, action: "done" },
      ],
    });

    expect((await res.json()).results).toEqual([
      { kind: "proposal", id: 1, ok: false, error: "internal_error" },
      { kind: "submission", id: 10, ok: true },
    ]);
    expect(statuses().submissions[0]).toEqual({ id: 10, status: "approved" });
  });

  it("a resent submission already reviewed is handled; a missing id or a still-pending non-closure is a plain failure", async () => {
    db.prepare(`INSERT INTO public_submissions (id, kind, payload) VALUES (12, 'new_venue', '{}')`).run();
    const first = [
      { kind: "submission", id: 10, action: "done" },
      { kind: "submission", id: 11, action: "reject" },
    ];
    await post({ actions: first });

    const res = await post({
      actions: [...first, { kind: "submission", id: 99, action: "reject" }, { kind: "submission", id: 12, action: "done" }],
    });
    expect((await res.json()).results.map((r: { ok: boolean; handled?: boolean }) => [r.ok, r.handled])).toEqual([
      [false, true],
      [false, true],
      [false, undefined],
      [false, undefined],
    ]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log").get()).toEqual({ n: 1 });
  });

  const valid = { kind: "submission", id: 10, action: "done" };
  it.each([
    ["not JSON", "{nope"],
    ["no actions", {}],
    ["empty actions", { actions: [] }],
    ["more than 100 actions", { actions: Array.from({ length: 101 }, (_, i) => ({ kind: "proposal", id: i + 1, action: "reject" })) }],
    ["an unknown kind", { actions: [valid, { kind: "venue", id: 1, action: "approve" }] }],
    ["an action the kind does not have", { actions: [valid, { kind: "proposal", id: 1, action: "done" }] }],
    ["a zero id", { actions: [valid, { kind: "proposal", id: 0, action: "approve" }] }],
    ["a string id", { actions: [valid, { kind: "proposal", id: "1", action: "approve" }] }],
    ["a duplicate (kind, id)", { actions: [valid, { kind: "submission", id: 10, action: "reject" }] }],
    ["a non-string reason", { actions: [valid, { kind: "proposal", id: 1, action: "reject", reason: 5 }] }],
  ])("%s is a 400 and applies nothing", async (_label, body) => {
    const before = statuses();
    const res = await post(body);
    expect(res.status).toBe(400);
    expect((await res.json()).ok).toBe(false);
    expect(statuses()).toEqual(before);
  });

  it("the same id under the other kind is not a duplicate", async () => {
    const res = await post({ actions: [{ kind: "proposal", id: 10, action: "reject" }, valid] });
    expect(res.status).toBe(200);
  });

  it.each([
    ["no session", 401, () => mockRequireAdminSession.mockRejectedValue(new AccessDeniedError("no_session")), ADMIN_ORIGIN],
    ["a foreign Origin", 403, () => {}, "https://evil.example.com"],
    ["no Origin", 403, () => {}, null],
  ])("%s is refused with %i and applies nothing", async (_label, status, arrange, origin) => {
    arrange();
    const before = statuses();
    const res = await post({ actions: [valid] }, origin);
    expect(res.status).toBe(status);
    expect(statuses()).toEqual(before);
  });
});
