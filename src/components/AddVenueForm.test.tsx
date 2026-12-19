/**
 * AddVenueForm tests (#254).
 *
 * Covers:
 *   1. Every field renders with an accessible label.
 *   2. Source defaults to "Manual entry".
 *   3. Client-side validation blocks submit on an empty required field
 *      (fetch never called).
 *   4. A valid submit POSTs the expected JSON body to /api/admin/venues.
 *   5. A server 422 response renders the returned per-field error inline.
 *   6. A successful (201) submit redirects to /admin and calls
 *      router.refresh().
 *   7. initialValues pre-fills the form (the seam a parent uses to render
 *      a sample-data preview screenshot).
 *
 * next/navigation's useRouter is mocked module-wide (no existing precedent
 * in this codebase to follow — this is the first client component here
 * that navigates) since @testing-library/react's plain render() has no
 * App Router context to satisfy useRouter()'s real implementation.
 */

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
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

// Use fireEvent.change for boilerplate required-field setup instead of typing
// ~40 keystrokes per test (individual interactions under test still use userEvent).
function fillRequiredFields() {
  fireEvent.change(screen.getByLabelText(/^Name/i), { target: { value: "Eastside Pantry" } });
  fireEvent.change(screen.getByLabelText(/^Category/i), { target: { value: "pantry" } });
  fireEvent.change(screen.getByLabelText(/^Address/i), { target: { value: "123 Test St, Pueblo, CO" } });
  fireEvent.change(screen.getByLabelText(/^Latitude/i), { target: { value: "38.25" } });
  fireEvent.change(screen.getByLabelText(/^Longitude/i), { target: { value: "-104.6" } });
}

describe("AddVenueForm — rendering", () => {
  test("every field has an accessible label", () => {
    render(<AddVenueForm />);
    expect(screen.getByLabelText(/^Name/i)).toBeDefined();
    expect(screen.getByLabelText(/^Category/i)).toBeDefined();
    expect(screen.getByLabelText(/^Address/i)).toBeDefined();
    expect(screen.getByLabelText(/^Last verified/i)).toBeDefined();
    expect(screen.getByLabelText(/^Latitude/i)).toBeDefined();
    expect(screen.getByLabelText(/^Longitude/i)).toBeDefined();
    expect(screen.getByLabelText("Monday")).toBeDefined();
    expect(screen.getByLabelText("Sunday")).toBeDefined();
    // SNAP / WIC are sliders of radios now (#926 decision 10): named groups.
    expect(screen.getByRole("group", { name: /^Accepts SNAP/i })).toBeDefined();
    expect(screen.getByRole("group", { name: /^Accepts WIC/i })).toBeDefined();
    expect(screen.getByLabelText(/^Phone/i)).toBeDefined();
    expect(screen.getByLabelText(/^Email/i)).toBeDefined();
    expect(screen.getByLabelText(/^Website/i)).toBeDefined();
    expect(screen.getByLabelText(/^Operator/i)).toBeDefined();
    expect(screen.getByLabelText(/^Notes/i)).toBeDefined();
    expect(screen.getByLabelText(/^Source/i)).toBeDefined();
    expect(screen.getByLabelText(/Outside Pueblo County/i)).toBeDefined();
    expect(screen.getByRole("button", { name: /Add place/i })).toBeDefined();
  });

  test("Source defaults to 'Manual entry'", () => {
    render(<AddVenueForm />);
    expect((screen.getByLabelText(/^Source/i) as HTMLInputElement).value).toBe("Manual entry");
  });

  test("initialValues pre-fills the form (the preview-screenshot seam)", () => {
    render(<AddVenueForm initialValues={{ name: "Sample Venue", category: "pantry" }} />);
    expect((screen.getByLabelText(/^Name/i) as HTMLInputElement).value).toBe("Sample Venue");
    expect((screen.getByLabelText(/^Category/i) as HTMLSelectElement).value).toBe("pantry");
  });
});

