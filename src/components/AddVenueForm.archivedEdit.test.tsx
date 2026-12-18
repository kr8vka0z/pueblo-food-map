/**
 * Regression test for #568 item 1 — new file because
 * src/components/AddVenueForm.test.tsx is an existing test file
 * (write-guarded on fix/* branches); this covers ONLY the new 409
 * (archived-venue) branch, not the rest of the form (see that file for
 * validation, create/edit submit, and the 422 field-error mapping).
 */

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mockPush = vi.fn();
const mockRefresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, refresh: mockRefresh }),
}));

import AddVenueForm from "@/components/AddVenueForm";

const mockFetch = vi.fn();

beforeEach(() => {
  mockFetch.mockReset();
  mockPush.mockReset();
  mockRefresh.mockReset();
  vi.stubGlobal("fetch", mockFetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function fillRequiredFields(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/^Name/i), "Eastside Pantry");
  await user.selectOptions(screen.getByLabelText(/^Category/i), "pantry");
  await user.type(screen.getByLabelText(/^Address/i), "123 Test St, Pueblo, CO");
  fireEvent.change(screen.getByLabelText(/^Latitude/i), { target: { value: "38.25" } });
  fireEvent.change(screen.getByLabelText(/^Longitude/i), { target: { value: "-104.6" } });
}

describe("AddVenueForm — PATCH 409 (archived venue, #568 item 1)", () => {
  test("shows the route's own message, not the generic 'Something went wrong'", async () => {
    mockFetch.mockResolvedValueOnce({
      status: 409,
      json: async () => ({
        ok: false,
        error: "archived",
        message: "This venue is archived and can't be edited. Archiving is final — there is no restore/edit path today.",
      }),
    });
    const user = userEvent.setup();
    render(<AddVenueForm venueId="manual-abc" />);
    await fillRequiredFields(user);

    await user.click(screen.getByRole("button", { name: /Save changes/i }));

    expect(await screen.findByText(/this venue is archived/i)).toBeDefined();
    expect(screen.queryByText(/something went wrong/i)).toBeNull();
    expect(mockPush).not.toHaveBeenCalled();
  });

  test("a 409 with no readable body falls back to a specific-enough message, still not the generic copy", async () => {
    mockFetch.mockResolvedValueOnce({ status: 409, json: async () => { throw new Error("bad json"); } });
    const user = userEvent.setup();
    render(<AddVenueForm venueId="manual-abc" />);
    await fillRequiredFields(user);

    await user.click(screen.getByRole("button", { name: /Save changes/i }));

    expect(await screen.findByText(/can’t be edited right now/i)).toBeDefined();
  });
});

// #992: the red box sits at the top of the form, often screens above the
// stuck save bar that was pressed; every refused save must move focus to it.
describe("AddVenueForm — a refused save moves focus to the red box (#992)", () => {
  test.each([
    ["409", () => mockFetch.mockResolvedValueOnce({ status: 409, json: async () => ({ error: "archived", message: "Refused." }) })],
    ["500", () => mockFetch.mockResolvedValueOnce({ status: 500, json: async () => ({}) })],
    ["a thrown fetch", () => mockFetch.mockRejectedValueOnce(new Error("offline"))],
  ])("%s", async (_name, arrange) => {
    arrange();
    const user = userEvent.setup();
    render(<AddVenueForm venueId="manual-abc" />);
    await fillRequiredFields(user);

    await user.click(screen.getByRole("button", { name: /Save changes/i }));

    const alert = await screen.findByRole("alert");
    await vi.waitFor(() => expect(document.activeElement).toBe(alert));
  });
});

describe("AddVenueForm — a removed place is read-only (#992)", () => {
  test("every field is off and there is no save control", () => {
    render(<AddVenueForm venueId="manual-abc" initialValues={{ name: "Old Pantry", category: "pantry" }} readOnly />);

    expect(screen.queryByRole("button", { name: /Save changes/i })).toBeNull();
    expect(screen.queryByRole("link", { name: /Cancel/i })).toBeNull();
    expect(screen.getByLabelText(/^Name/i).matches(":disabled")).toBe(true);
    expect(screen.getByLabelText(/^Address/i).matches(":disabled")).toBe(true);
    expect(screen.getByRole("button", { name: /Find location/i }).matches(":disabled")).toBe(true);
  });
});
