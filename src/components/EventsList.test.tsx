/**
 * EventsList status chips (#992 D1-17): Upcoming plus Drafts by default, each
 * chip narrows the table, and the choice lives in the address so a link or a
 * reload keeps the view.
 */

import { beforeEach, describe, expect, test, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import EventsList from "@/components/EventsList";
import type { EventListItem } from "@/lib/adminEventReads";

let mockSearchParams = new URLSearchParams();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => mockSearchParams,
}));

const NOW = "2026-12-01T00:00:00.000Z";
const ev = (id: string, status: EventListItem["status"], endsAt: string): EventListItem => ({
  id,
  name: id,
  starts_at: endsAt,
  ends_at: endsAt,
  status,
});
const EVENTS = [
  ev("Soon drive", "published", "2026-12-10T00:00:00.000Z"),
  ev("Called off", "cancelled", "2026-12-11T00:00:00.000Z"),
  ev("Unfinished", "draft", "2026-10-01T00:00:00.000Z"),
  ev("Last month", "published", "2026-11-01T00:00:00.000Z"),
  ev("Old drive", "archived", "2026-12-20T00:00:00.000Z"),
];
const names = () => screen.queryAllByRole("link", { name: /^(?!Add event)/ }).map((a) => a.textContent);

beforeEach(() => {
  window.history.replaceState(null, "", "/admin/events");
  mockSearchParams = new URLSearchParams();
});

describe("EventsList chips", () => {
  test.each([
    { show: undefined, rows: ["Soon drive", "Called off", "Unfinished"] },
    { show: "past", rows: ["Last month"] },
    { show: "archived,drafts", rows: ["Unfinished", "Old drive"] },
    { show: "nonsense", rows: ["Soon drive", "Called off", "Unfinished"] },
  ])("?show=$show lists $rows", ({ show, rows }) => {
    render(<EventsList events={EVENTS} now={NOW} initialShow={show} />);
    expect(names()).toEqual(rows);
  });

  test("pressing chips narrows the rows and keeps the choice in the address", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/admin/events?keep=1");
    render(<EventsList events={EVENTS} now={NOW} />);

    await user.click(screen.getByRole("button", { name: "Past (1)" }));
    expect(names()).toEqual(["Soon drive", "Called off", "Unfinished", "Last month"]);
    expect(window.location.search).toBe("?keep=1&show=upcoming%2Cdrafts%2Cpast");

    await user.click(screen.getByRole("button", { name: "Upcoming (2)" }));
    await user.click(screen.getByRole("button", { name: "Drafts (1)" }));
    expect(names()).toEqual(["Last month"]);
    expect(window.location.search).toBe("?keep=1&show=past");

    await user.click(screen.getByRole("button", { name: "Past (1)" }));
    expect(names()).toEqual([]);
    expect(window.location.search).toBe("?keep=1&show=none");

    // Clear filters goes back to the default, which the address leaves out.
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(names()).toEqual(["Soon drive", "Called off", "Unfinished"]);
    expect(window.location.search).toBe("?keep=1");
  });

  test("a navigation to the bare address (the Events tab) resets pressed chips", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<EventsList events={EVENTS} now={NOW} />);
    await user.click(screen.getByRole("button", { name: "Past (1)" }));
    // vinext forwards our replaceState to useSearchParams.
    mockSearchParams = new URLSearchParams(window.location.search);
    rerender(<EventsList events={EVENTS} now={NOW} />);
    expect(names()).toEqual(["Soon drive", "Called off", "Unfinished", "Last month"]);

    // The tab's <Link href="/admin/events">: same server props, the address loses ?show.
    window.history.replaceState(null, "", "/admin/events");
    mockSearchParams = new URLSearchParams();
    rerender(<EventsList events={EVENTS} now={NOW} />);
    expect(screen.getByRole("button", { name: "Past (1)" })).toHaveAttribute("aria-pressed", "false");
    expect(names()).toEqual(["Soon drive", "Called off", "Unfinished"]);
  });
});
