// @vitest-environment node
/**
 * Scoped Events Agent API routes:
 *   GET/POST       /api/agent/events
 *   GET/PATCH      /api/agent/events/[id]
 *   POST           /api/agent/events/[id]/archive
 *   POST/DELETE    /api/agent/events/[id]/flyer
 *   POST           /api/agent/events/translate
 *   GET            /api/agent/geocode
 *
 * Runs the real route handlers, real eventsApiAuth.ts, and real SQLite built
 * from the migration files. Only the Cloudflare context and external Census
 * fetch are mocked. Covers fail-closed token enforcement, constant-time auth
 * failure logging without secret leaks, full CRUD + flyer + translate +
 * geocode flows, audit_log attribution (`events-api`), and cache purges.
 */

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { sqliteD1 } from "@/lib/sqliteD1.testutil";
import { jpegBytes } from "@/lib/eventFlyers.testutil";
import { EVENTS_API_ACTOR } from "@/lib/eventsApiAuth";

const VALID_TOKEN = "a".repeat(48);

const mockGetCloudflareContext = vi.fn();
vi.mock("@/lib/cloudflareContext", () => ({
  getCloudflareContext: (...args: unknown[]) => mockGetCloudflareContext(...args),
}));

const mockGeocodeAddress = vi.fn();
vi.mock("@/lib/censusGeocode", () => ({
  geocodeAddress: (...args: unknown[]) => mockGeocodeAddress(...args),
}));

import { GET as listEvents, POST as createEvent } from "@/app/api/agent/events/route";
import { GET as getEvent, PATCH as patchEvent } from "@/app/api/agent/events/[id]/route";
import { POST as archiveEvent } from "@/app/api/agent/events/[id]/archive/route";
import { POST as uploadFlyer, DELETE as deleteFlyer } from "@/app/api/agent/events/[id]/flyer/route";
import { POST as translateEvent } from "@/app/api/agent/events/translate/route";
import { GET as geocode } from "@/app/api/agent/geocode/route";

let sqlite: Database.Database;
let r2Store: Map<string, Uint8Array>;
let mockAiRun: ReturnType<typeof vi.fn>;
let cacheDelete: ReturnType<typeof vi.fn>;
const originalCaches = (globalThis as { caches?: unknown }).caches;

function freshDb(): Database.Database {
  const db = new Database(":memory:");
  for (const f of [
    "0001_init_admin_schema.sql",
    "0017_auth_events.sql",
    "0018_events.sql",
    "0019_event_flyer.sql",
    "0026_event_venue_and_button.sql",
    "0027_event_submissions.sql",
  ]) {
    db.exec(readFileSync(join(process.cwd(), "migrations", f), "utf-8"));
  }
  return db;
}

