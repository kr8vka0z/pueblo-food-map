/**
 * Auth-guard + not-found regression test for the /admin/venues/[id]/edit
 * Server Component page (#255) — mirrors src/app/(site)/admin/venues/new/page.test.tsx's own
 * rationale: this page has its own getAdminDb() -> forbidden()/notFound()
 * fail-closed wiring that nothing else pins, so a future edit routing
 * around it wouldn't fail red without this test.
 *
 * @/components/AddVenueForm and @/components/ArchiveVenueButton are mocked
 * to lightweight stubs — their own behavior is covered by their own test
 * files; this file only proves the page's auth gate, not-found handling,
 * and prop wiring (venueId + mapped initialValues reach AddVenueForm;
 * id/name/status reach ArchiveVenueButton).
 *
 * Every call below now supplies `searchParams` — the page's signature
 * requires it (mirrors the real Next.js contract; unlike
 * new/page.tsx, this page has no pre-existing no-arg test call to keep
 * working, so there was no reason to make it optional here).
 *
 * #673: the page now also calls getCloudflareContext() (to compute
 * isStaging for displayStatusOf, same as /admin/places's page.test.tsx)
 * for any venue it finds — mocked below to production
 * (BETTER_AUTH_RP_ID undefined) since none of these fixtures use
 * status: "published", so displayStatusOf never reaches the
 * live_edits_waiting branch that would need it — the audit_log/
 * change_proposals queries that branch adds are covered separately in
 * page.waitingToPublish.test.tsx (new file — see that file's own header
 * for why).
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { AccessDeniedError } from "@/lib/adminOrigin";
import type { AdminVenueRow } from "@/types/venue";

const mockGetAdminDb = vi.fn();
vi.mock("@/lib/adminDb", () => ({
  getAdminDb: (...args: unknown[]) => mockGetAdminDb(...args),
}));

const mockGetCloudflareContext = vi.fn();
mockGetCloudflareContext.mockResolvedValue({ env: { BETTER_AUTH_RP_ID: undefined } });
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
  notFound: vi.fn(() => {
    throw new Error("NOT_FOUND_CALLED");
  }),
}));

vi.mock("@/lib/logger", () => ({
  logAdminAuthFailure: vi.fn(),
}));

vi.mock("@/components/AddVenueForm", () => ({
  default: (props: { venueId?: string; initialValues?: { name?: string }; readOnly?: boolean }) => (
    <div
      data-testid="add-venue-form-stub"
      data-venue-id={props.venueId}
      data-name={props.initialValues?.name}
      data-read-only={String(props.readOnly === true)}
    />
  ),
}));

vi.mock("@/components/ArchiveVenueButton", () => ({
  default: (props: { venueId: string; venueName: string; alreadyArchived: boolean }) => (
    <div
      data-testid="archive-button-stub"
      data-venue-id={props.venueId}
      data-name={props.venueName}
      data-already-archived={String(props.alreadyArchived)}
    />
  ),
}));

vi.mock("@/components/BoxCheckinsAdminPanel", () => ({
  default: (props: { checkins: Array<{ id: number }> }) => (
    <div data-testid="box-checkins-panel-stub" data-count={props.checkins.length} />
  ),
}));

import EditVenuePage, { generateMetadata } from "@/app/(site)/admin/venues/[id]/edit/page";
import { forbidden, notFound } from "next/navigation";
import { logAdminAuthFailure } from "@/lib/logger";

function makeRow(overrides: Partial<AdminVenueRow> = {}): AdminVenueRow {
  return {
    id: "manual-abc",
    name: "Eastside Pantry",
    category: "pantry",
    lat: 38.25,
    lng: -104.6,
    address: "123 Test St, Pueblo, CO",
    hours_weekly: null,
    hours_irregular: null,
    accepts_snap: null,
    accepts_wic: null,
    phone: null,
    email: null,
    url: null,
    notes: null,
    operator: null,
    source: "Manual entry",
    last_verified: "2026-07-03",
    status: "draft",
    source_type: "manual",
    outside_county: 0,
    created_at: "2026-07-01T00:00:00.000Z",
    created_by: "admin@pueblofoodmap.com",
    updated_at: "2026-07-01T00:00:00.000Z",
    updated_by: "admin@pueblofoodmap.com",
    published_at: null,
    published_by: null,
    ...overrides,
  };
}

function mockDbReturning(row: AdminVenueRow | null) {
  mockGetAdminDb.mockResolvedValue({
    db: { prepare: () => ({ bind: () => ({ first: async () => row }) }) },
    identity: { email: "admin@example.com" },
  });
}

describe("EditVenuePage — auth guard, not-found, and prop wiring", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  test("success: renders the signed-in email, the form (with venueId + mapped values), and the archive button", async () => {
    mockDbReturning(makeRow());

    render(
      await EditVenuePage({
        params: Promise.resolve({ id: "manual-abc" }),
        searchParams: Promise.resolve({}),
      }),
    );

    expect(screen.getByText("admin@example.com")).toBeDefined();
    const formStub = screen.getByTestId("add-venue-form-stub");
    expect(formStub.getAttribute("data-venue-id")).toBe("manual-abc");
    expect(formStub.getAttribute("data-name")).toBe("Eastside Pantry");

    const archiveStub = screen.getByTestId("archive-button-stub");
    expect(archiveStub.getAttribute("data-venue-id")).toBe("manual-abc");
    expect(archiveStub.getAttribute("data-name")).toBe("Eastside Pantry");
    expect(archiveStub.getAttribute("data-already-archived")).toBe("false");

    expect(forbidden).not.toHaveBeenCalled();
    expect(notFound).not.toHaveBeenCalled();
  });

  test("an already-archived venue passes alreadyArchived=true to ArchiveVenueButton", async () => {
    mockDbReturning(makeRow({ status: "archived" }));

    render(
      await EditVenuePage({
        params: Promise.resolve({ id: "manual-abc" }),
        searchParams: Promise.resolve({}),
      }),
    );

    expect(screen.getByTestId("archive-button-stub").getAttribute("data-already-archived")).toBe("true");
    // Nothing dangerous is left on a removed place, so no Danger zone heading over the line.
    expect(screen.queryByRole("heading", { name: "Danger zone" })).toBeNull();
  });

  // #992: a removed place can't be changed, so its form is read-only and its title says Removed.
  test("an archived venue gets a read-only form and the Removed tag", async () => {
    mockDbReturning(makeRow({ status: "archived" }));

    render(
      await EditVenuePage({
        params: Promise.resolve({ id: "manual-abc" }),
        searchParams: Promise.resolve({}),
      }),
    );

    expect(screen.getByTestId("add-venue-form-stub").getAttribute("data-read-only")).toBe("true");
    expect(screen.getByText("Removed")).toBeDefined();
  });

  test("a live-path venue's form is editable", async () => {
    mockDbReturning(makeRow());

    render(
      await EditVenuePage({
        params: Promise.resolve({ id: "manual-abc" }),
        searchParams: Promise.resolve({}),
      }),
    );

    expect(screen.getByTestId("add-venue-form-stub").getAttribute("data-read-only")).toBe("false");
  });

  test("no venue with that id -> notFound() fires", async () => {
    mockDbReturning(null);

    await expect(
      EditVenuePage({
        params: Promise.resolve({ id: "manual-missing" }),
        searchParams: Promise.resolve({}),
      }),
    ).rejects.toThrow("NOT_FOUND_CALLED");
    expect(notFound).toHaveBeenCalledTimes(1);
  });

  test("access denied -> fails closed: forbidden() fires and the denial is logged", async () => {
    // "not_allowlisted" stands in for any AccessDeniedError reason OTHER
    // than "no_session" here — this test proves the generic forbidden()/403
    // branch, not this specific reason (see adminAuthErrors.ts).
    mockGetAdminDb.mockRejectedValue(new AccessDeniedError("not_allowlisted"));

    await expect(
      EditVenuePage({
        params: Promise.resolve({ id: "manual-abc" }),
        searchParams: Promise.resolve({}),
      }),
    ).rejects.toThrow("FORBIDDEN_CALLED");

    expect(logAdminAuthFailure).toHaveBeenCalledWith("not_allowlisted");
    expect(forbidden).toHaveBeenCalledTimes(1);
    expect(notFound).not.toHaveBeenCalled();
  });

  test("unexpected error -> re-thrown, not swallowed; forbidden()/notFound() and the logger are untouched", async () => {
    mockGetAdminDb.mockRejectedValue(new Error("boom"));

    await expect(
      EditVenuePage({
        params: Promise.resolve({ id: "manual-abc" }),
        searchParams: Promise.resolve({}),
      }),
    ).rejects.toThrow("boom");

    expect(forbidden).not.toHaveBeenCalled();
    expect(notFound).not.toHaveBeenCalled();
    expect(logAdminAuthFailure).not.toHaveBeenCalled();
  });
});

describe("EditVenuePage — blessing box check-ins panel (slice 2)", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  /** Matches the page's real call chain for a blessing_box venue: a venues
   *  SELECT, then (only when the venue is a blessing_box) a box_checkins
   *  SELECT via .all() — dispatched on SQL text. */
  function makeBoxCheckinsDb(
    venueRow: AdminVenueRow | null,
    checkinRows: Array<{ id: number }> | (() => never),
  ) {
    return {
      prepare: (sql: string) => ({
        bind: () => ({
          first: async () => {
            if (sql.includes("FROM venues")) return venueRow;
            return venueRow;
          },
          all: async () => {
            if (!sql.includes("box_checkins")) return { results: [] };
            if (typeof checkinRows === "function") return checkinRows();
            return { results: checkinRows };
          },
        }),
      }),
    } as unknown as object;
  }

  test("a blessing_box venue renders the check-ins panel with the loaded rows", async () => {
    mockGetAdminDb.mockResolvedValue({
      db: makeBoxCheckinsDb(makeRow({ category: "blessing_box" }), [{ id: 1 }, { id: 2 }, { id: 3 }]),
      identity: { email: "admin@example.com" },
    });

    render(
      await EditVenuePage({
        params: Promise.resolve({ id: "manual-abc" }),
        searchParams: Promise.resolve({}),
      }),
    );

    // A heading, not plain text: the #992 jump link under the title also says Check-ins.
    expect(screen.getByRole("heading", { level: 3, name: "Check-ins" })).toBeDefined();
    expect(screen.getByTestId("box-checkins-panel-stub").getAttribute("data-count")).toBe("3");
  });

  // #992: the map link only shows for a place the public map really serves. A draft
  // missing from the published snapshot has no map page; a box is live with no Publish.
  test.each([
    ["a draft place not in the published snapshot", makeRow({ id: "manual-not-published" }), false],
    ["a blessing box", makeRow({ id: "manual-not-published", category: "blessing_box" }), true],
  ])("See it on the map: %s -> shown %s", async (_name, row, shown) => {
    mockGetAdminDb.mockResolvedValue({ db: makeBoxCheckinsDb(row, []), identity: { email: "admin@example.com" } });

    render(
      await EditVenuePage({
        params: Promise.resolve({ id: row.id }),
        searchParams: Promise.resolve({}),
      }),
    );

    expect(screen.queryByRole("link", { name: "See it on the map" }) !== null).toBe(shown);
  });

  // #926 heading rule: the page title is the one h2; every section under it is an h3.
  test("heading levels: the title is the only h2, and each section is an h3", async () => {
    mockGetAdminDb.mockResolvedValue({
      db: makeBoxCheckinsDb(makeRow({ category: "blessing_box" }), []),
      identity: { email: "admin@example.com" },
    });

    render(
      await EditVenuePage({
        params: Promise.resolve({ id: "manual-abc" }),
        searchParams: Promise.resolve({}),
      }),
    );

    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([expect.stringMatching(/^Edit /)]);
    for (const name of ["Check-ins", "Host alert emails", "Danger zone"]) {
      expect(screen.getByRole("heading", { level: 3, name })).toBeDefined();
    }
  });

  test("an ordinary (non-box) venue renders no check-ins panel, and box_checkins is never queried", async () => {
    const throwIfCalled = () => {
      throw new Error("box_checkins should never be queried for a non-blessing_box venue");
    };
    mockGetAdminDb.mockResolvedValue({
      db: makeBoxCheckinsDb(makeRow({ category: "pantry" }), throwIfCalled),
      identity: { email: "admin@example.com" },
    });

    render(
      await EditVenuePage({
        params: Promise.resolve({ id: "manual-abc" }),
        searchParams: Promise.resolve({}),
      }),
    );

    expect(screen.queryByText("Check-ins")).toBeNull();
    expect(screen.queryByTestId("box-checkins-panel-stub")).toBeNull();
  });

  test("a D1 failure reading box_checkins degrades to an empty panel, never crashes the page", async () => {
    mockGetAdminDb.mockResolvedValue({
      db: makeBoxCheckinsDb(makeRow({ category: "blessing_box" }), () => {
        throw new Error("D1 unavailable");
      }),
      identity: { email: "admin@example.com" },
    });

    render(
      await EditVenuePage({
        params: Promise.resolve({ id: "manual-abc" }),
        searchParams: Promise.resolve({}),
      }),
    );

    expect(screen.getByTestId("box-checkins-panel-stub").getAttribute("data-count")).toBe("0");
  });
});

// #992 D2-13: the tab names the place, but only for a signed-in admin; a
// refused session (or a missing row) gets the plain title, never the name.
describe("EditVenuePage — tab title", () => {
  test.each([
    ["a signed-in admin", () => mockDbReturning(makeRow()), "Edit Eastside Pantry · PFM Admin"],
    ["a refused session", () => mockGetAdminDb.mockRejectedValue(new AccessDeniedError("no_session")), "Edit place · PFM Admin"],
    ["an unknown id", () => mockDbReturning(null), "Edit place · PFM Admin"],
  ])("%s", async (_label, arrange, title) => {
    arrange();
    const meta = await generateMetadata({ params: Promise.resolve({ id: "manual-abc" }) });
    expect(meta.title).toEqual({ absolute: title });
  });
});
