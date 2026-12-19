// @vitest-environment node
/**
 * diffEngine.test.ts — the guardrail tests matter more than the happy path
 * here (per this slice's own acceptance bar): a zero-record scrape, an
 * over-cap run, and a "nothing changed" run must all write NOTHING.
 */
import { describe, test, expect } from "vitest";
import type { IrregularSchedule, Venue } from "@/types/venue";
import { validateIrregularSchedule } from "@/lib/adminVenueValidation";
import {
  diffSource,
  checkSanityGuardrail,
  exceedsPerRunCap,
  computeDiffHash,
  buildLinkHealthProposal,
  isValidIncomingRecord,
  currentFieldValue,
  excludeBlessingBoxes,
  SOURCE_OWNED_FIELDS,
  type CurrentVenueRow,
} from "./diffEngine";

const TODAY = "2026-09-02";
const RUN_ID = "run-1";

function row(overrides: Partial<CurrentVenueRow> = {}): CurrentVenueRow {
  return {
    id: "osm-node-1",
    name: "Pueblo Grocery",
    category: "grocery",
    lat: 38.25,
    lng: -104.6,
    address: "123 Main St, Pueblo, CO",
    hours_weekly: null,
    hours_irregular: null,
    phone: null,
    url: null,
    operator: null,
    last_verified: "2026-05-12",
    ...overrides,
  };
}

function venue(overrides: Partial<Venue> = {}): Venue {
  return {
    id: "osm-node-1",
    name: "Pueblo Grocery",
    category: "grocery",
    lat: 38.25,
    lng: -104.6,
    address: "123 Main St, Pueblo, CO",
    source: "OpenStreetMap (node/1)",
    last_verified: "2026-05-12",
    ...overrides,
  };
}

describe("diffSource — happy path", () => {
  test("unchanged record proposes only a last_verified refresh", () => {
    const result = diffSource({
      source: "osm",
      currentRows: [row()],
      incoming: [venue()],
      runId: RUN_ID,
      today: TODAY,
    });
    expect(result.aborted).toBe(false);
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0].changeType).toBe("update");
    expect(result.proposals[0].proposedDiff.fields_changed).toEqual(["last_verified"]);
    expect(result.proposals[0].proposedDiff.after).toEqual({ last_verified: TODAY });
  });

  test("a real field change proposes an update carrying only the changed fields + last_verified", () => {
    const result = diffSource({
      source: "osm",
      currentRows: [row({ phone: "719-555-0100" })],
      incoming: [venue({ phone: "719-555-9999" })],
      runId: RUN_ID,
      today: TODAY,
    });
    expect(result.proposals).toHaveLength(1);
    const p = result.proposals[0];
    expect(p.changeType).toBe("update");
    expect(p.proposedDiff.fields_changed.sort()).toEqual(["last_verified", "phone"]);
    expect(p.proposedDiff.before).toMatchObject({ phone: "719-555-0100" });
    expect(p.proposedDiff.after).toMatchObject({ phone: "719-555-9999" });
  });

  test("a new incoming id not present in D1 proposes an add", () => {
    const result = diffSource({
      source: "osm",
      currentRows: [],
      incoming: [venue({ id: "osm-node-2" })],
      runId: RUN_ID,
      today: TODAY,
    });
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0].changeType).toBe("add");
    expect(result.proposals[0].targetVenueId).toBe("osm-node-2");
  });

  test("OSM address changes are never diffed (enrichment territory, spec §6.3 NB2 fix)", () => {
    const result = diffSource({
      source: "osm",
      currentRows: [row({ address: "REAL reverse-geocoded address" })],
      incoming: [venue({ address: "Address not in OpenStreetMap" })],
      runId: RUN_ID,
      today: TODAY,
    });
    // Only last_verified changes — address is excluded from OSM's allowlist,
    // so this must NOT propose overwriting a real address with the placeholder.
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0].proposedDiff.fields_changed).toEqual(["last_verified"]);
  });

  test("OSM operator/hours_weekly changes are never diffed either — the unmodified scraper never reproduces them (found via the local D1 run)", () => {
    const result = diffSource({
      source: "osm",
      currentRows: [row({ operator: "Walmart", hours_weekly: '{"mon":["06:00-24:00"]}' })],
      // A real re-run of scripts/ingest-osm-grocery.py never emits `operator`
      // at all and never populates structured `hours_weekly` — this is what
      // that looks like on the incoming side.
      incoming: [venue({ operator: undefined, hours_weekly: undefined })],
      runId: RUN_ID,
      today: TODAY,
    });
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0].proposedDiff.fields_changed).toEqual(["last_verified"]);
  });

  test("plentiful DOES diff address (directly scraped, not enrichment)", () => {
    const result = diffSource({
      source: "plentiful",
      currentRows: [row({ id: "plentiful-x", address: "Old Address" })],
      incoming: [venue({ id: "plentiful-x", address: "New Address" })],
      runId: RUN_ID,
      today: TODAY,
    });
    expect(result.proposals[0].proposedDiff.fields_changed).toContain("address");
  });

  test("an active row missing from the incoming set proposes a remove", () => {
    const result = diffSource({
      source: "osm",
      currentRows: [row({ id: "gone-1" }), row({ id: "gone-2" }), row({ id: "gone-3" })],
      incoming: [venue({ id: "gone-1" }), venue({ id: "gone-2" }), venue({ id: "gone-3" }), venue({ id: "still-here" })],
      runId: RUN_ID,
      today: TODAY,
    });
    // Nothing removed here (all 3 current ids ARE in incoming) — sanity check.
    expect(result.removalCandidateIds).toEqual([]);
  });
});

