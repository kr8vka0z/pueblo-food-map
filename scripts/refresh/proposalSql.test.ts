import { describe, test, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { buildProposalWriteStatements, type PinRow } from "./proposalSql";
import type { ProposalDraft } from "./diffEngine";
import type { TriageResult } from "./triage";
import type { SwitchState } from "@/lib/sourceSwitch";

// Mirrors scripts/refresh/sql.ts's sqlText() exactly (the quoter
// refresh-ingest.ts passes in).
function sqlText(value: string | null | undefined): string {
  if (value === null || value === undefined) return "NULL";
  return `'${value.replace(/'/g, "''")}'`;
}

function dateOnlyProposal(overrides: Partial<ProposalDraft> = {}): ProposalDraft {
  return {
    source: "osm",
    targetVenueId: "osm-node-123",
    changeType: "update",
    proposedDiff: {
      before: { last_verified: "2026-08-01" },
      after: { last_verified: "2026-09-15" },
      fields_changed: ["last_verified"],
    },
    diffHash: "hash-date-only",
    runId: "run-1",
    ...overrides,
  };
}

describe("buildProposalWriteStatements", () => {
  // Venue Data Rebuild step 1: "Stop the automatic 'last checked' bump from
  // counting a download as a confirmation." A date-only run records a fetch
  // observation; venues and audit_log are not written.
  test("a date-only osm/plentiful update records a fetch observation and never touches venues.last_verified", () => {
    const result = buildProposalWriteStatements(dateOnlyProposal(), "2026-09-15T12:00:00.000Z", sqlText);

    expect(result.autoApplied).toBe(true);
    expect(result.statements).toHaveLength(2);
    expect(result.statements.join("\n")).not.toContain("UPDATE venues");
    expect(result.statements.join("\n")).not.toContain("audit_log");
    expect(result.statements[0]).toBe(
      "INSERT INTO venue_observations (venue_id, field, source, value, fetched_at) VALUES ('osm-node-123', 'listed', 'osm', 'true', '2026-09-15T12:00:00.000Z');",
    );
    // Kept for refreshAlerts.ts's per-source staleness check; applied_at
    // stays NULL because nothing was applied.
    expect(result.statements[1]).toContain("INSERT INTO change_proposals");
    expect(result.statements[1]).toContain("'approved'");
    expect(result.statements[1]).not.toContain("applied_at");
  });

  test("without migration 0021 the date-only path skips the observation instead of failing the batch", () => {
    const result = buildProposalWriteStatements(dateOnlyProposal(), "2026-09-15T12:00:00.000Z", sqlText, { observationsReady: false });
    expect(result.statements).toHaveLength(1);
    expect(result.statements[0]).toContain("INSERT INTO change_proposals");
  });

  test("a real change (fields_changed includes more than last_verified) writes only a pending change_proposals row — no venues write", () => {
    const proposal: ProposalDraft = {
      source: "osm",
      targetVenueId: "osm-node-456",
      changeType: "update",
      proposedDiff: {
        before: { phone: "555-0000", last_verified: "2026-08-01" },
        after: { phone: "555-1111", last_verified: "2026-09-15" },
        fields_changed: ["phone", "last_verified"],
      },
      diffHash: "hash-real-change",
      runId: "run-1",
    };

    const result = buildProposalWriteStatements(proposal, "2026-09-15T12:00:00.000Z", sqlText);

    expect(result.autoApplied).toBe(false);
    expect(result.statements).toHaveLength(1);
    expect(result.statements[0]).toContain("INSERT INTO change_proposals");
    expect(result.statements[0]).not.toContain("UPDATE venues");
    expect(result.statements[0]).not.toContain("audit_log");
    // No status column at all — relies on the table's own DEFAULT 'pending'.
    expect(result.statements[0]).not.toContain("'approved'");
  });

  test("link_health never auto-applies even if it somehow carried only last_verified — it's excluded by source, not shape", () => {
    const proposal = dateOnlyProposal({ source: "link_health" });
    const result = buildProposalWriteStatements(proposal, "2026-09-15T12:00:00.000Z", sqlText);
    expect(result.autoApplied).toBe(false);
    expect(result.statements).toHaveLength(1);
  });

  test("an add proposal (never date-only shaped) always writes a pending row", () => {
    const proposal: ProposalDraft = {
      source: "plentiful",
      targetVenueId: "plentiful-new-place",
      changeType: "add",
      proposedDiff: {
        before: null,
        after: { name: "New Place", last_verified: "2026-09-15" },
        fields_changed: ["name", "last_verified"],
      },
      diffHash: "hash-add",
      runId: "run-1",
    };
    const result = buildProposalWriteStatements(proposal, "2026-09-15T12:00:00.000Z", sqlText);
    expect(result.autoApplied).toBe(false);
    expect(result.statements).toHaveLength(1);
  });
});

// ─── Pinned fields (venue_direct pins never auto-apply) ─────────────────────

describe("pinned fields", () => {
  const NOW = "2026-10-26T06:00:00.000Z";

  function phoneReformat(): ProposalDraft {
    return {
      source: "plentiful",
      targetVenueId: "venue-1",
      changeType: "update",
      proposedDiff: {
        before: { phone: "719-555-0100", last_verified: "2026-10-12" },
        after: { phone: "(719) 555-0100", last_verified: "2026-10-26" },
        fields_changed: ["phone", "last_verified"],
      },
      diffHash: "h",
      runId: "run-1",
    };
  }

  const autoCandidate: TriageResult = { lane: "auto_apply_candidate", model: "jev-1.13.0", questionSet: "v1", answers: {} };

  function pin(overrides: Partial<PinRow> = {}): PinRow {
    return { venue_id: "venue-1", field: "phone", fetched_at: "2026-10-12T00:00:00.000Z", pinned_by: "admin", pin_note: "Heather, by phone", ...overrides };
  }

  function storedDiff(statement: string) {
    const literal = statement.match(/'(\{"before"(?:[^']|'')*)'/)![1];
    return JSON.parse(literal.replace(/''/g, "'"));
  }

  test("a pinned field never auto-applies, even through the AI lane with the flag on, and carries the pin for review", () => {
    const { autoApplied, statements } = buildProposalWriteStatements(phoneReformat(), NOW, sqlText, {
      triage: autoCandidate,
      aiAutoApply: true,
      pins: [pin()],
    });
    expect(autoApplied).toBe(false);
    expect(statements).toHaveLength(1);
    expect(statements[0]).not.toContain("UPDATE venues");
    expect(statements[0]).not.toContain("'approved'");
    expect(storedDiff(statements[0]).meta.pins).toEqual([
      { field: "phone", pinned_at: "2026-10-12T00:00:00.000Z", pinned_by: "admin", note: "Heather, by phone", age_days: 14, stale: false },
    ]);
  });

  test("a pin on another field or another venue doesn't block the change", () => {
    const { autoApplied } = buildProposalWriteStatements(phoneReformat(), NOW, sqlText, {
      triage: autoCandidate,
      aiAutoApply: true,
      pins: [pin({ field: "hours_irregular" }), pin({ venue_id: "venue-2" })],
    });
    expect(autoApplied).toBe(true);
  });

  test("a pin older than 12 months is marked stale (still goes to review)", () => {
    const { autoApplied, statements } = buildProposalWriteStatements(phoneReformat(), NOW, sqlText, {
      pins: [pin({ fetched_at: "2025-09-01T00:00:00.000Z" })],
    });
    expect(autoApplied).toBe(false);
    expect(storedDiff(statements[0]).meta.pins[0].stale).toBe(true);
  });

  test("the pin rides in meta only, so rejection memory's diff_hash is unchanged", () => {
    const { statements } = buildProposalWriteStatements(phoneReformat(), NOW, sqlText, { pins: [pin()] });
    expect(statements[0]).toContain("'h'");
  });
});