function makeR2(): R2Bucket {
  return {
    put: vi.fn(async (key: string, value: ArrayBuffer | Uint8Array) => {
      const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
      r2Store.set(key, bytes);
      return null;
    }),
    get: vi.fn(async (key: string) => {
      const bytes = r2Store.get(key);
      if (!bytes) return null;
      return { arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
    }),
    delete: vi.fn(async (key: string) => {
      r2Store.delete(key);
    }),
  } as unknown as R2Bucket;
}

function req(url: string, method: string, body?: unknown, token: string | null = VALID_TOKEN): NextRequest {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token !== null) headers.Authorization = `Bearer ${token}`;
  return new NextRequest(`https://pueblofoodmap.com${url}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const samplePayload = (over: Record<string, unknown> = {}) => ({
  action: "publish",
  name: "Free Roasted Pueblo Chile",
  name_es: "Chile de Pueblo Asado Gratis",
  host: "PexPeppers Hot Sauce",
  venue_name: "PexPeppers",
  description: "Free 5-lb bag with in-store purchase.",
  starts_at_local: "2026-12-17T11:00",
  ends_at_local: "2026-12-17T15:00",
  address: "2705 Lake Ave, Pueblo, CO 81004",
  lat: 38.223251,
  lng: -104.625204,
  link_url: "https://pexpeppers.com",
  link_label: "website",
  ...over,
});

const auditRows = () =>
  sqlite.prepare("SELECT entity, entity_id, action, actor_email, session_id FROM audit_log ORDER BY id ASC").all();

beforeEach(() => {
  sqlite = freshDb();
  r2Store = new Map();
  mockAiRun = vi.fn().mockResolvedValue({
    response: { name: "Chile Asado", description: "Gratis." },
  });
  mockGeocodeAddress.mockReset();
  mockGeocodeAddress.mockResolvedValue([
    { matchedAddress: "2705 LAKE AVE, PUEBLO, CO, 81004", lat: 38.223251, lng: -104.625204 },
  ]);
  vi.stubEnv("EVENTS_API_TOKEN", VALID_TOKEN);
  mockGetCloudflareContext.mockReset();
  mockGetCloudflareContext.mockResolvedValue({
    env: {
      ADMIN_DB: sqliteD1(sqlite),
      EVENT_FLYERS: makeR2(),
      AI: { run: mockAiRun },
    },
  });
  cacheDelete = vi.fn().mockResolvedValue(true);
  (globalThis as { caches?: unknown }).caches = { default: { delete: cacheDelete } };
});

afterEach(() => {
  (globalThis as { caches?: unknown }).caches = originalCaches;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("EVENTS_API_TOKEN enforcement (fail-closed)", () => {
  test("unset or short EVENTS_API_TOKEN -> 401 and nothing written", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const badConfig of ["", "   ", "short-token"]) {
      vi.stubEnv("EVENTS_API_TOKEN", badConfig);
      const res = await createEvent(req("/api/agent/events", "POST", samplePayload()));
      expect(res.status).toBe(401);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
    vi.unstubAllEnvs();
    const resUnset = await createEvent(req("/api/agent/events", "POST", samplePayload()));
    expect(resUnset.status).toBe(401);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM events").get()).toEqual({ n: 0 });
    expect(warn).toHaveBeenCalled();
  });

  test("missing header, wrong scheme, or wrong token -> 401 and never logs token", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const secretAttempt = "super-secret-wrong-token-value-1234567890";

    const missing = await listEvents(req("/api/agent/events", "GET", undefined, null));
    expect(missing.status).toBe(401);

    const wrongScheme = await createEvent(
      new NextRequest("https://pueblofoodmap.com/api/agent/events", {
        method: "POST",
        headers: { Authorization: `Basic ${secretAttempt}`, "Content-Type": "application/json" },
        body: JSON.stringify(samplePayload()),
      }),
    );
    expect(wrongScheme.status).toBe(401);

    const wrongToken = await createEvent(req("/api/agent/events", "POST", samplePayload(), secretAttempt));
    expect(wrongToken.status).toBe(401);

    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM events").get()).toEqual({ n: 0 });
    const logged = warn.mock.calls.map((c) => String(c[0])).join("\n");
    expect(logged).toContain("events_api_auth_failure");
    expect(logged).not.toContain(secretAttempt);
    expect(logged).not.toContain(VALID_TOKEN);
  });

  test("every agent route rejects unauthenticated calls", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const calls = [
      listEvents(req("/api/agent/events", "GET", undefined, null)),
      createEvent(req("/api/agent/events", "POST", samplePayload(), null)),
      getEvent(req("/api/agent/events/x", "GET", undefined, null), { params: Promise.resolve({ id: "x" }) }),
      patchEvent(req("/api/agent/events/x", "PATCH", samplePayload(), null), { params: Promise.resolve({ id: "x" }) }),
      archiveEvent(req("/api/agent/events/x/archive", "POST", undefined, null), { params: Promise.resolve({ id: "x" }) }),
      uploadFlyer(req("/api/agent/events/x/flyer", "POST", undefined, null), { params: Promise.resolve({ id: "x" }) }),
      deleteFlyer(req("/api/agent/events/x/flyer", "DELETE", {}, null), { params: Promise.resolve({ id: "x" }) }),
      translateEvent(req("/api/agent/events/translate", "POST", { name: "Test" }, null)),
      geocode(req("/api/agent/geocode?q=2705+Lake+Ave", "GET", undefined, null)),
    ];
    const results = await Promise.all(calls);
    for (const res of results) {
      expect(res.status).toBe(401);
    }
  });
});

describe("CRUD lifecycle via /api/agent/events", () => {
  test("create -> get -> list -> patch -> archive works without Origin header and attributes audit_log to events-api", async () => {
    const createRes = await createEvent(req("/api/agent/events", "POST", samplePayload({ action: "save_draft" })));
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { ok: boolean; id: string; updated_at: string; status: string };
    expect(created).toMatchObject({ ok: true, status: "draft" });
    expect(cacheDelete).toHaveBeenCalledTimes(2);

    const getRes = await getEvent(req(`/api/agent/events/${created.id}`, "GET"), {
      params: Promise.resolve({ id: created.id }),
    });
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get("cache-control")).toBe("no-store");
    const fetched = (await getRes.json()) as { ok: boolean; event: Record<string, unknown> };
    expect(fetched.event).toMatchObject({
      id: created.id,
      name: "Free Roasted Pueblo Chile",
      starts_at: "2026-12-17T18:00:00.000Z",
      ends_at: "2026-12-17T22:00:00.000Z",
      created_by: EVENTS_API_ACTOR,
    });

    const listRes = await listEvents(req("/api/agent/events", "GET"));
    expect(listRes.status).toBe(200);
    const listed = (await listRes.json()) as { ok: boolean; events: Array<{ id: string; status: string }> };
    expect(listed.events).toHaveLength(1);
    expect(listed.events[0]).toMatchObject({ id: created.id, status: "draft" });

    // Stale expectedUpdatedAt -> 409
    const conflict = await patchEvent(
      req(`/api/agent/events/${created.id}`, "PATCH", samplePayload({ action: "publish", expectedUpdatedAt: "1999-01-01T00:00:00.000Z" })),
      { params: Promise.resolve({ id: created.id }) },
    );
    expect(conflict.status).toBe(409);

    // Valid publish -> 200
    const pubRes = await patchEvent(
      req(`/api/agent/events/${created.id}`, "PATCH", samplePayload({ action: "publish", expectedUpdatedAt: created.updated_at })),
      { params: Promise.resolve({ id: created.id }) },
    );
    expect(pubRes.status).toBe(200);
    const pub = (await pubRes.json()) as { status: string; updated_at: string };
    expect(pub.status).toBe("published");

    // Archive -> 200
    const archRes = await archiveEvent(
      req(`/api/agent/events/${created.id}/archive`, "POST", { expectedUpdatedAt: pub.updated_at }),
      { params: Promise.resolve({ id: created.id }) },
    );
    expect(archRes.status).toBe(200);

    expect(auditRows()).toEqual([
      { entity: "event", entity_id: created.id, action: "create", actor_email: EVENTS_API_ACTOR, session_id: null },
      { entity: "event", entity_id: created.id, action: "publish", actor_email: EVENTS_API_ACTOR, session_id: null },
      { entity: "event", entity_id: created.id, action: "archive", actor_email: EVENTS_API_ACTOR, session_id: null },
    ]);
  });

  test("ignores submission_id so the scoped token cannot convert public submissions", async () => {
    const res = await createEvent(
      req("/api/agent/events", "POST", samplePayload({ action: "publish", submission_id: "sub-does-not-exist" })),
    );
    expect(res.status).toBe(201);
    const data = (await res.json()) as { status: string };
    expect(data.status).toBe("published");
  });

  test("GET /api/agent/events/[id] returns 404 for unknown id", async () => {
    const res = await getEvent(req("/api/agent/events/missing", "GET"), {
      params: Promise.resolve({ id: "missing" }),
    });
    expect(res.status).toBe(404);
  });
});

describe("flyer, translate, and geocode via /api/agent/*", () => {
  test("uploads JPEG flyer (strips EXIF), stores dimensions & alt, then deletes it", async () => {
    const createRes = await createEvent(req("/api/agent/events", "POST", samplePayload()));
    const created = (await createRes.json()) as { id: string; updated_at: string };

    const bytes = jpegBytes(640, 480);
    const form = new FormData();
    form.set("expectedUpdatedAt", created.updated_at);
    form.set("alt", "Bag of roasted Pueblo chile");
    form.set("alt_es", "Bolsa de chile de Pueblo asado");
    form.set("flyer", new File([bytes.slice()], "chile.jpg", { type: "image/jpeg" }));

    // Build multipart body with explicit Content-Length (same requirement as admin route)
    const tmpReq = new Request("https://pueblofoodmap.com/tmp", { method: "POST", body: form });
    const rawBody = await tmpReq.arrayBuffer();
    const contentType = tmpReq.headers.get("content-type")!;

    const upRes = await uploadFlyer(
      new NextRequest(`https://pueblofoodmap.com/api/agent/events/${created.id}/flyer`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${VALID_TOKEN}`,
          "Content-Type": contentType,
          "Content-Length": String(rawBody.byteLength),
        },
        body: rawBody,
      }),
      { params: Promise.resolve({ id: created.id }) },
    );
    expect(upRes.status).toBe(200);
    const uploaded = (await upRes.json()) as { ok: boolean; updated_at: string; flyer: { width: number; height: number; alt: string } };
    expect(uploaded.ok).toBe(true);
    expect(uploaded.flyer).toMatchObject({ width: 640, height: 480, alt: "Bag of roasted Pueblo chile" });
    expect(r2Store.size).toBe(1);
    const storedBytes = Array.from(r2Store.values())[0];
    expect(new TextDecoder().decode(storedBytes)).not.toContain("GPS_SECRET");

    const delRes = await deleteFlyer(
      req(`/api/agent/events/${created.id}/flyer`, "DELETE", { expectedUpdatedAt: uploaded.updated_at }),
      { params: Promise.resolve({ id: created.id }) },
    );
    expect(delRes.status).toBe(200);
    expect(r2Store.size).toBe(0);
  });

  test("POST /api/agent/events/translate returns Workers AI suggestions", async () => {
    const res = await translateEvent(
      req("/api/agent/events/translate", "POST", { name: "Roasted Chile", description: "Free." }),
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as { ok: boolean; suggestions: Record<string, string> };
    expect(data).toEqual({ ok: true, suggestions: { name_es: "Chile Asado", description_es: "Gratis." } });
  });

  test("GET /api/agent/geocode returns Census matches and 400 when q is empty", async () => {
    const bad = await geocode(req("/api/agent/geocode", "GET"));
    expect(bad.status).toBe(400);

    const ok = await geocode(req("/api/agent/geocode?q=2705+Lake+Ave,+Pueblo,+CO+81004", "GET"));
    expect(ok.status).toBe(200);
    const data = (await ok.json()) as { matches: Array<{ lat: number; lng: number }> };
    expect(data.matches[0]).toMatchObject({ lat: 38.223251, lng: -104.625204 });
    expect(mockGeocodeAddress).toHaveBeenCalledWith("2705 Lake Ave, Pueblo, CO 81004");
  });
});