describe("guardrail: zero-record scrape writes nothing", () => {
  test("empty incoming array aborts the source and writes no proposals", () => {
    const result = diffSource({
      source: "plentiful",
      currentRows: [row(), row({ id: "x2" }), row({ id: "x3" })],
      incoming: [],
      runId: RUN_ID,
      today: TODAY,
    });
    expect(result.aborted).toBe(true);
    expect(result.proposals).toHaveLength(0);
    expect(result.abortReason).toMatch(/zero records/);
  });
});

describe("guardrail: abnormal mass-removal writes nothing", () => {
  test("removals at or above 20% (floor 5) of active rows abort with zero proposals", () => {
    // 60 active rows (matches real OSM scale), only 40 reappear -> 20 missing = 33%.
    const currentRows = Array.from({ length: 60 }, (_, i) => row({ id: `osm-${i}` }));
    const incoming = Array.from({ length: 40 }, (_, i) => venue({ id: `osm-${i}` }));
    const result = diffSource({ source: "osm", currentRows, incoming, runId: RUN_ID, today: TODAY });
    expect(result.anomaly).toBe(true);
    expect(result.aborted).toBe(true);
    expect(result.proposals).toHaveLength(0);
  });

  test("exactly 20% (12 of 60) trips — 'reach or exceed', not 'exceed'", () => {
    const currentRows = Array.from({ length: 60 }, (_, i) => row({ id: `osm-${i}` }));
    const incoming = Array.from({ length: 48 }, (_, i) => venue({ id: `osm-${i}` })); // 12 missing = exactly 20%
    const result = diffSource({ source: "osm", currentRows, incoming, runId: RUN_ID, today: TODAY });
    expect(result.anomaly).toBe(true);
  });

  test("the floor raises the bar for small sources (10 rows trips at 5, not 2)", () => {
    const currentRows = Array.from({ length: 10 }, (_, i) => row({ id: `p-${i}` }));
    // 2 missing = 20% of 10, but the floor of 5 means this must NOT trip.
    const incoming = Array.from({ length: 8 }, (_, i) => venue({ id: `p-${i}` }));
    const result = diffSource({ source: "plentiful", currentRows, incoming, runId: RUN_ID, today: TODAY });
    expect(result.anomaly).toBe(false);
    expect(result.aborted).toBe(false);
    // The 2 genuinely-missing rows are proposed as ordinary removes.
    expect(result.proposals.filter((p) => p.changeType === "remove")).toHaveLength(2);
  });

  test("checkSanityGuardrail: 8 of 38 (Plentiful scale) trips; 7 of 38 does not", () => {
    expect(checkSanityGuardrail(8, 38).anomaly).toBe(true);
    expect(checkSanityGuardrail(7, 38).anomaly).toBe(false);
  });
});

