/**
 * ReviewQueue tests (#1004, the review deck), rendered through VenueListView
 * under ?show=review the way the Places page does: decisions batch into one
 * POST, Undo and Skip, a refused right swipe, Reject with a reason, a failed
 * send coming back at the front, the empty and done states, leaving only
 * after the send is answered, and the deck's order (deckOrder).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import VenueListView from "@/components/VenueListView";
import { deckOrder } from "@/components/ReviewQueue";
import { parseProposalRow, type ChangeProposalRow } from "@/lib/adminProposals";
import { parseSubmissionRow, type PublicSubmissionRow, type ReviewItem } from "@/lib/publicSubmissions";
import type { BatchAction, OutboxState } from "@/lib/useReviewOutbox";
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

// Deck order (the Places sort: by name): PHONE, LINK (Eastside), NEW_PLACE (Northside), REMOVE, REPORT (Westside).
function renderQueue(itemsByVenueId: Record<string, ReviewItem[]> = { v1: [PHONE, LINK], v2: [REMOVE, REPORT] }, addItems = [NEW_PLACE]) {
  const props = { venues: VENUES, statusByVenueId: { v1: "live", v2: "live" } as const, addItems, initialShowReview: true };
  const view = render(<VenueListView {...props} itemsByVenueId={itemsByVenueId} />);
  return { ...view, rerenderWith: (items: Record<string, ReviewItem[]>) => view.rerender(<VenueListView {...props} itemsByVenueId={items} />) };
}

let fetchMock: ReturnType<typeof vi.fn>;
const sentActions = (): BatchAction[][] =>
  fetchMock.mock.calls.map(([, init]) => (JSON.parse((init as RequestInit).body as string) as { actions: BatchAction[] }).actions);
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const deck = () => screen.getByRole("dialog", { name: "To review" });
const topCard = () => deck().querySelector('[data-pos="0"]')?.getAttribute("aria-label") ?? null;
const statusLine = () => deck().querySelector("[data-status]")?.textContent ?? "";
const left = () => within(deck()).getByText(/^\d+ left/).textContent;
const press = (name: string | RegExp) => fireEvent.click(within(deck()).getByRole("button", { name }));

/** A pointer drag on the top card, from x 200 by dx, released on the window. */
function swipe(dx: number) {
  const card = deck().querySelector('[data-pos="0"]') as HTMLElement;
  const at = { pointerId: 1, isPrimary: true, button: 0, clientY: 300 };
  fireEvent.pointerDown(card, { ...at, clientX: 200 });
  fireEvent.pointerMove(card, { ...at, clientX: 200 + dx / 2 });
  fireEvent.pointerMove(card, { ...at, clientX: 200 + dx });
  fireEvent.pointerUp(window, { ...at, clientX: 200 + dx });
}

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

