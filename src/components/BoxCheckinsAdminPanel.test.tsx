/**
 * BoxCheckinsAdminPanel tests (Blessing Boxes slice 2). Same
 * useRouter-mocked pattern as ArchiveVenueButton.test.tsx: no real
 * navigation, just proves the POST call shape and that a success redraws
 * the row from the response without a refresh.
 */

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mockRefresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: mockRefresh }),
}));

import BoxCheckinsAdminPanel from "@/components/BoxCheckinsAdminPanel";
import type { AdminCheckinRow } from "@/lib/blessingBoxes";

const mockFetch = vi.fn();

beforeEach(() => {
  mockFetch.mockReset();
  mockRefresh.mockReset();
  vi.stubGlobal("fetch", mockFetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function makeRow(overrides: Partial<AdminCheckinRow> = {}): AdminCheckinRow {
  return {
    id: 1,
    venue_id: "box-1",
    kind: "filled",
    note: null,
    visibility: "visible",
    hidden_by: null,
    hidden_at: null,
    created_at: "2026-09-17T12:00:00.000Z",
    ...overrides,
  };
}

describe("BoxCheckinsAdminPanel — empty state", () => {
  test("shows 'No check-ins yet' when the list is empty", () => {
    render(<BoxCheckinsAdminPanel checkins={[]} />);
    expect(screen.getByText("No check-ins yet.")).toBeDefined();
  });
});

describe("BoxCheckinsAdminPanel — rendering", () => {
  test("renders every check-in, including hidden and problem rows", () => {
    render(
      <BoxCheckinsAdminPanel
        checkins={[
          makeRow({ id: 1, kind: "filled", note: "Stocked it" }),
          makeRow({ id: 2, kind: "problem", note: "Door broken", visibility: "visible" }),
          makeRow({ id: 3, kind: "took", visibility: "hidden", hidden_by: "admin@pueblofoodmap.com" }),
        ]}
      />,
    );
    expect(screen.getByText("Filled")).toBeDefined();
    expect(screen.getByText("Stocked it")).toBeDefined();
    expect(screen.getByText("Problem report")).toBeDefined();
    expect(screen.getByText("Door broken")).toBeDefined();
    expect(screen.getByText("Used the box")).toBeDefined();
    expect(screen.getByText(/hidden by admin@pueblofoodmap.com/)).toBeDefined();
  });

  test("a problem report is labeled 'Admin only'", () => {
    render(<BoxCheckinsAdminPanel checkins={[makeRow({ kind: "problem" })]} />);
    expect(screen.getByText("Admin only")).toBeDefined();
  });

  // ─── Needs ask (migration 0012) ─────────────────────────────────────────
  test("a 'took' row with picked needs shows the translated labels", () => {
    render(
      <BoxCheckinsAdminPanel
        checkins={[makeRow({ kind: "took", needs: JSON.stringify(["canned_food", "diapers"]) })]}
      />,
    );
    expect(screen.getByText("Needs: Canned food, Diapers")).toBeDefined();
  });

  test("a row with no needs (null) shows no 'Needs:' line", () => {
    render(<BoxCheckinsAdminPanel checkins={[makeRow({ kind: "took", needs: null })]} />);
    expect(screen.queryByText(/^Needs:/)).toBeNull();
  });

  test("malformed needs JSON never throws — degrades to no 'Needs:' line", () => {
    expect(() =>
      render(<BoxCheckinsAdminPanel checkins={[makeRow({ kind: "took", needs: "{not valid json" })]} />),
    ).not.toThrow();
    expect(screen.queryByText(/^Needs:/)).toBeNull();
  });

  test("a hidden row shows a 'Hidden' badge and an Unhide button; a visible row shows Hide", () => {
    render(
      <BoxCheckinsAdminPanel
        checkins={[makeRow({ id: 1, visibility: "visible" }), makeRow({ id: 2, visibility: "hidden" })]}
      />,
    );
    expect(screen.getByText("Hidden")).toBeDefined();
    expect(screen.getByRole("button", { name: /^Hide / })).toBeDefined();
    expect(screen.getByRole("button", { name: /^Unhide / })).toBeDefined();
  });

  // #926: each button's name says which check-in it acts on (its kind and
  // date), so a screen-reader user can tell the rows' buttons apart.
  test("each Hide button is named after its own check-in's kind", () => {
    render(
      <BoxCheckinsAdminPanel
        checkins={[makeRow({ id: 1, kind: "filled" }), makeRow({ id: 2, kind: "problem", note: "Door broken" })]}
      />,
    );
    expect(screen.getByRole("button", { name: /^Hide Filled \S/ })).toBeDefined();
    expect(screen.getByRole("button", { name: /^Hide Problem report \S/ })).toBeDefined();
  });
});

describe("BoxCheckinsAdminPanel — toggling visibility", () => {
  test("clicking Hide POSTs {visibility:'hidden'} to the checkin's visibility route", async () => {
    mockFetch.mockResolvedValueOnce({ status: 200 });
    const user = userEvent.setup();
    render(<BoxCheckinsAdminPanel checkins={[makeRow({ id: 7, visibility: "visible" })]} />);

    await user.click(screen.getByRole("button", { name: /^Hide / }));

    expect(mockFetch).toHaveBeenCalledWith(
      "/api/admin/box-checkins/7/visibility",
      expect.objectContaining({ method: "POST" }),
    );
    const body = JSON.parse((mockFetch.mock.calls[0][1] as RequestInit).body as string);
    expect(body).toEqual({ visibility: "hidden" });
  });

  test("clicking Unhide POSTs {visibility:'visible'}", async () => {
    mockFetch.mockResolvedValueOnce({ status: 200 });
    const user = userEvent.setup();
    render(<BoxCheckinsAdminPanel checkins={[makeRow({ id: 9, visibility: "hidden" })]} />);

    await user.click(screen.getByRole("button", { name: /^Unhide / }));

    const body = JSON.parse((mockFetch.mock.calls[0][1] as RequestInit).body as string);
    expect(body).toEqual({ visibility: "visible" });
  });

  // The row redraws from the route's response (visibility + hidden_by), so
  // the whole edit page is never refetched for one badge.
  test.each([
    {
      start: makeRow({ id: 1, visibility: "visible" }),
      press: /^Hide /,
      response: { ok: true, id: 1, visibility: "hidden", hidden_by: "admin@pueblofoodmap.com", hidden_at: "2026-09-18T00:00:00.000Z" },
      after: /^Unhide /,
      hiddenBy: true,
    },
    {
      start: makeRow({ id: 1, visibility: "hidden", hidden_by: "admin@pueblofoodmap.com", hidden_at: "2026-09-18T00:00:00.000Z" }),
      press: /^Unhide /,
      response: { ok: true, id: 1, visibility: "visible", hidden_by: null, hidden_at: null },
      after: /^Hide /,
      hiddenBy: false,
    },
  ])("a successful toggle to $response.visibility redraws the row from the response, no router.refresh()", async ({ start, press, response, after, hiddenBy }) => {
    mockFetch.mockResolvedValueOnce({ status: 200, json: async () => response });
    const user = userEvent.setup();
    render(<BoxCheckinsAdminPanel checkins={[start]} />);

    await user.click(screen.getByRole("button", { name: press }));

    await waitFor(() => expect(screen.getByRole("button", { name: after })).toBeDefined());
    expect(screen.queryByText(/hidden by admin@pueblofoodmap.com/) !== null).toBe(hiddenBy);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  test("a non-200 response shows an inline error and does not refresh", async () => {
    mockFetch.mockResolvedValueOnce({ status: 500 });
    const user = userEvent.setup();
    render(<BoxCheckinsAdminPanel checkins={[makeRow({ id: 1 })]} />);

    await user.click(screen.getByRole("button", { name: /^Hide / }));

    await waitFor(() => expect(screen.getByText("The check-in was not hidden. Try again.")).toBeDefined());
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  test("a network failure shows the same inline error", async () => {
    mockFetch.mockRejectedValueOnce(new Error("network down"));
    const user = userEvent.setup();
    render(<BoxCheckinsAdminPanel checkins={[makeRow({ id: 1 })]} />);

    await user.click(screen.getByRole("button", { name: /^Hide / }));

    await waitFor(() => expect(screen.getByText("The check-in was not hidden. Try again.")).toBeDefined());
  });

  // #926: keyboard focus must not fall to the top of the page while Hide works.
  test("the pressed button keeps focus while it works and after, and a second press sends nothing", async () => {
    let resolve: (v: { status: number }) => void = () => {};
    mockFetch.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    const user = userEvent.setup();
    render(<BoxCheckinsAdminPanel checkins={[makeRow({ id: 1 })]} />);

    const button = screen.getByRole("button", { name: /^Hide / });
    button.focus();
    await user.keyboard("{Enter}");
    expect(button).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(mockFetch).toHaveBeenCalledTimes(1);

    resolve({ status: 500 });
    await waitFor(() => expect(screen.getByRole("alert")).toBeDefined());
    expect(button).toHaveFocus();
  });

  test("toggling one row's button does not disable a different row's button", async () => {
    mockFetch.mockImplementation(() => new Promise(() => {})); // never resolves
    const user = userEvent.setup();
    render(
      <BoxCheckinsAdminPanel
        checkins={[makeRow({ id: 1, visibility: "visible" }), makeRow({ id: 2, visibility: "visible" })]}
      />,
    );

    const buttons = screen.getAllByRole("button", { name: /^Hide / });
    await user.click(buttons[0]);

    await waitFor(() => expect(screen.getByRole("button", { name: /^Saving… / })).toBeDefined());
    const stillIdle = screen.getAllByRole("button", { name: /^Hide / });
    expect(stillIdle).toHaveLength(1); // the other row's button is untouched
    expect(stillIdle[0]).not.toBeDisabled();
  });
});