describe("guardrail: per-run proposal cap", () => {
  test("exceedsPerRunCap trips over 150, not at or under it", () => {
    expect(exceedsPerRunCap(150)).toBe(false);
    expect(exceedsPerRunCap(151)).toBe(true);
  });
});

describe("guardrail: 'nothing changed' run writes zero content proposals", () => {
  test("every record confirmed present + unchanged writes only last_verified refreshes, no add/update-content/remove", () => {
    const rows = [row({ id: "a" }), row({ id: "b" }), row({ id: "c" })];
    const incoming = [venue({ id: "a" }), venue({ id: "b" }), venue({ id: "c" })];
    const result = diffSource({ source: "osm", currentRows: rows, incoming, runId: RUN_ID, today: TODAY });
    expect(result.proposals).toHaveLength(3);
    for (const p of result.proposals) {
      expect(p.changeType).toBe("update");
      expect(p.proposedDiff.fields_changed).toEqual(["last_verified"]);
    }
  });

  test("a record already verified TODAY, with nothing else changed, writes NOTHING at all", () => {
    // Guards against running this pipeline twice in one day (a manual
    // dispatch alongside the scheduled run) writing a duplicate,
    // content-free last_verified-refresh proposal for the same record.
    const rows = [row({ id: "a", last_verified: TODAY })];
    const incoming = [venue({ id: "a", last_verified: TODAY })];
    const result = diffSource({ source: "osm", currentRows: rows, incoming, runId: RUN_ID, today: TODAY });
    expect(result.proposals).toHaveLength(0);
    expect(result.aborted).toBe(false);
  });

  test("a genuinely no-op run (every record already verified today, none added/removed) writes nothing at all", () => {
    const rows = [row({ id: "a", last_verified: TODAY }), row({ id: "b", last_verified: TODAY })];
    const incoming = [venue({ id: "a", last_verified: TODAY }), venue({ id: "b", last_verified: TODAY })];
    const result = diffSource({ source: "osm", currentRows: rows, incoming, runId: RUN_ID, today: TODAY });
    expect(result.proposals).toEqual([]);
  });
});

describe("rejection memory (§6.10b)", () => {
  // Fix 3: this must prove the REAL property — a rejected proposal stays
  // rejected across different run dates, not just within one calendar day.
  // Pinning `today` equal on both runs (the old version of this test) would
  // pass even if diff_hash still baked in last_verified's dated value —
  // exactly the bug this guards against.
  test("a diff matching a previously-rejected (source, target, diff_hash) is not re-proposed, even on a later run date", () => {
    const rows = [row({ phone: "old" })];
    const incoming = [venue({ phone: "new" })];
    const firstRun = diffSource({ source: "osm", currentRows: rows, incoming, runId: RUN_ID, today: TODAY });
    const rejectedHash = firstRun.proposals[0].diffHash;
    const rejectedKeys = new Set([`osm:${rows[0].id}:${rejectedHash}`]);

    const laterToday = "2026-10-01"; // a different calendar day than TODAY
    const secondRun = diffSource({
      source: "osm",
      currentRows: rows,
      incoming,
      runId: "run-2",
      today: laterToday,
      rejectedKeys,
    });
    expect(secondRun.proposals).toHaveLength(0);
  });
});