describe("ReviewQueue deck", () => {
  it("decides one card at a time, never reloads, and sends every decision in one POST after the pause", async () => {
    renderQueue();
    expect(topCard()).toBe("Eastside Pantry: New phone number");
    expect(left()).toBe("5 left");

    press("Approve: New phone number for Eastside Pantry");
    expect(statusLine()).toContain("Approved: New phone number for Eastside Pantry");
    expect(topCard()).toBe("Eastside Pantry: Website link broken");
    await wait(300);
    press("Skip");
    await wait(300);
    press("Skip");
    // Archive waits 800 ms after the card before it, so a double tap never archives unseen.
    await wait(300);
    press(/^Archive: Looks closed/);
    expect(topCard()).toBe("Westside Grocery: Looks closed: suggests removal");
    await wait(500);
    press(/^Archive: Looks closed/);
    await wait(300);
    press(/^Done: Public report/);
    expect(left()).toBe("2 left");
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

  it("a second press within 300 ms of a decision is ignored (a double tap decides one card)", async () => {
    renderQueue();
    press("Approve: New phone number for Eastside Pantry");
    press(/^Reject: Website link broken/);
    expect(left()).toBe("4 left");
    expect(topCard()).toBe("Eastside Pantry: Website link broken");
  });

  it("Undo before the send brings the card back and nothing is posted; after the send Undo is gone", async () => {
    renderQueue();
    press("Approve: New phone number for Eastside Pantry");
    await wait(300);
    press("Undo approved: New phone number for Eastside Pantry");
    expect(topCard()).toBe("Eastside Pantry: New phone number");
    await wait(20000);
    expect(fetchMock).not.toHaveBeenCalled();

    press("Approve: New phone number for Eastside Pantry");
    await wait(4000);
    expect(sentActions()).toEqual([[{ kind: "proposal", id: 1, action: "approve" }]]);
    expect(within(deck()).queryByRole("button", { name: /^Undo/ })).toBeNull();
  });

  it("Skip moves the top card to the back and its Undo is local", async () => {
    renderQueue({ v1: [PHONE], v2: [REPORT] }, []);
    press("Skip");
    expect(topCard()).toBe("Westside Grocery: Public report “Hours are wrong or out of date”");
    expect(statusLine()).toContain("Skipped: New phone number for Eastside Pantry");
    await wait(300);
    press("Undo skipped: New phone number for Eastside Pantry");
    expect(topCard()).toBe("Eastside Pantry: New phone number");
    await wait(20000);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a right swipe never archives or opens a page: the card springs back and the status line says why, Undo kept", async () => {
    renderQueue({ v1: [PHONE], v2: [REMOVE] });
    swipe(150);
    expect(statusLine()).toContain("Approved: New phone number for Eastside Pantry");
    expect(topCard()).toBe("Northside Pantry: Suggested new place");

    swipe(150);
    expect(statusLine()).toContain("This one opens another page. Use the Open form button.");
    expect(within(deck()).getByRole("button", { name: /^Undo approved/ })).toBeDefined();
    expect(push).not.toHaveBeenCalled();

    await wait(300);
    press("Skip");
    expect(topCard()).toBe("Westside Grocery: Looks closed: suggests removal");
    swipe(150);
    expect(statusLine()).toContain("Archive takes a place off the map. Use the Archive button.");
    expect(topCard()).toBe("Westside Grocery: Looks closed: suggests removal");

    // A key is the keyboard's flick: refused on Archive too, even after its 800 ms wait.
    await wait(1000);
    fireEvent.keyDown(deck(), { key: "a" });
    fireEvent.keyDown(deck(), { key: "ArrowRight" });
    expect(topCard()).toBe("Westside Grocery: Looks closed: suggests removal");

    // Left rejects any card.
    swipe(-150);
    await wait(4000);
    expect(sentActions()).toEqual([
      [
        { kind: "proposal", id: 1, action: "approve" },
        { kind: "proposal", id: 3, action: "reject" },
      ],
    ]);
  });

  it("Reject, then Add a reason: nothing is sent while the box is open; Save reason sends the reason, No reason the plain reject", async () => {
    renderQueue({ v1: [PHONE], v2: [REPORT] }, []);
    press("Reject: New phone number for Eastside Pantry");
    press("Add a reason: New phone number for Eastside Pantry");
    fireEvent.change(within(deck()).getByLabelText(/Reason/), { target: { value: "Wrong place" } });
    await wait(20000);
    expect(fetchMock).not.toHaveBeenCalled();
    // The card stays off the deck while the box is open.
    expect(topCard()).toBe("Westside Grocery: Public report “Hours are wrong or out of date”");

    press("Save reason");
    expect(statusLine()).toContain("Rejected with a reason: New phone number for Eastside Pantry");
    await wait(300);
    press(/^Reject: Public report/);
    press(/^Add a reason: Public report/);
    press("No reason");
    await wait(4000);
    expect(sentActions()).toEqual([
      [
        { kind: "proposal", id: 1, action: "reject", reason: "Wrong place" },
        { kind: "submission", id: 9, action: "reject" },
      ],
    ]);
  });

  it("a failed send brings its card back at the front with the server's message", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, results: [{ kind: "proposal", id: 1, ok: false, error: "stale", message: "This place changed. Reload and try again." }] }),
    });
    renderQueue();
    press("Approve: New phone number for Eastside Pantry");
    await wait(300);
    press("Skip");
    expect(topCard()).toBe("Northside Pantry: Suggested new place");
    await wait(4000);

    expect(topCard()).toBe("Eastside Pantry: New phone number");
    expect(within(deck()).getByRole("alert")).toHaveTextContent("This place changed. Reload and try again.");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("a failure for an item the refresh drops (superseded) is said on the status line and left out of the tally", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, results: [{ kind: "proposal", id: 1, ok: false, error: "stale", message: "This change was already out of date." }] }),
    });
    const { rerenderWith } = renderQueue({ v1: [PHONE] }, []);
    press("Approve: New phone number for Eastside Pantry");
    await wait(4000);
    expect(statusLine()).toContain("Not approved");
    rerenderWith({});
    expect(statusLine()).toContain("Not approved: This change was already out of date.");
    expect(within(deck()).getByText("Nothing to review.")).toBeDefined();
  });

  it("a focused card pushed back by a failed send hands focus to the card in front, and back when the refresh drops it", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, results: [{ kind: "proposal", id: 1, ok: false, error: "stale", message: "Out of date." }] }),
    });
    const { rerenderWith } = renderQueue({ v1: [PHONE], v2: [REPORT] }, []);
    (deck().querySelector('[data-pos="0"]') as HTMLElement).focus();
    fireEvent.keyDown(document.activeElement!, { key: "a" });
    await wait(4000);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Eastside Pantry: New phone number");
    rerenderWith({ v2: [REPORT] });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Westside Grocery: Public report “Hours are wrong or out of date”");
  });

  it("focus on the yes button follows to the next card's yes when it is a link", async () => {
    renderQueue();
    const yes = within(deck()).getByRole("button", { name: "Approve: New phone number for Eastside Pantry" });
    yes.focus();
    fireEvent.click(yes);
    expect(document.activeElement).toBe(within(deck()).getByRole("link", { name: "Fix link: Website link broken for Eastside Pantry" }));
  });

  it("a refresh that drops a decided item changes nothing on screen", async () => {
    const { rerenderWith } = renderQueue();
    press("Approve: New phone number for Eastside Pantry");
    await wait(4000);
    rerenderWith({ v1: [LINK], v2: [REMOVE, REPORT] });
    expect(topCard()).toBe("Eastside Pantry: Website link broken");
    expect(left()).toBe("4 left");
  });

  it("the keys: A or → the yes button, R or ← Reject, S Skip, U Undo; a held key does not repeat", async () => {
    renderQueue({ v1: [PHONE], v2: [REPORT] }, []);
    fireEvent.keyDown(deck(), { key: "a" });
    expect(statusLine()).toContain("Approved: New phone number");
    await wait(300);
    fireEvent.keyDown(deck(), { key: "u" });
    expect(topCard()).toBe("Eastside Pantry: New phone number");
    await wait(300);
    fireEvent.keyDown(deck(), { key: "s" });
    expect(topCard()).toBe("Westside Grocery: Public report “Hours are wrong or out of date”");
    await wait(300);
    fireEvent.keyDown(deck(), { key: "ArrowLeft", repeat: true });
    expect(left()).toBe("2 left");
    fireEvent.keyDown(deck(), { key: "ArrowLeft" });
    expect(left()).toBe("1 left");
    await wait(4000);
    expect(sentActions()).toEqual([[{ kind: "submission", id: 9, action: "reject" }]]);
  });

  it("when every card is decided it says so with the tally; Back to Places waits for the send", async () => {
    renderQueue({ v1: [PHONE] }, []);
    press("Approve: New phone number for Eastside Pantry");
    expect(within(deck()).getByText("Nothing left to review.")).toBeDefined();
    expect(within(deck()).getByText("1 approved · 0 rejected")).toBeDefined();

    // The done box's own button; the X in the top bar has the same name and does the same.
    fireEvent.click(within(deck()).getByText("Back to Places"));
    expect(sentActions()).toEqual([[{ kind: "proposal", id: 1, action: "approve" }]]);
    await wait(0);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: /^All places/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("empty: Nothing to review, or no match with Clear filters; Escape goes back to Places", async () => {
    renderQueue({}, []);
    expect(within(deck()).getByText("Nothing to review.")).toBeDefined();
    fireEvent.keyDown(deck(), { key: "Escape" });
    await wait(0);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("no match under the filters: Clear filters brings the cards back", async () => {
    renderQueue();
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "zzzz" } });
    expect(within(deck()).getByText("No places match your search or filters.")).toBeDefined();
    expect(left()).toBe("0 left · filtered");
    press("Clear filters");
    expect(left()).toBe("5 left");
  });

  it("a link out (Fix link) navigates only after the batch has been answered", async () => {
    renderQueue();
    press("Approve: New phone number for Eastside Pantry");
    await wait(800);
    fireEvent.click(within(deck()).getByRole("link", { name: "Fix link: Website link broken for Eastside Pantry" }));
    // Held: the edit page must not load the place as it was before the approval.
    expect(push).not.toHaveBeenCalled();
    await wait(0);
    expect(sentActions()).toEqual([[{ kind: "proposal", id: 1, action: "approve" }]]);
    expect(push).toHaveBeenCalledWith("/admin/venues/v1/edit?proposal=2");
    expect(fetchMock.mock.invocationCallOrder[0]).toBeLessThan(push.mock.invocationCallOrder[0]);
  });

  it("a link out while the reason box is open sends the reject with its typed reason before navigating", async () => {
    renderQueue({ v1: [PHONE], v2: [REPORT] }, []);
    press("Reject: New phone number for Eastside Pantry");
    press("Add a reason: New phone number for Eastside Pantry");
    fireEvent.change(within(deck()).getByLabelText(/Reason/), { target: { value: "Wrong place" } });
    // The next card is still live above the box: its Details hold Edit place.
    press("Details");
    fireEvent.click(within(deck()).getByRole("link", { name: "Edit place" }));
    await wait(0);
    expect(sentActions()).toEqual([[{ kind: "proposal", id: 1, action: "reject", reason: "Wrong place" }]]);
    expect(push).toHaveBeenCalledWith("/admin/venues/v2/edit");
    expect(fetchMock.mock.invocationCallOrder[0]).toBeLessThan(push.mock.invocationCallOrder[0]);
  });

  it("the X while the reason box is open sends the reject with its typed reason, then leaves", async () => {
    renderQueue({ v1: [PHONE], v2: [REPORT] }, []);
    press("Reject: New phone number for Eastside Pantry");
    press("Add a reason: New phone number for Eastside Pantry");
    fireEvent.change(within(deck()).getByLabelText(/Reason/), { target: { value: "Wrong place" } });
    press("Back to Places");
    await wait(0);
    expect(sentActions()).toEqual([[{ kind: "proposal", id: 1, action: "reject", reason: "Wrong place" }]]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: /^All places/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("Back to Places stays when the send it waited for fails, showing the card and its failure; a second press leaves", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({ ok: false }) });
    renderQueue({ v1: [PHONE] }, []);
    press("Approve: New phone number for Eastside Pantry");
    fireEvent.click(within(deck()).getByText("Back to Places"));
    await wait(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(topCard()).toBe("Eastside Pantry: New phone number");
    expect(within(deck()).getByRole("alert")).toHaveTextContent("This change was not saved. Try again.");
    expect(statusLine()).toContain("Not approved");
    expect(screen.getByRole("button", { name: /^All places/ })).toHaveAttribute("aria-pressed", "false");

    press("Back to Places");
    await wait(0);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: /^All places/ })).toHaveAttribute("aria-pressed", "true");
  });
});