// ─── Automatic switch lane ──────────────────────────────────────────────────

describe("switch lane — what auto-applies", () => {
  const NOW = "2026-10-26T06:00:00.000Z";
  const on = (field: string, source = "care_and_share"): SwitchState => ({ source, field, streak: 5, on: true });
  const NEW_HOURS = JSON.stringify({ tue: ["10:00-12:00"] });

  function casUpdate(after: Record<string, unknown>, before: Record<string, unknown>, overrides: Partial<ProposalDraft> = {}): ProposalDraft {
    const fields = Object.keys(after);
    return {
      source: "care_and_share",
      targetVenueId: "venue-1",
      changeType: "update",
      proposedDiff: {
        before: { ...before, last_verified: "2026-10-01" },
        after: { ...after, last_verified: "2026-10-26" },
        fields_changed: [...fields, "last_verified"],
        meta: { locationId: 7, fetched_at: NOW },
      },
      diffHash: "h",
      runId: "run-1",
      ...overrides,
    };
  }

  test("a switched-on pair's change applies, as the auto actor, with an accepted observation", () => {
    const { autoApplied, statements } = buildProposalWriteStatements(casUpdate({ phone: "719-555-0200" }, { phone: "719-555-0100" }), NOW, sqlText, {
      switchStates: [on("phone")],
    });
    expect(autoApplied).toBe(true);
    const sql = statements.join("\n");
    expect(sql).toContain("UPDATE venues SET phone = '719-555-0200'");
    expect(sql).not.toMatch(/last_verified =/);
    expect(sql).toContain("'refresh-pipeline-auto'");
    expect(sql).toContain("INSERT INTO venue_observations");
  });

  test.each<[string, ProposalDraft, SwitchState[], PinRow[]?]>([
    ["pair off", casUpdate({ phone: "719-555-0200" }, { phone: "719-555-0100" }), []],
    ["one of two fields off", casUpdate({ phone: "719-555-0200", hours_weekly: NEW_HOURS }, { phone: "1", hours_weekly: "" }), [on("phone")]],
    [
      "pinned field",
      casUpdate({ phone: "719-555-0200" }, { phone: "719-555-0100" }),
      [on("phone")],
      [{ venue_id: "venue-1", field: "phone", fetched_at: "2026-10-12T00:00:00.000Z", pinned_by: "a", pin_note: null }],
    ],
    ["clears a value", casUpdate({ hours_irregular: "" }, { hours_irregular: "[{}]" }), [on("hours_irregular")]],
    ["schedule needs review", casUpdate({ phone: "719-555-0200" }, { phone: "1" }, { proposedDiff: { ...casUpdate({ phone: "719-555-0200" }, { phone: "1" }).proposedDiff, meta: { needs_review: ["note"] } } }), [on("phone")]],
    ["unconfirmed match", casUpdate({ phone: "719-555-0200" }, { phone: "1" }, { proposedDiff: { ...casUpdate({ phone: "719-555-0200" }, { phone: "1" }).proposedDiff, meta: { match: { upstream_id: "cas-7" } } } }), [on("phone")]],
    ["a first-run link (new_alias)", casUpdate({ phone: "719-555-0200" }, { phone: "1" }, { proposedDiff: { ...casUpdate({ phone: "719-555-0200" }, { phone: "1" }).proposedDiff, meta: { new_alias: { upstream_id: "cas-7" } } } }), [on("phone")]],
    ["an add", casUpdate({ phone: "719-555-0200" }, {}, { changeType: "add" }), [on("phone")]],
    ["a remove", { ...casUpdate({}, {}), changeType: "remove", proposedDiff: { before: { id: "venue-1" }, after: null, fields_changed: [] } }, [on("phone")]],
    ["another source, even switched on", casUpdate({ phone: "719-555-0200" }, { phone: "1" }, { source: "plentiful" }), [on("phone", "plentiful")]],
  ])("%s -> written for review, nothing applied", (_label, proposal, switchStates, pins) => {
    const { autoApplied, statements } = buildProposalWriteStatements(proposal, NOW, sqlText, { switchStates, pins });
    expect(autoApplied).toBe(false);
    expect(statements.join("\n")).not.toContain("UPDATE venues");
  });

  test("real schema: hours apply as JSON text; last_verified and the published flag are untouched", () => {
    const db = new Database(":memory:");
    const dir = join(process.cwd(), "migrations");
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) db.exec(readFileSync(join(dir, f), "utf-8"));
    db.prepare(
      `INSERT INTO venues (id, name, category, lat, lng, address, hours_weekly, source, last_verified, status, source_type, created_by, updated_by)
       VALUES ('venue-1', 'X', 'pantry', 38.2, -104.6, '1 Main St', '{"mon":["10:00-12:00"]}', 'plentiful', '2026-10-01', 'published', 'plentiful', 's', 's')`,
    ).run();
    const { statements } = buildProposalWriteStatements(casUpdate({ hours_weekly: NEW_HOURS }, { hours_weekly: '{"mon":["10:00-12:00"]}' }), NOW, sqlText, {
      switchStates: [on("hours_weekly")],
    });
    db.exec(statements.join("\n"));
    expect(db.prepare("SELECT hours_weekly, last_verified, updated_by FROM venues WHERE id = 'venue-1'").get()).toEqual({
      hours_weekly: NEW_HOURS,
      last_verified: "2026-10-01",
      updated_by: "refresh-pipeline-auto",
    });
    expect(db.prepare("SELECT status, reviewed_by, applied_at FROM change_proposals").get()).toEqual({
      status: "approved",
      reviewed_by: "refresh-pipeline-auto",
      applied_at: NOW,
    });
    expect(db.prepare("SELECT field, source, value, accepted_by FROM venue_observations").get()).toEqual({
      field: "hours_weekly",
      source: "care_and_share",
      value: NEW_HOURS,
      accepted_by: "refresh-pipeline-auto",
    });
  });
});

