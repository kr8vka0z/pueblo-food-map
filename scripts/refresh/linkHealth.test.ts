// @vitest-environment node
import { describe, test, expect, vi } from "vitest";
import { classifyLinkCheck, checkUrl } from "./linkHealth";
import { buildLinkHealthProposal } from "./diffEngine";
import { buildProposalWriteStatements } from "./proposalSql";
import { sqlText } from "./sql";

describe("classifyLinkCheck", () => {
  test("404 and 410 are dead", () => {
    expect(classifyLinkCheck({ kind: "status", status: 404 })).toEqual({ classification: "dead", httpStatus: 404 });
    expect(classifyLinkCheck({ kind: "status", status: 410 })).toEqual({ classification: "dead", httpStatus: 410 });
  });

  test("403 (bot-block false-positive risk) is ignored, not dead", () => {
    expect(classifyLinkCheck({ kind: "status", status: 403 }).classification).toBe("ignore");
  });

  test("429 (rate-limited) is ignored", () => {
    expect(classifyLinkCheck({ kind: "status", status: 429 }).classification).toBe("ignore");
  });

  test("every 5xx is ignored — the target site's bad moment, not this venue's fault", () => {
    for (const status of [500, 502, 503, 504]) {
      expect(classifyLinkCheck({ kind: "status", status }).classification).toBe("ignore");
    }
  });

  test("200 is ignored", () => {
    expect(classifyLinkCheck({ kind: "status", status: 200 }).classification).toBe("ignore");
  });

  test("timeout and network error are both ignored, never proposed", () => {
    expect(classifyLinkCheck({ kind: "timeout" }).classification).toBe("ignore");
    expect(classifyLinkCheck({ kind: "network_error", message: "ECONNRESET" }).classification).toBe("ignore");
  });
});

describe("checkUrl", () => {
  test("classifies a real 404 response as dead", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));
    const outcome = await checkUrl("https://example.com/gone", { fetchImpl });
    expect(outcome).toEqual({ classification: "dead", httpStatus: 404 });
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://example.com/gone",
      expect.objectContaining({ method: "HEAD" }),
    );
  });

  test("falls back to GET when HEAD is rejected with 405", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 405 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    const outcome = await checkUrl("https://example.com/head-blocked", { fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl).toHaveBeenNthCalledWith(2, "https://example.com/head-blocked", expect.objectContaining({ method: "GET" }));
    expect(outcome.classification).toBe("ignore");
  });

  test("a thrown network error classifies as ignore, not dead", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error("getaddrinfo ENOTFOUND"));
    const outcome = await checkUrl("https://example.com/dns-fail", { fetchImpl });
    expect(outcome.classification).toBe("ignore");
  });
});

// Synthetic replacement for issue #235's live canary (a dead Plentiful link
// that healed on 2026-09-23 and was closed). Drives the exact three functions
// a weekly run chains together (checkUrl -> buildLinkHealthProposal ->
// buildProposalWriteStatements) with a mocked 404 against RFC 2606 `.invalid`,
// so proof never depends on a third-party URL staying broken or DNS behavior.
describe("link-health finding flows through to a change_proposals write", () => {
  const DEAD_URL = "https://dead-canary.invalid/gone";
  const RUN_ID = "test-run-1";

  test("a mocked 404 classifies dead, builds a link_health proposal, and writes exactly one pending INSERT (no venues UPDATE)", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));

    const outcome = await checkUrl(DEAD_URL, { fetchImpl });
    expect(outcome).toEqual({ classification: "dead", httpStatus: 404 });
    if (outcome.classification !== "dead") return;

    const checkedAt = "2026-09-24T00:00:00.000Z";
    const proposal = buildLinkHealthProposal("venue-canary", DEAD_URL, outcome.httpStatus, checkedAt, RUN_ID);
    expect(proposal.source).toBe("link_health");
    expect(proposal.changeType).toBe("update");
    expect(proposal.proposedDiff.before).toEqual({ url: DEAD_URL });
    expect(proposal.proposedDiff.after).toEqual({ url: null });
    expect(proposal.proposedDiff.meta).toEqual({ http_status: 404, checked_at: checkedAt });

    const built = buildProposalWriteStatements(proposal, "2026-09-24T00:00:01.000Z", sqlText);
    expect(built.autoApplied).toBe(false);
    expect(built.statements).toHaveLength(1);
    expect(built.statements[0]).toContain("INSERT INTO change_proposals");
    expect(built.statements[0]).toContain("'link_health'");
    expect(built.statements[0]).toContain("'venue-canary'");
    expect(built.statements.join("\n")).not.toContain("UPDATE venues");
  });

  test("an unresolvable host is classified 'ignore', NOT 'dead' — by design (linkHealth.ts's own false-positive-avoidance rule), so it produces no proposal at all", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error("getaddrinfo ENOTFOUND dead-canary.invalid"));

    const outcome = await checkUrl("https://dead-canary.invalid/dns-fail", { fetchImpl });

    expect(outcome.classification).toBe("ignore");
  });
});