describe("deckOrder", () => {
  const keys = ["a", "b", "c", "d"];
  const queued = (k: string) => ({ [k]: { action: { kind: "proposal", id: 1, action: "approve" }, status: "queued", seq: 1 } }) as OutboxState;

  it("leaves out what the outbox holds and the card whose reason box is open", () => {
    expect(deckOrder(keys, queued("a"), [], [], "c")).toEqual(["b", "d"]);
  });

  it("puts skipped cards behind the rest, in skip order, and an undone card first", () => {
    expect(deckOrder(keys, {}, ["b", "a"], [], null)).toEqual(["c", "d", "b", "a"]);
    expect(deckOrder(keys, {}, ["c"], ["d"], null)).toEqual(["d", "a", "b", "c"]);
  });

  it("brings a failed send back at the front", () => {
    const failed = { c: { action: { kind: "proposal", id: 3, action: "approve" }, status: "failed", seq: 1, message: "x" } } as OutboxState;
    expect(deckOrder(keys, failed, [], [], null)).toEqual(["c", "a", "b", "d"]);
  });

  it("a failed card that was then skipped goes to the back", () => {
    const failed = { c: { action: { kind: "proposal", id: 3, action: "approve" }, status: "failed", seq: 1, message: "x" } } as OutboxState;
    expect(deckOrder(keys, failed, ["c"], [], null)).toEqual(["a", "b", "d", "c"]);
  });
});