describe("AddVenueForm — client-side validation", () => {
  test("blocks submit when a required field is empty; fetch is never called", async () => {
    const user = userEvent.setup();
    render(<AddVenueForm />);

    await user.click(screen.getByRole("button", { name: /Add place/i }));

    expect(await screen.findByText(/Name is required/i)).toBeDefined();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  // #926: the errors sit above the fold, so focus goes to the first box that is wrong, not left on the button.
  test("a refused save puts focus in the first box that is wrong", async () => {
    const user = userEvent.setup();
    render(<AddVenueForm />);
    await user.type(screen.getByLabelText(/^Name/i), "Eastside Pantry");

    await user.click(screen.getByRole("button", { name: /Add place/i }));

    await waitFor(() => expect(screen.getByLabelText(/^Category/i)).toHaveFocus());
  });
});

describe("AddVenueForm — submit", () => {
  test("a valid submit POSTs the expected JSON body to /api/admin/venues", async () => {
    mockFetch.mockResolvedValueOnce({ status: 201, json: async () => ({ id: "manual-abc" }) });
    const user = userEvent.setup();
    render(<AddVenueForm />);
    fillRequiredFields();

    await user.click(screen.getByRole("button", { name: /Add place/i }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/admin/venues");
    expect(init.method).toBe("POST");
    const body = JSON.parse(init.body as string);
    expect(body.name).toBe("Eastside Pantry");
    expect(body.category).toBe("pantry");
    expect(body.address).toBe("123 Test St, Pueblo, CO");
    expect(body.lat).toBe(38.25);
    expect(body.lng).toBe(-104.6);
    expect(body.source).toBe("Manual entry");
    expect(body.outside_county).toBe(0);
    expect(body.accepts_snap).toBeNull();
    expect(body.accepts_wic).toBeNull();
    expect(body.hours_weekly).toBeUndefined();
  });

  test.each([
    ["Yes", 1],
    ["No", 0],
  ])("picking %s on the SNAP and WIC sliders sends %d for both", async (label, sent) => {
    mockFetch.mockResolvedValueOnce({ status: 201, json: async () => ({ id: "manual-abc" }) });
    const user = userEvent.setup();
    render(<AddVenueForm />);
    fillRequiredFields();
    for (const group of [/^Accepts SNAP/i, /^Accepts WIC/i]) {
      await user.click(within(screen.getByRole("group", { name: group })).getByRole("radio", { name: label }));
    }

    await user.click(screen.getByRole("button", { name: /Add place/i }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    const body = JSON.parse((mockFetch.mock.calls[0] as [string, RequestInit])[1].body as string);
    expect(body.accepts_snap).toBe(sent);
    expect(body.accepts_wic).toBe(sent);
  });

  test("Enter in a text box still saves with Cancel in the save row", async () => {
    mockFetch.mockResolvedValueOnce({ status: 201, json: async () => ({ id: "manual-abc" }) });
    const user = userEvent.setup();
    render(<AddVenueForm />);
    fillRequiredFields();

    await user.type(screen.getByLabelText(/^Source/i), "{Enter}");

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    expect(mockPush).toHaveBeenCalledWith("/admin/places");
  });

  // #926: nobody leaves the page while a save still lands, and Cancel goes
  // where that save would have gone (a review hand-off returns to its list).
  test("while a save runs, Cancel is off and its click is stopped; it points where Save lands", async () => {
    mockFetch.mockReturnValueOnce(new Promise(() => {})); // the save never answers
    const user = userEvent.setup();
    render(<AddVenueForm venueId="manual-abc" proposalId={748} />);
    const cancel = screen.getByRole("link", { name: "Cancel" });
    expect(cancel.getAttribute("href")).toBe("/admin/places?show=review");
    expect(cancel).not.toHaveAttribute("aria-disabled");
    fillRequiredFields();

    await user.click(screen.getByRole("button", { name: /Save changes/i }));

    await waitFor(() => expect(cancel).toHaveAttribute("aria-disabled", "true"));
    expect(cancel).toHaveAttribute("tabindex", "-1");
    // fireEvent returns false when a handler called preventDefault: the link does not navigate.
    expect(fireEvent.click(cancel)).toBe(false);
  });

  test("a server 422 response renders the returned per-field error inline, no redirect", async () => {
    mockFetch.mockResolvedValueOnce({
      status: 422,
      json: async () => ({ ok: false, errors: { name: "That name is already in use." } }),
    });
    const user = userEvent.setup();
    render(<AddVenueForm />);
    fillRequiredFields();

    await user.click(screen.getByRole("button", { name: /Add place/i }));

    expect(await screen.findByText("That name is already in use.")).toBeDefined();
    expect(mockPush).not.toHaveBeenCalled();
  });

  test("a successful (201) submit redirects to /admin and refreshes", async () => {
    mockFetch.mockResolvedValueOnce({ status: 201, json: async () => ({ id: "manual-abc" }) });
    const user = userEvent.setup();
    render(<AddVenueForm />);
    fillRequiredFields();

    await user.click(screen.getByRole("button", { name: /Add place/i }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/admin/places"));
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  test("a network-level failure shows a generic error banner, no redirect", async () => {
    mockFetch.mockRejectedValueOnce(new Error("network down"));
    const user = userEvent.setup();
    render(<AddVenueForm />);
    fillRequiredFields();

    await user.click(screen.getByRole("button", { name: /Add place/i }));

    expect(await screen.findByRole("alert")).toBeDefined();
    expect(mockPush).not.toHaveBeenCalled();
  });
});

describe("AddVenueForm — edit mode (#255)", () => {
  test("venueId present -> submit button reads 'Save changes', not 'Add place'", () => {
    render(<AddVenueForm venueId="manual-abc" initialValues={{ name: "Eastside Pantry" }} />);
    expect(screen.getByRole("button", { name: /Save changes/i })).toBeDefined();
    expect(screen.queryByRole("button", { name: /^Add place$/i })).toBeNull();
  });

  test("a valid submit PATCHes /api/admin/venues/<id> (not POST /api/admin/venues)", async () => {
    mockFetch.mockResolvedValueOnce({ status: 200, json: async () => ({ ok: true, id: "manual-abc" }) });
    const user = userEvent.setup();
    render(<AddVenueForm venueId="manual-abc" />);
    fillRequiredFields();

    await user.click(screen.getByRole("button", { name: /Save changes/i }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/admin/venues/manual-abc");
    expect(init.method).toBe("PATCH");
  });

  test("a successful (200) edit submit redirects to /admin and refreshes", async () => {
    mockFetch.mockResolvedValueOnce({ status: 200, json: async () => ({ ok: true, id: "manual-abc" }) });
    const user = userEvent.setup();
    render(<AddVenueForm venueId="manual-abc" />);
    fillRequiredFields();

    await user.click(screen.getByRole("button", { name: /Save changes/i }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/admin/places"));
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  test("a server 422 response on edit renders the returned per-field error inline, no redirect", async () => {
    mockFetch.mockResolvedValueOnce({
      status: 422,
      json: async () => ({ ok: false, errors: { name: "That name is already in use." } }),
    });
    const user = userEvent.setup();
    render(<AddVenueForm venueId="manual-abc" />);
    fillRequiredFields();

    await user.click(screen.getByRole("button", { name: /Save changes/i }));

    expect(await screen.findByText("That name is already in use.")).toBeDefined();
    expect(mockPush).not.toHaveBeenCalled();
  });

  test("a 201 response (create's success status) is NOT treated as success in edit mode", async () => {
    mockFetch.mockResolvedValueOnce({ status: 201, json: async () => ({ id: "manual-abc" }) });
    const user = userEvent.setup();
    render(<AddVenueForm venueId="manual-abc" />);
    fillRequiredFields();

    await user.click(screen.getByRole("button", { name: /Save changes/i }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    expect(mockPush).not.toHaveBeenCalled();
  });
});

describe("AddVenueForm — submissionId threading (#259)", () => {
  test("create mode + submissionId -> POST body includes submissionId", async () => {
    mockFetch.mockResolvedValueOnce({ status: 201, json: async () => ({ id: "manual-abc" }) });
    const user = userEvent.setup();
    render(<AddVenueForm submissionId={42} />);
    fillRequiredFields();

    await user.click(screen.getByRole("button", { name: /Add place/i }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.submissionId).toBe(42);
  });

  test("create mode WITHOUT submissionId -> POST body omits submissionId entirely", async () => {
    mockFetch.mockResolvedValueOnce({ status: 201, json: async () => ({ id: "manual-abc" }) });
    const user = userEvent.setup();
    render(<AddVenueForm />);
    fillRequiredFields();

    await user.click(screen.getByRole("button", { name: /Add place/i }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.submissionId).toBeUndefined();
  });

  test("a successful create WITH submissionId redirects to /admin/places?show=review&from=public (#675: back to Places' review filter, /admin/submissions is now a redirect), not /admin", async () => {
    mockFetch.mockResolvedValueOnce({ status: 201, json: async () => ({ id: "manual-abc" }) });
    const user = userEvent.setup();
    render(<AddVenueForm submissionId={42} />);
    fillRequiredFields();

    await user.click(screen.getByRole("button", { name: /Add place/i }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/admin/places?show=review&from=public"));
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  test("a successful create WITHOUT submissionId still redirects to /admin/places (unchanged)", async () => {
    mockFetch.mockResolvedValueOnce({ status: 201, json: async () => ({ id: "manual-abc" }) });
    const user = userEvent.setup();
    render(<AddVenueForm />);
    fillRequiredFields();

    await user.click(screen.getByRole("button", { name: /Add place/i }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/admin/places"));
  });

  test("edit mode ignores submissionId entirely: PATCH body omits it, redirect still goes to /admin/places", async () => {
    mockFetch.mockResolvedValueOnce({ status: 200, json: async () => ({ ok: true, id: "manual-abc" }) });
    const user = userEvent.setup();
    render(<AddVenueForm venueId="manual-abc" submissionId={42} />);
    fillRequiredFields();

    await user.click(screen.getByRole("button", { name: /Save changes/i }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.submissionId).toBeUndefined();
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/admin/places"));
  });
});

describe("AddVenueForm — proposalId threading (#390 edit / #674 create)", () => {
  test("edit mode + proposalId -> PATCH body includes proposalId", async () => {
    mockFetch.mockResolvedValueOnce({ status: 200, json: async () => ({ ok: true, id: "manual-abc" }) });
    const user = userEvent.setup();
    render(<AddVenueForm venueId="manual-abc" proposalId={748} />);
    fillRequiredFields();

    await user.click(screen.getByRole("button", { name: /Save changes/i }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.proposalId).toBe(748);
  });

  test("edit mode WITHOUT proposalId -> PATCH body omits proposalId entirely", async () => {
    mockFetch.mockResolvedValueOnce({ status: 200, json: async () => ({ ok: true, id: "manual-abc" }) });
    const user = userEvent.setup();
    render(<AddVenueForm venueId="manual-abc" />);
    fillRequiredFields();

    await user.click(screen.getByRole("button", { name: /Save changes/i }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.proposalId).toBeUndefined();
  });

  // #674 changed this from "create mode ignores proposalId" to "create mode
  // sends it too" — the issue's own acceptance criteria: "`add` proposals
  // open /admin/venues/new?proposal=<id> prefilled... saving approves it as
  // a Draft" requires POST /api/admin/venues to receive proposalId so it
  // can approve the originating change_proposals row atomically (see that
  // route's own header).
  test("create mode + proposalId -> POST body includes proposalId (#674)", async () => {
    mockFetch.mockResolvedValueOnce({ status: 201, json: async () => ({ ok: true, id: "osm-node-new" }) });
    const user = userEvent.setup();
    render(<AddVenueForm proposalId={748} />);
    fillRequiredFields();

    await user.click(screen.getByRole("button", { name: /Add place/i }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.proposalId).toBe(748);
  });

  // #674: "The Data refresh tab and /admin/flags go away" — either mode's
  // proposal-approving success now lands on the Places tab's "To review"
  // filter instead of the retired /admin/flags queue.
  test("a successful edit WITH proposalId redirects to /admin/places?show=review, not /admin/flags", async () => {
    mockFetch.mockResolvedValueOnce({ status: 200, json: async () => ({ ok: true, id: "manual-abc" }) });
    const user = userEvent.setup();
    render(<AddVenueForm venueId="manual-abc" proposalId={748} />);
    fillRequiredFields();

    await user.click(screen.getByRole("button", { name: /Save changes/i }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/admin/places?show=review"));
  });

  test("a successful create WITH proposalId redirects to /admin/places?show=review (#674)", async () => {
    mockFetch.mockResolvedValueOnce({ status: 201, json: async () => ({ ok: true, id: "osm-node-new" }) });
    const user = userEvent.setup();
    render(<AddVenueForm proposalId={748} />);
    fillRequiredFields();

    await user.click(screen.getByRole("button", { name: /Add place/i }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/admin/places?show=review"));
  });
});

describe("AddVenueForm — geocode (Find location from address)", () => {
  // #992 D2-19: the button stays pressable; with no address it looks nothing up and says what to type.
  test("pressed with a blank address, it sends nothing and says to type the address first", async () => {
    const user = userEvent.setup();
    render(<AddVenueForm />);

    await user.click(screen.getByRole("button", { name: /Find location from address/i }));

    expect(await screen.findByText(/Type the address above first/i)).toBeDefined();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  test("a single match calls /api/admin/geocode, fills lat/lng, and shows a confirmation", async () => {
    mockFetch.mockResolvedValueOnce({
      status: 200,
      json: async () => ({
        matches: [{ lat: 38.25, lng: -104.6, matchedAddress: "123 MAIN ST, PUEBLO, CO, 81003" }],
      }),
    });
    const user = userEvent.setup();
    render(<AddVenueForm />);
    await user.type(screen.getByLabelText(/^Address/i), "123 Main St, Pueblo, CO");

    await user.click(screen.getByRole("button", { name: /Find location from address/i }));

    expect(await screen.findByText(/Found: 123 MAIN ST, PUEBLO, CO, 81003/i)).toBeDefined();
    expect((screen.getByLabelText(/^Latitude/i) as HTMLInputElement).value).toBe("38.25");
    expect((screen.getByLabelText(/^Longitude/i) as HTMLInputElement).value).toBe("-104.6");

    const [url] = mockFetch.mock.calls[0] as [string];
    expect(url).toBe("/api/admin/geocode?q=" + encodeURIComponent("123 Main St, Pueblo, CO"));
  });

  test("multiple matches render a labeled, keyboard-reachable pick list; choosing one fills lat/lng", async () => {
    mockFetch.mockResolvedValueOnce({
      status: 200,
      json: async () => ({
        matches: [
          { lat: 38.25, lng: -104.6, matchedAddress: "123 MAIN ST, PUEBLO, CO, 81003" },
          { lat: 38.26, lng: -104.61, matchedAddress: "123 MAIN AVE, PUEBLO, CO, 81003" },
        ],
      }),
    });
    const user = userEvent.setup();
    render(<AddVenueForm />);
    await user.type(screen.getByLabelText(/^Address/i), "123 Main, Pueblo, CO");

    await user.click(screen.getByRole("button", { name: /Find location from address/i }));

    // A real <button> in the pick list (not a div with a click handler) is
    // inherently reachable via Tab and operable via Enter/Space — asserting
    // getByRole("button", ...) finds it IS the keyboard-navigable guarantee.
    const candidate = await screen.findByRole("button", { name: "123 MAIN AVE, PUEBLO, CO, 81003" });
    await user.click(candidate);

    expect((screen.getByLabelText(/^Latitude/i) as HTMLInputElement).value).toBe("38.26");
    expect((screen.getByLabelText(/^Longitude/i) as HTMLInputElement).value).toBe("-104.61");
  });

  test("0 matches shows a no-match message and leaves lat/lng untouched", async () => {
    mockFetch.mockResolvedValueOnce({ status: 200, json: async () => ({ matches: [] }) });
    const user = userEvent.setup();
    render(<AddVenueForm />);
    await user.type(screen.getByLabelText(/^Address/i), "a nonsense address");

    await user.click(screen.getByRole("button", { name: /Find location from address/i }));

    expect(await screen.findByText(/No match found/i)).toBeDefined();
    expect((screen.getByLabelText(/^Latitude/i) as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText(/^Longitude/i) as HTMLInputElement).value).toBe("");
  });

  test("a non-200 response shows the fallback message instead of crashing", async () => {
    mockFetch.mockResolvedValueOnce({ status: 502, json: async () => ({ error: "boom" }) });
    const user = userEvent.setup();
    render(<AddVenueForm />);
    await user.type(screen.getByLabelText(/^Address/i), "123 Main St, Pueblo, CO");

    await user.click(screen.getByRole("button", { name: /Find location from address/i }));

    expect(await screen.findByText(/Location lookup is unavailable right now/i)).toBeDefined();
  });

  test("a network-level failure shows the fallback message instead of crashing", async () => {
    mockFetch.mockRejectedValueOnce(new Error("network down"));
    const user = userEvent.setup();
    render(<AddVenueForm />);
    await user.type(screen.getByLabelText(/^Address/i), "123 Main St, Pueblo, CO");

    await user.click(screen.getByRole("button", { name: /Find location from address/i }));

    expect(await screen.findByText(/Location lookup is unavailable right now/i)).toBeDefined();
  });
});

describe("AddVenueForm — lat/lng wheel guard", () => {
  test("a wheel scroll over a focused Latitude/Longitude field blurs it instead of silently changing the value", () => {
    // These two number inputs set the coordinates a venue pin is drawn at on
    // the public map, so a mouse-wheel scroll silently incrementing or
    // decrementing a focused value here is a data-integrity hazard, not a
    // cosmetic quirk — the field must lose focus before the wheel event can
    // reach its value.
    render(<AddVenueForm />);
    const lat = screen.getByLabelText(/^Latitude/i);
    const lng = screen.getByLabelText(/^Longitude/i);

    lat.focus();
    expect(document.activeElement).toBe(lat);
    fireEvent.wheel(lat);
    expect(document.activeElement).not.toBe(lat);

    lng.focus();
    expect(document.activeElement).toBe(lng);
    fireEvent.wheel(lng);
    expect(document.activeElement).not.toBe(lng);
  });
});

// #992 D1-3: the same unsaved guard as the event form (useUnsavedGuard) holds
// the form's own Cancel while something is typed, and only Leave goes there.
describe("AddVenueForm — unsaved changes", () => {
  test("Cancel is held while the form has changes; Leave goes where Cancel points", async () => {
    const user = userEvent.setup();
    render(<AddVenueForm />);
    await user.type(screen.getByLabelText(/^Name/i), "Eastside Pantry");

    await user.click(screen.getByRole("link", { name: "Cancel" }));
    expect(mockPush).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Leave" }));
    expect(mockPush).toHaveBeenCalledWith("/admin/places");
  });
});

// #992 D2-10/D2-11: the form was regrouped into sections and the hours got a
// copy shortcut; neither may change what a save sends.
describe("AddVenueForm — the saved body after the regrouping", () => {
  const MON = "9:00 AM - 12:00 PM, 1:00 PM - 5:00 PM";
  const OTHER_DAYS = ["Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

  async function fillEverything(user: ReturnType<typeof userEvent.setup>) {
    fillRequiredFields();
    fireEvent.change(screen.getByLabelText(/^Phone/i), { target: { value: "719-555-0100" } });
    fireEvent.change(screen.getByLabelText(/^Email/i), { target: { value: "info@example.com" } });
    fireEvent.change(screen.getByLabelText(/^Website/i), { target: { value: "https://example.com" } });
    fireEvent.change(screen.getByLabelText(/^Operator/i), { target: { value: "Eastside Church" } });
    fireEvent.change(screen.getByLabelText(/^Notes/i), { target: { value: "Bring ID." } });
    await user.click(screen.getByLabelText(/Outside Pueblo County/i));
    fireEvent.change(screen.getByLabelText("Monday"), { target: { value: MON } });
  }

  async function savedBody(user: ReturnType<typeof userEvent.setup>) {
    mockFetch.mockResolvedValueOnce({ status: 201, json: async () => ({ id: "manual-abc" }) });
    await user.click(screen.getByRole("button", { name: /Add place/i }));
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    return JSON.parse((mockFetch.mock.calls[0] as [string, RequestInit])[1].body as string);
  }

  test("every field typed by hand sends the same body as before", async () => {
    const user = userEvent.setup();
    render(<AddVenueForm todayYmd="2026-12-18" />);
    await fillEverything(user);
    for (const day of OTHER_DAYS) fireEvent.change(screen.getByLabelText(day), { target: { value: MON } });

    const slots = ["9:00 AM - 12:00 PM", "1:00 PM - 5:00 PM"];
    expect(await savedBody(user)).toEqual({
      name: "Eastside Pantry",
      category: "pantry",
      lat: 38.25,
      lng: -104.6,
      address: "123 Test St, Pueblo, CO",
      source: "Manual entry",
      last_verified: "2026-12-18",
      hours_weekly: { mon: slots, tue: slots, wed: slots, thu: slots, fri: slots, sat: slots, sun: slots },
      accepts_snap: null,
      accepts_wic: null,
      phone: "719-555-0100",
      email: "info@example.com",
      url: "https://example.com",
      operator: "Eastside Church",
      notes: "Bring ID.",
      outside_county: 1,
    });
  });

  test("Copy Monday to every day fills the other six boxes and saves what typing them would", async () => {
    const user = userEvent.setup();
    const typed = render(<AddVenueForm todayYmd="2026-12-18" />);
    await fillEverything(user);
    for (const day of OTHER_DAYS) fireEvent.change(screen.getByLabelText(day), { target: { value: MON } });
    const byHand = await savedBody(user);
    typed.unmount();
    mockFetch.mockReset();

    render(<AddVenueForm todayYmd="2026-12-18" />);
    await fillEverything(user);
    await user.click(screen.getByRole("button", { name: "Copy Monday to every day" }));
    for (const day of OTHER_DAYS) expect(screen.getByLabelText(day)).toHaveValue(MON);

    expect(await savedBody(user)).toEqual(byHand);
  });
});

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
    fillRequiredFields();

    await user.click(screen.getByRole("button", { name: /Save changes/i }));

    expect(await screen.findByText(/this venue is archived/i)).toBeDefined();
    expect(screen.queryByText(/something went wrong/i)).toBeNull();
    expect(mockPush).not.toHaveBeenCalled();
  });

  test("a 409 with no readable body falls back to a specific-enough message, still not the generic copy", async () => {
    mockFetch.mockResolvedValueOnce({ status: 409, json: async () => { throw new Error("bad json"); } });
    const user = userEvent.setup();
    render(<AddVenueForm venueId="manual-abc" />);
    fillRequiredFields();

    await user.click(screen.getByRole("button", { name: /Save changes/i }));

    expect(await screen.findByText(/can’t be edited right now/i)).toBeDefined();
  });
});

describe("AddVenueForm — a refused save moves focus to the red box (#992)", () => {
  test.each([
    ["409", () => mockFetch.mockResolvedValueOnce({ status: 409, json: async () => ({ error: "archived", message: "Refused." }) })],
    ["500", () => mockFetch.mockResolvedValueOnce({ status: 500, json: async () => ({}) })],
    ["a thrown fetch", () => mockFetch.mockRejectedValueOnce(new Error("offline"))],
  ])("%s", async (_name, arrange) => {
    arrange();
    const user = userEvent.setup();
    render(<AddVenueForm venueId="manual-abc" />);
    fillRequiredFields();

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

describe("AddVenueForm — expectedUpdatedAt threading (#265)", () => {
  test("edit mode + expectedUpdatedAt -> PATCH body includes it verbatim", async () => {
    mockFetch.mockResolvedValueOnce({ status: 200, json: async () => ({ ok: true, id: "manual-abc" }) });
    const user = userEvent.setup();
    render(<AddVenueForm venueId="manual-abc" expectedUpdatedAt="2026-01-01T00:00:00.000Z" />);
    fillRequiredFields();

    await user.click(screen.getByRole("button", { name: /Save changes/i }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.expectedUpdatedAt).toBe("2026-01-01T00:00:00.000Z");
  });

  test("edit mode WITHOUT expectedUpdatedAt -> PATCH body omits it entirely", async () => {
    mockFetch.mockResolvedValueOnce({ status: 200, json: async () => ({ ok: true, id: "manual-abc" }) });
    const user = userEvent.setup();
    render(<AddVenueForm venueId="manual-abc" />);
    fillRequiredFields();

    await user.click(screen.getByRole("button", { name: /Save changes/i }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.expectedUpdatedAt).toBeUndefined();
  });

  test("create mode ignores expectedUpdatedAt entirely: POST body omits it", async () => {
    mockFetch.mockResolvedValueOnce({ status: 201, json: async () => ({ ok: true, id: "manual-new" }) });
    const user = userEvent.setup();
    render(<AddVenueForm expectedUpdatedAt="2026-01-01T00:00:00.000Z" />);
    fillRequiredFields();

    await user.click(screen.getByRole("button", { name: /Add place/i }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.expectedUpdatedAt).toBeUndefined();
  });
});

describe("AddVenueForm — 409 conflict banner (#265)", () => {
  test("error: 'conflict' -> shows the server's message and a Reload button, no redirect", async () => {
    mockFetch.mockResolvedValueOnce({
      status: 409,
      json: async () => ({
        ok: false,
        error: "conflict",
        message: "Someone else changed this place since you opened it. Reload to see their changes.",
      }),
    });
    const user = userEvent.setup();
    render(<AddVenueForm venueId="manual-abc" expectedUpdatedAt="2026-01-01T00:00:00.000Z" />);
    fillRequiredFields();

    await user.click(screen.getByRole("button", { name: /Save changes/i }));

    expect(
      await screen.findByText("Someone else changed this place since you opened it. Reload to see their changes."),
    ).toBeDefined();
    expect(screen.getByRole("button", { name: /Reload/i })).toBeDefined();
    expect(mockPush).not.toHaveBeenCalled();
  });

  test("the admin's typed values stay on screen after a conflict (nothing resets `values`)", async () => {
    mockFetch.mockResolvedValueOnce({
      status: 409,
      json: async () => ({ ok: false, error: "conflict", message: "Someone else changed this place." }),
    });
    const user = userEvent.setup();
    render(<AddVenueForm venueId="manual-abc" expectedUpdatedAt="2026-01-01T00:00:00.000Z" />);
    fillRequiredFields();

    await user.click(screen.getByRole("button", { name: /Save changes/i }));

    await screen.findByText("Someone else changed this place.");
    expect((screen.getByLabelText(/^Name/i) as HTMLInputElement).value).toBe("Eastside Pantry");
    expect((screen.getByLabelText(/^Address/i) as HTMLInputElement).value).toBe("123 Test St, Pueblo, CO");
  });

  test("clicking Reload calls window.location.reload()", async () => {
    mockFetch.mockResolvedValueOnce({
      status: 409,
      json: async () => ({ ok: false, error: "conflict", message: "Someone else changed this place." }),
    });
    const reloadSpy = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, "location", { value: { ...originalLocation, reload: reloadSpy }, writable: true });

    try {
      const user = userEvent.setup();
      render(<AddVenueForm venueId="manual-abc" expectedUpdatedAt="2026-01-01T00:00:00.000Z" />);
      fillRequiredFields();
      await user.click(screen.getByRole("button", { name: /Save changes/i }));
      await screen.findByText("Someone else changed this place.");

      await user.click(screen.getByRole("button", { name: /Reload/i }));
      expect(reloadSpy).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(window, "location", { value: originalLocation, writable: true });
    }
  });

  test("a 409 WITHOUT error: 'conflict' (#568's 'archived' case) shows no Reload button", async () => {
    mockFetch.mockResolvedValueOnce({
      status: 409,
      json: async () => ({ ok: false, error: "archived", message: "This venue is archived and can't be edited." }),
    });
    const user = userEvent.setup();
    render(<AddVenueForm venueId="manual-abc" expectedUpdatedAt="2026-01-01T00:00:00.000Z" />);
    fillRequiredFields();

    await user.click(screen.getByRole("button", { name: /Save changes/i }));

    await screen.findByText("This venue is archived and can't be edited.");
    expect(screen.queryByRole("button", { name: /Reload/i })).toBeNull();
  });

  test("the Save changes button re-enables after a conflict (not stuck on 'Saving…')", async () => {
    mockFetch.mockResolvedValueOnce({
      status: 409,
      json: async () => ({ ok: false, error: "conflict", message: "Someone else changed this place." }),
    });
    const user = userEvent.setup();
    render(<AddVenueForm venueId="manual-abc" expectedUpdatedAt="2026-01-01T00:00:00.000Z" />);
    fillRequiredFields();

    await user.click(screen.getByRole("button", { name: /Save changes/i }));

    const button = await screen.findByRole("button", { name: /Save changes/i });
    expect(button).not.toBeDisabled();
  });
});

describe("AddVenueForm — monthly schedule fieldset", () => {
  test("starts with zero rows and an 'Add monthly schedule' button", () => {
    render(<AddVenueForm />);
    expect(screen.getByRole("button", { name: /Add monthly schedule/i })).toBeDefined();
    expect(screen.queryByLabelText(/Schedule 1 ordinal/i)).toBeNull();
  });

  test("'Add monthly schedule' reveals a recurrence-kind picker; picking 'specific weekday' reveals ordinal + weekday selects", async () => {
    const user = userEvent.setup();
    render(<AddVenueForm />);
    await user.click(screen.getByRole("button", { name: /Add monthly schedule/i }));

    const kindSelect = screen.getByRole("combobox", { name: /^Schedule 1$/i });
    await user.selectOptions(kindSelect, "monthly_ordinal");

    expect(screen.getByLabelText(/Schedule 1 ordinal/i)).toBeDefined();
    expect(screen.getByLabelText(/Schedule 1 weekday/i)).toBeDefined();
    expect(screen.queryByLabelText(/Schedule 1 day of month/i)).toBeNull();
  });

  test("picking 'fixed day of the month' reveals a day-of-month input instead", async () => {
    const user = userEvent.setup();
    render(<AddVenueForm />);
    await user.click(screen.getByRole("button", { name: /Add monthly schedule/i }));
    await user.selectOptions(screen.getByRole("combobox", { name: /^Schedule 1$/i }), "monthly_date");

    expect(screen.getByLabelText(/Schedule 1 day of month/i)).toBeDefined();
    expect(screen.queryByLabelText(/Schedule 1 ordinal/i)).toBeNull();
  });

  test("'Remove' deletes that row only", async () => {
    const user = userEvent.setup();
    render(<AddVenueForm />);
    await user.click(screen.getByRole("button", { name: /Add monthly schedule/i }));
    await user.click(screen.getByRole("button", { name: /Add monthly schedule/i }));
    expect(screen.getAllByText(/^Remove$/i)).toHaveLength(2);

    await user.click(screen.getAllByText(/^Remove$/i)[0]);
    expect(screen.getAllByText(/^Remove$/i)).toHaveLength(1);
  });

  test("each Remove is named by its schedule, and focus moves on after a Remove", async () => {
    const user = userEvent.setup();
    render(<AddVenueForm />);
    const add = screen.getByRole("button", { name: /Add monthly schedule/i });
    await user.click(add);
    await user.click(add);
    expect(screen.getByRole("button", { name: "Remove Schedule 2" })).toBeDefined();

    await user.click(screen.getByRole("button", { name: "Remove Schedule 1" }));
    expect(screen.getByRole("button", { name: "Remove Schedule 1" })).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "Remove Schedule 1" }));
    expect(add).toHaveFocus();
  });

  test("a filled monthly_ordinal row submits in the hours_irregular payload", async () => {
    mockFetch.mockResolvedValueOnce({ status: 201, json: async () => ({ id: "manual-abc" }) });
    const user = userEvent.setup();
    render(<AddVenueForm />);
    fillRequiredFields();

    await user.click(screen.getByRole("button", { name: /Add monthly schedule/i }));
    await user.selectOptions(screen.getByRole("combobox", { name: /^Schedule 1$/i }), "monthly_ordinal");
    await user.selectOptions(screen.getByLabelText(/Schedule 1 ordinal/i), "4");
    await user.selectOptions(screen.getByLabelText(/Schedule 1 weekday/i), "tue");
    fireEvent.change(screen.getByLabelText(/Schedule 1 Times/i), { target: { value: "11:00 AM - 12:00 PM" } });

    await user.click(screen.getByRole("button", { name: /Add place/i }));

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.hours_irregular).toEqual([
      { recurrence: "monthly_ordinal", ordinal: 4, weekday: "tue", slots: ["11:00 AM - 12:00 PM"] },
    ]);
  });

  test("an incomplete row (kind picked, fields left blank) is silently omitted from the payload", async () => {
    mockFetch.mockResolvedValueOnce({ status: 201, json: async () => ({ id: "manual-abc" }) });
    const user = userEvent.setup();
    render(<AddVenueForm />);
    fillRequiredFields();

    await user.click(screen.getByRole("button", { name: /Add monthly schedule/i }));
    await user.selectOptions(screen.getByRole("combobox", { name: /^Schedule 1$/i }), "monthly_ordinal");

    await user.click(screen.getByRole("button", { name: /Add place/i }));

    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.hours_irregular).toBeUndefined();
  });

  test("an 'other' row requires only a note", async () => {
    mockFetch.mockResolvedValueOnce({ status: 201, json: async () => ({ id: "manual-abc" }) });
    const user = userEvent.setup();
    render(<AddVenueForm />);
    fillRequiredFields();

    await user.click(screen.getByRole("button", { name: /Add monthly schedule/i }));
    await user.selectOptions(screen.getByRole("combobox", { name: /^Schedule 1$/i }), "other");
    await user.type(screen.getByLabelText(/Schedule 1 note/i), "3rd weekend, call ahead");

    await user.click(screen.getByRole("button", { name: /Add place/i }));

    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.hours_irregular).toEqual([{ recurrence: "other", slots: [], note: "3rd weekend, call ahead" }]);
  });

  test("initialValues pre-fills existing monthly schedule rows (edit mode)", () => {
    render(
      <AddVenueForm
        venueId="manual-abc"
        initialValues={{
          hoursIrregular: [
            { recurrence: "monthly_ordinal", ordinal: "4", weekday: "tue", dayOfMonth: "", slots: "11:00-12:00", note: "" },
          ],
        }}
      />,
    );
    expect(screen.getByRole("combobox", { name: /^Schedule 1$/i })).toHaveValue("monthly_ordinal");
    expect(screen.getByLabelText(/Schedule 1 ordinal/i)).toHaveValue("4");
    expect(screen.getByLabelText(/Schedule 1 weekday/i)).toHaveValue("tue");
  });

  test("a server 422 renders the returned hours_irregular error inline", async () => {
    mockFetch.mockResolvedValueOnce({
      status: 422,
      json: async () => ({ errors: { hours_irregular: "Irregular schedule entry 1 needs a valid weekday." } }),
    });
    const user = userEvent.setup();
    render(<AddVenueForm />);
    fillRequiredFields();
    await user.click(screen.getByRole("button", { name: /Add place/i }));

    expect(await screen.findByText(/needs a valid weekday/i)).toBeDefined();
  });

  test("removing a middle monthly schedule row keeps the following row's DOM element instead of reusing the removed row's (#928)", async () => {
    const user = userEvent.setup();
    render(
      <AddVenueForm
        venueId="manual-abc"
        initialValues={{
          hoursIrregular: [
            { recurrence: "other", ordinal: "", weekday: "", dayOfMonth: "", slots: "", note: "First schedule" },
            { recurrence: "other", ordinal: "", weekday: "", dayOfMonth: "", slots: "", note: "Second schedule" },
          ],
        }}
      />,
    );
    const secondNoteEl = screen.getByDisplayValue("Second schedule");

    await user.click(screen.getByRole("button", { name: /Remove Schedule 1/i }));

    expect(screen.getByDisplayValue("Second schedule")).toBe(secondNoteEl);
  });

  test("a 422 response with no errors map shows the generic failure alert instead of crashing (#928)", async () => {
    mockFetch.mockResolvedValueOnce({
      status: 422,
      json: async () => ({ ok: false }),
    });
    const user = userEvent.setup();
    render(<AddVenueForm />);
    fillRequiredFields();

    await user.click(screen.getByRole("button", { name: /Add place/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/not saved/i);
  });

  test("editing a field with an active error clears its error line before the next save (#928)", async () => {
    const user = userEvent.setup();
    render(<AddVenueForm />);

    await user.click(screen.getByRole("button", { name: /Add place/i }));
    expect(screen.getByText("Name is required.")).toBeInTheDocument();

    await user.type(screen.getByLabelText(/^Name/i), "E");
    expect(screen.queryByText("Name is required.")).toBeNull();
  });
});
