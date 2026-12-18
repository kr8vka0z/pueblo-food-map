/**
 * ReviewQueue tests (#992 slice B), rendered through VenueListView under
 * ?show=review the way the Places page does: decisions batch into one POST,
 * Undo cancels, a failed item comes back with its message and its tick, bulk
 * Approve skips rows with no one-tap decision, decided rows outlive a props
 * refresh as stubs, and the A, R and U keys act on the focused row.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import VenueListView from "@/components/VenueListView";
import { parseProposalRow, type ChangeProposalRow } from "@/lib/adminProposals";
import { parseSubmissionRow, type PublicSubmissionRow, type ReviewItem } from "@/lib/publicSubmissions";
import type { BatchAction } from "@/lib/useReviewOutbox";
import type { AdminVenueRow } from "@/types/venue";

const refresh = vi.fn();
const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh }),
  useSearchParams: () => new URLSearchParams(),
}));

function venue(id: string, name: string): AdminVenueRow {
  return {
    id,
    name,
    category: "pantry",
    lat: 38.25,
    lng: -104.6,
    address: `${id} Main St, Pueblo, CO`,
    hours_weekly: null,
    hours_irregular: null,
    accepts_snap: null,
    accepts_wic: null,
    phone: "555-0100",
    email: null,
    url: null,
    notes: null,
    operator: null,
    source: "Manual entry",
    last_verified: "2026-07-03",
    status: "published",
    source_type: "manual",
    outside_county: 0,
    created_at: "2026-07-01T00:00:00.000Z",
    created_by: "admin@pueblofoodmap.com",
    updated_at: "2026-07-01T00:00:00.000Z",
    updated_by: "admin@pueblofoodmap.com",
    published_at: null,
    published_by: null,
  };
}

// Built through the parsers the Places page itself runs on D1 rows.
function proposal(id: number, target: string, changeType: string, source: string, diff: object): ReviewItem {
  const row = {
    id,
    source,
    target_venue_id: target,
    change_type: changeType,
    proposed_diff: JSON.stringify(diff),
    diff_hash: `h${id}`,
    run_id: "run-1",
    anomaly: 0,
    status: "pending",
    created_at: "2026-09-01T12:00:00.000Z",
    reviewed_by: null,
    reviewed_at: null,
    applied_at: null,
  } as unknown as ChangeProposalRow;
  return { kind: "proposal", proposal: parseProposalRow(row) };
}

function submission(id: number, kind: "closure" | "new_venue", target: string | null, payload: object): ReviewItem {
  const row = {
    id,
    kind,
    payload: JSON.stringify(payload),
    target_venue_id: target,
    submitter_email: null,
    status: "pending",
    created_at: "2026-09-01T12:00:00.000Z",
  } as unknown as PublicSubmissionRow;
  return { kind: "submission", submission: parseSubmissionRow(row) };
}

const VENUES = [venue("v1", "Eastside Pantry"), venue("v2", "Westside Grocery")];
const PHONE = proposal(1, "v1", "update", "osm", { before: { phone: "555-0100" }, after: { phone: "555-0199" }, fields_changed: ["phone"] });
const LINK = proposal(2, "v1", "update", "link_health", { before: { url: "https://dead.example" }, after: {}, fields_changed: [], meta: { http_status: 404 } });
const REMOVE = proposal(3, "v2", "remove", "osm", { before: { name: "Westside Grocery" }, after: null, fields_changed: [] });
const REPORT = submission(9, "closure", "v2", {
  venueId: "v2",
  venueName: "Westside Grocery",
  venueAddress: "v2 Main St",
  issueType: "hours",
  description: "Closed on Mondays now.",
});
const NEW_PLACE = submission(5, "new_venue", null, {
  venueName: "Northside Pantry",
  address: "900 Elm St, Pueblo, CO",
  category: "pantry",
  acceptsSnap: false,
  acceptsWic: false,
  submitterEmail: "someone@example.com",
});

function renderQueue(itemsByVenueId: Record<string, ReviewItem[]> = { v1: [PHONE, LINK], v2: [REMOVE, REPORT] }) {
  const props = { venues: VENUES, statusByVenueId: { v1: "live", v2: "live" } as const, addItems: [NEW_PLACE], initialShowReview: true };
  const view = render(<VenueListView {...props} itemsByVenueId={itemsByVenueId} />);
  return { ...view, rerenderWith: (items: Record<string, ReviewItem[]>) => view.rerender(<VenueListView {...props} itemsByVenueId={items} />) };
}

let fetchMock: ReturnType<typeof vi.fn>;
const sentActions = (): BatchAction[][] =>
  fetchMock.mock.calls.map(([, init]) => (JSON.parse((init as RequestInit).body as string) as { actions: BatchAction[] }).actions);
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const rowOf = (checkboxName: RegExp) => screen.getByRole("checkbox", { name: checkboxName }).closest("li") as HTMLElement;

beforeEach(() => {
  vi.useFakeTimers();
  refresh.mockClear();
  push.mockClear();
  fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    const { actions } = JSON.parse(init.body as string) as { actions: BatchAction[] };
    return { ok: true, status: 200, json: async () => ({ ok: true, results: actions.map((a) => ({ kind: a.kind, id: a.id, ok: true })) }) };
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("ReviewQueue", () => {
  it("shows stubs at once and sends every decision in one POST after the pause, then refreshes once", async () => {
    renderQueue();
    fireEvent.click(screen.getByRole("button", { name: "Approve: New phone number for Eastside Pantry" }));
    fireEvent.click(screen.getByRole("button", { name: /^Archive: Looks closed: suggests removal for Westside Grocery/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Done: Public report .* for Westside Grocery/ }));
    expect(screen.getByText("Approved")).toBeInTheDocument();
    expect(screen.getByText("Archived")).toBeInTheDocument();
    expect(screen.getByText("Marked done")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    await wait(4000);
    expect(sentActions()).toEqual([
      [
        { kind: "proposal", id: 1, action: "approve" },
        { kind: "proposal", id: 3, action: "approve" },
        { kind: "submission", id: 9, action: "done" },
      ],
    ]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("a link out of the queue navigates only after the batch has been answered", async () => {
    renderQueue();
    fireEvent.click(screen.getByRole("button", { name: "Approve: New phone number for Eastside Pantry" }));
    fireEvent.click(screen.getByRole("link", { name: "Eastside Pantry" }));
    // Held: the edit page must not load the place as it was before the approval.
    expect(push).not.toHaveBeenCalled();

    await wait(0);
    expect(sentActions()).toEqual([[{ kind: "proposal", id: 1, action: "approve" }]]);
    expect(push).toHaveBeenCalledWith("/admin/venues/v1/edit");
    expect(fetchMock.mock.invocationCallOrder[0]).toBeLessThan(push.mock.invocationCallOrder[0]);
  });

  it("Undo before the send brings the row back and nothing is posted", async () => {
    renderQueue();
    fireEvent.click(screen.getByRole("button", { name: "Approve: New phone number for Eastside Pantry" }));
    fireEvent.click(screen.getByRole("button", { name: /^Undo approved: New phone number for Eastside Pantry/ }));
    expect(screen.getByRole("button", { name: "Approve: New phone number for Eastside Pantry" })).toBeInTheDocument();
    await wait(20000);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a failed item comes back opened with the server's message and keeps its tick", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, results: [{ kind: "proposal", id: 1, ok: false, error: "stale", message: "This place changed. Reload and try again." }] }),
    });
    renderQueue();
    fireEvent.click(screen.getByRole("checkbox", { name: /Select: New phone number for Eastside Pantry/ }));
    fireEvent.click(screen.getByRole("button", { name: "Approve: New phone number for Eastside Pantry" }));
    await wait(4000);

    const row = rowOf(/Select: New phone number for Eastside Pantry/);
    expect(within(row).getByRole("alert")).toHaveTextContent("This place changed. Reload and try again.");
    expect(within(row).getByRole("checkbox")).toBeChecked();
    expect(row.querySelector("[data-row-focus]")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("region", { name: "Selected items" })).toHaveTextContent("1 selected");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("bulk Approve applies one-tap decisions only and says how many it skipped", async () => {
    renderQueue();
    fireEvent.click(screen.getByRole("checkbox", { name: /Select: New phone number for Eastside Pantry/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Select: Website link broken for Eastside Pantry/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Select: Suggested new place for Northside Pantry/ }));
    const bar = screen.getByRole("region", { name: "Selected items" });
    fireEvent.click(within(bar).getByRole("button", { name: "Approve" }));

    // The count is what the bar can still act on: the two skipped rows (#992 walk, Q8).
    expect(bar).toHaveTextContent("2 selected");
    expect(bar).toHaveTextContent("2 skipped");
    await wait(4000);
    expect(sentActions()).toEqual([[{ kind: "proposal", id: 1, action: "approve" }]]);
  });

  it("bulk Approve never archives: Select all then Approve leaves the Archive row alone", async () => {
    renderQueue();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
    const bar = screen.getByRole("region", { name: "Selected items" });
    fireEvent.click(within(bar).getByRole("button", { name: "Approve" }));

    expect(screen.getByRole("button", { name: /^Archive: Looks closed/ })).toBeInTheDocument();
    await wait(4000);
    const sent = sentActions().flat();
    expect(sent).not.toContainEqual({ kind: "proposal", id: 3, action: "approve" });
    expect(sent).toEqual([
      { kind: "proposal", id: 1, action: "approve" },
      { kind: "submission", id: 9, action: "done" },
    ]);
  });

  it("a decided stub obeys search and filters, and the empty box shows when nothing is left", async () => {
    const { rerenderWith } = renderQueue();
    fireEvent.click(screen.getByRole("button", { name: "Approve: New phone number for Eastside Pantry" }));
    await wait(4000);
    rerenderWith({ v1: [LINK], v2: [REMOVE, REPORT] });
    const search = screen.getByLabelText("Search");

    fireEvent.change(search, { target: { value: "eastside" } });
    expect(document.querySelector('[data-row-key="proposal-1"]')).not.toBeNull();

    fireEvent.change(search, { target: { value: "westside" } });
    expect(document.querySelector('[data-row-key="proposal-1"]')).toBeNull();
    expect(document.querySelector('[data-row-key="proposal-3"]')).not.toBeNull();

    fireEvent.change(search, { target: { value: "zzzz" } });
    expect(document.querySelector("[data-row-key]")).toBeNull();
    expect(screen.getByText("No places match your search or filters.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(document.querySelector('[data-row-key="proposal-1"]')).not.toBeNull();
  });

  it("a decided row stays as a stub, without Undo, after the refreshed props drop it", async () => {
    const { rerenderWith } = renderQueue();
    fireEvent.click(screen.getByRole("button", { name: "Approve: New phone number for Eastside Pantry" }));
    await wait(4000);
    rerenderWith({ v1: [LINK], v2: [REMOVE, REPORT] });

    expect(screen.getByText("Approved")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Undo/ })).toBeNull();
    // Still in its place: the first row under Eastside Pantry, above the link row.
    const rows = [...document.querySelectorAll("[data-row-key]")].map((el) => el.getAttribute("data-row-key"));
    expect(rows.indexOf("proposal-1")).toBe(rows.indexOf("proposal-2") - 1);
  });

  it("an undone row is live again: when the props drop it, it is not put back", () => {
    const { rerenderWith } = renderQueue();
    fireEvent.click(screen.getByRole("button", { name: "Approve: New phone number for Eastside Pantry" }));
    fireEvent.click(screen.getByRole("button", { name: /^Undo approved: New phone number for Eastside Pantry/ }));
    rerenderWith({ v1: [LINK], v2: [REMOVE, REPORT] });

    expect(document.querySelector('[data-row-key="proposal-1"]')).toBeNull();
  });

  it("A decides the focused row, R rejects it, U undoes the latest unsent one", async () => {
    renderQueue();
    const focusTarget = (name: RegExp) => rowOf(name).querySelector<HTMLElement>("[data-row-focus]")!;

    fireEvent.keyDown(focusTarget(/Select: New phone number for Eastside Pantry/), { key: "a" });
    expect(screen.getByText("Approved")).toBeInTheDocument();
    fireEvent.keyDown(focusTarget(/Select: Public report/), { key: "r" });
    expect(screen.getByText("Rejected")).toBeInTheDocument();
    fireEvent.keyDown(focusTarget(/Select: Website link broken/), { key: "u" });
    expect(screen.queryByText("Rejected")).toBeNull();

    await wait(4000);
    expect(sentActions()).toEqual([[{ kind: "proposal", id: 1, action: "approve" }]]);
  });
});