// ─── Triage columns & REFRESH_AI_AUTO_APPLY lane (#543) ─────────────────────

describe("buildProposalWriteStatements with triage", () => {
  const NOW = "2026-09-28T06:00:00.000Z";

  function phoneReformat(): ProposalDraft {
    return {
      source: "osm",
      targetVenueId: "osm-node-9",
      changeType: "update",
      proposedDiff: {
        before: { phone: "719-555-0100", last_verified: "2026-08-01" },
        after: { phone: "(719) 555-0100", last_verified: "2026-09-28" },
        fields_changed: ["phone", "last_verified"],
      },
      diffHash: "h",
      runId: "run-1",
    };
  }

  const autoCandidate: TriageResult = {
    lane: "auto_apply_candidate",
    model: "jev-1.13.0",
    questionSet: "v1",
    answers: { same_value: { noul: 0.97 } },
  };

  test("a triaged pending row carries lane, json, model and timestamp", () => {
    const { autoApplied, statements } = buildProposalWriteStatements(phoneReformat(), NOW, sqlText, {
      triage: { ...autoCandidate, lane: "likely_noise" },
    });
    expect(autoApplied).toBe(false);
    expect(statements).toHaveLength(1);
    expect(statements[0]).toContain("triage_lane, triage_json, triage_model, triage_at");
    expect(statements[0]).toContain("'likely_noise'");
    expect(statements[0]).toContain("'jev-1.13.0'");
    expect(statements[0]).toContain(`'${NOW}'`);
    expect(statements[0]).toContain('"same_value":{"noul":0.97}');
  });

  test("untriaged (no key / outage) writes the exact pre-#543 INSERT", () => {
    const { statements } = buildProposalWriteStatements(phoneReformat(), NOW, sqlText, { triage: null });
    expect(statements[0]).not.toContain("triage_");
    expect(statements[0]).toMatch(/^INSERT INTO change_proposals \(source, target_venue_id, change_type, proposed_diff, diff_hash, run_id\) VALUES/);
  });

  test("auto_apply_candidate with the flag OFF (default) stays a pending row — no venues write", () => {
    const { autoApplied, statements } = buildProposalWriteStatements(phoneReformat(), NOW, sqlText, { triage: autoCandidate });
    expect(autoApplied).toBe(false);
    expect(statements.some((s) => s.startsWith("UPDATE venues"))).toBe(false);
    expect(statements[0]).toContain("'auto_apply_candidate'");
  });

  test("flag ON: applies the field + last_verified under refresh-pipeline-ai with audit_log and an approved row", () => {
    const { autoApplied, statements } = buildProposalWriteStatements(phoneReformat(), NOW, sqlText, {
      triage: autoCandidate,
      aiAutoApply: true,
    });
    expect(autoApplied).toBe(true);
    expect(statements[0]).toBe(
      `UPDATE venues SET phone = '(719) 555-0100', last_verified = '2026-09-28', updated_by = 'refresh-pipeline-ai', updated_at = '${NOW}' WHERE id = 'osm-node-9';`,
    );
    expect(statements[1]).toContain("INSERT INTO audit_log");
    expect(statements[1]).toContain('{"phone":"719-555-0100","last_verified":"2026-08-01"}');
    expect(statements[2]).toContain("'approved'");
    expect(statements[2]).toContain("'refresh-pipeline-ai'");
    expect(statements[2]).toContain("'auto_apply_candidate'");
  });

  test("flag ON never applies a lane that fails the deterministic re-check (a real phone change)", () => {
    const real = phoneReformat();
    real.proposedDiff.after = { phone: "719-555-0199", last_verified: "2026-09-28" };
    const { autoApplied } = buildProposalWriteStatements(real, NOW, sqlText, { triage: autoCandidate, aiAutoApply: true });
    expect(autoApplied).toBe(false);
  });
});