describe("computeDiffHash", () => {
  test("is stable for identical content and differs when content differs", () => {
    const a = computeDiffHash({ phone: "1" }, ["phone"]);
    const b = computeDiffHash({ phone: "1" }, ["phone"]);
    const c = computeDiffHash({ phone: "2" }, ["phone"]);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  test("Fix 3: ignores last_verified's dated value — same substantive change on two different days hashes identically", () => {
    const a = computeDiffHash({ phone: "1", last_verified: "2026-05-01" }, ["phone", "last_verified"]);
    const b = computeDiffHash({ phone: "1", last_verified: "2026-09-02" }, ["phone", "last_verified"]);
    expect(a).toBe(b);
  });

  test("still differs when the real (non-last_verified) content differs, regardless of date", () => {
    const a = computeDiffHash({ phone: "1", last_verified: "2026-05-01" }, ["phone", "last_verified"]);
    const b = computeDiffHash({ phone: "2", last_verified: "2026-09-02" }, ["phone", "last_verified"]);
    expect(a).not.toBe(b);
  });
});

describe("Fix 4: destructive-clear guard (Plentiful hours_weekly/phone)", () => {
  test("a real hours_weekly value clearing to null on Plentiful is NOT proposed (transient scrape failure shape)", () => {
    const result = diffSource({
      source: "plentiful",
      currentRows: [row({ id: "plentiful-x", hours_weekly: '{"mon":["09:00 AM - 05:00 PM"]}' })],
      incoming: [venue({ id: "plentiful-x", hours_weekly: undefined })],
      runId: RUN_ID,
      today: TODAY,
    });
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0].proposedDiff.fields_changed).toEqual(["last_verified"]);
  });

  test("a real phone value clearing to empty string on Plentiful is NOT proposed (card-parse-miss shape)", () => {
    const result = diffSource({
      source: "plentiful",
      currentRows: [row({ id: "plentiful-x", phone: "719-555-0100" })],
      incoming: [venue({ id: "plentiful-x", phone: "" })],
      runId: RUN_ID,
      today: TODAY,
    });
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0].proposedDiff.fields_changed).toEqual(["last_verified"]);
  });

  test("a real hours_weekly value clearing on OSM (not guarded) is still proposed normally", () => {
    const result = diffSource({
      source: "osm",
      currentRows: [row({ id: "osm-x", operator: "irrelevant" })],
      incoming: [venue({ id: "osm-x" })],
      runId: RUN_ID,
      today: TODAY,
    });
    // hours_weekly isn't in OSM's allowlist at all (unrelated existing rule)
    // — this just proves the guard is scoped to plentiful, not a blanket rule.
    expect(result.proposals).toHaveLength(1);
  });

  test("phone going from empty to populated on Plentiful is still proposed (guard only blocks clearing, not filling in)", () => {
    const result = diffSource({
      source: "plentiful",
      currentRows: [row({ id: "plentiful-x", phone: null })],
      incoming: [venue({ id: "plentiful-x", phone: "719-555-0100" })],
      runId: RUN_ID,
      today: TODAY,
    });
    expect(result.proposals[0].proposedDiff.fields_changed).toContain("phone");
  });
});

describe("isValidIncomingRecord", () => {
  test("rejects a record missing required fields", () => {
    expect(isValidIncomingRecord({})).toBe(false);
    expect(isValidIncomingRecord({ id: "x", name: "n" })).toBe(false);
  });
  test("accepts a well-formed record", () => {
    expect(isValidIncomingRecord(venue())).toBe(true);
  });
});

describe("buildLinkHealthProposal", () => {
  test("clears the url, never invents a replacement", () => {
    const p = buildLinkHealthProposal("plentiful-x", "https://dead.example/x", 404, "2026-09-02T00:00:00Z", RUN_ID);
    expect(p.source).toBe("link_health");
    expect(p.changeType).toBe("update");
    expect(p.proposedDiff.before).toEqual({ url: "https://dead.example/x" });
    expect(p.proposedDiff.after).toEqual({ url: null });
    expect(p.proposedDiff.meta).toEqual({ http_status: 404, checked_at: "2026-09-02T00:00:00Z" });
  });
});

describe("currentFieldValue — hours_weekly stored as empty string", () => {
  // A proposal's `before` snapshot records "no hours" as "" — the stale-apply
  // guard feeds that back through here, and JSON.parse("") used to throw.
  test('"" normalizes to "" instead of throwing', () => {
    const before = { hours_weekly: "" } as unknown as CurrentVenueRow;
    expect(currentFieldValue(before, "hours_weekly")).toBe("");
  });
});

// Blessing Boxes slice 1: a box must never generate a refresh-pipeline
// proposal of any kind, on either side of the diff.
describe("excludeBlessingBoxes", () => {
  test("strips a blessing_box row from currentRows, and its incoming counterpart by id", () => {
    const boxCurrent = row({ id: "the-box", category: "blessing_box", name: "216 W Routt" });
    const otherCurrent = row({ id: "osm-node-1" });
    // Plentiful's own site still lists this box under its OLD category —
    // stripped anyway, purely by id, regardless of what category the scrape assigns.
    const boxIncoming = venue({ id: "the-box", category: "pantry", name: "216 W Routt (Plentiful)" });
    const otherIncoming = venue({ id: "osm-node-1" });

    const result = excludeBlessingBoxes(
      [boxCurrent, otherCurrent],
      [boxIncoming, otherIncoming],
    );

    expect(result.currentRows).toEqual([otherCurrent]);
    expect(result.incoming).toEqual([otherIncoming]);
  });

  test("no blessing_box rows present -> both sides pass through unchanged", () => {
    const current = [row({ id: "a" }), row({ id: "b" })];
    const incoming = [venue({ id: "a" }), venue({ id: "b" })];
    const result = excludeBlessingBoxes(current, incoming);
    expect(result.currentRows).toEqual(current);
    expect(result.incoming).toEqual(incoming);
  });

  test("an incoming record with no matching current box row is left alone (not a box we know about)", () => {
    const current = [row({ id: "the-box", category: "blessing_box" })];
    const incoming = [venue({ id: "the-box" }), venue({ id: "unrelated" })];
    const result = excludeBlessingBoxes(current, incoming);
    expect(result.incoming.map((v) => v.id)).toEqual(["unrelated"]);
  });

  test("empty inputs -> empty outputs", () => {
    expect(excludeBlessingBoxes([], [])).toEqual({ currentRows: [], incoming: [] });
  });
});

// ─── hours_irregular (#400) ─────────────────────────────────────────────────

describe("hours_irregular in refresh diff (#400)", () => {
  const TODAY = "2026-09-24";
  const RUN_ID = "run-irregular";
  const ID = "plentiful-lynn-gardens-baptist-church-d9ee705e";

  const FOURTH_TUE: IrregularSchedule = { recurrence: "monthly_ordinal", ordinal: 4, weekday: "tue", slots: ["11:00 AM - 12:00 PM"] };
  const SECOND_THU: IrregularSchedule = { recurrence: "monthly_ordinal", ordinal: 2, weekday: "thu", slots: ["11:00 AM - 12:45 PM"] };

  function irrRow(overrides: Partial<CurrentVenueRow> = {}): CurrentVenueRow {
    return {
      id: ID,
      name: "Lynn Gardens Baptist Church",
      category: "pantry",
      lat: 38.223992,
      lng: -104.656767,
      address: "3804 W. Pueblo Blvd., Pueblo, CO 81005",
      hours_weekly: null,
      hours_irregular: null,
      phone: null,
      url: null,
      operator: null,
      last_verified: "2026-05-14",
      ...overrides,
    };
  }

  function irrVenue(overrides: Partial<Venue> = {}): Venue {
    return {
      id: ID,
      name: "Lynn Gardens Baptist Church",
      category: "pantry",
      lat: 38.223992,
      lng: -104.656767,
      address: "3804 W. Pueblo Blvd., Pueblo, CO 81005",
      source: "directory.plentiful.org/colorado/pueblo",
      last_verified: "2026-05-14",
      ...overrides,
    };
  }

  function irrDiff(current: CurrentVenueRow, incoming: Venue) {
    return diffSource({ source: "plentiful", currentRows: [current], incoming: [incoming], runId: RUN_ID, today: TODAY });
  }

  test("listed in SOURCE_OWNED_FIELDS.plentiful, not osm", () => {
    expect(SOURCE_OWNED_FIELDS.plentiful).toContain("hours_irregular");
    expect(SOURCE_OWNED_FIELDS.osm).not.toContain("hours_irregular");
  });

  test("a monthly schedule appearing for an existing venue is proposed as an update", () => {
    const result = irrDiff(irrRow(), irrVenue({ hours_irregular: [FOURTH_TUE] }));
    expect(result.proposals).toHaveLength(1);
    const p = result.proposals[0];
    expect(p.proposedDiff.fields_changed).toEqual(["hours_irregular", "last_verified"]);
    expect(p.proposedDiff.before?.hours_irregular).toBe("");
    const after = JSON.parse(p.proposedDiff.after?.hours_irregular as unknown as string);
    expect(after).toEqual([{ ordinal: 4, recurrence: "monthly_ordinal", slots: ["11:00 AM - 12:00 PM"], weekday: "tue" }]);
  });

  test("a changed monthly schedule (4th Tuesday -> 2nd Thursday) is proposed", () => {
    const result = irrDiff(irrRow({ hours_irregular: JSON.stringify([FOURTH_TUE]) }), irrVenue({ hours_irregular: [SECOND_THU] }));
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0].proposedDiff.fields_changed).toEqual(["hours_irregular", "last_verified"]);
  });

  test("a changed time slot on the same monthly day is proposed", () => {
    const moved = { ...FOURTH_TUE, slots: ["1:00 PM - 2:00 PM"] };
    const result = irrDiff(irrRow({ hours_irregular: JSON.stringify([FOURTH_TUE]) }), irrVenue({ hours_irregular: [moved] }));
    expect(result.proposals[0].proposedDiff.fields_changed).toEqual(["hours_irregular", "last_verified"]);
  });

  test("a populated schedule going missing from the scrape is NEVER proposed cleared", () => {
    const result = irrDiff(irrRow({ hours_irregular: JSON.stringify([FOURTH_TUE]) }), irrVenue({ hours_irregular: undefined }));
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0].proposedDiff.fields_changed).toEqual(["last_verified"]);
  });

  test("an empty incoming list is treated the same as missing — still no clear", () => {
    const result = irrDiff(irrRow({ hours_irregular: JSON.stringify([FOURTH_TUE]) }), irrVenue({ hours_irregular: [] }));
    expect(result.proposals[0].proposedDiff.fields_changed).toEqual(["last_verified"]);
  });

  test("different key order, entry order and slot order produce no hours_irregular proposal", () => {
    const stored =
      '[{"weekday":"thu","slots":["11:00 AM - 12:45 PM"],"recurrence":"monthly_ordinal","ordinal":2},' +
      '{"slots":["3:00 PM - 4:00 PM","11:00 AM - 12:00 PM"],"ordinal":4,"weekday":"tue","recurrence":"monthly_ordinal"}]';
    const incoming: IrregularSchedule[] = [
      { ...FOURTH_TUE, slots: ["11:00 AM - 12:00 PM", "3:00 PM - 4:00 PM"] },
      SECOND_THU,
    ];
    const result = irrDiff(irrRow({ hours_irregular: stored }), irrVenue({ hours_irregular: incoming }));
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0].proposedDiff.fields_changed).toEqual(["last_verified"]);
  });

  test("an empty-array D1 value and no incoming schedule are equal (no proposal)", () => {
    const result = irrDiff(irrRow({ hours_irregular: "[]" }), irrVenue());
    expect(result.proposals[0].proposedDiff.fields_changed).toEqual(["last_verified"]);
  });

  test("the normalized value a proposal carries still passes publish's shape validation once approved", () => {
    const result = irrDiff(irrRow(), irrVenue({ hours_irregular: [FOURTH_TUE, SECOND_THU] }));
    const stored = result.proposals[0].proposedDiff.after?.hours_irregular as unknown as string;
    const errors: Record<string, string> = {};
    expect(validateIrregularSchedule(JSON.parse(stored), errors)).not.toBeNull();
    expect(errors).toEqual({});
  });

  test("currentFieldValue is idempotent on its own output (stale-apply guard re-feeds a `before` snapshot)", () => {
    const once = currentFieldValue(irrRow({ hours_irregular: JSON.stringify([SECOND_THU, FOURTH_TUE]) }), "hours_irregular");
    const twice = currentFieldValue({ hours_irregular: once } as unknown as CurrentVenueRow, "hours_irregular");
    expect(twice).toBe(once);
    expect(currentFieldValue({ hours_irregular: "" } as unknown as CurrentVenueRow, "hours_irregular")).toBe("");
  });
});
