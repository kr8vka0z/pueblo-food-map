import { describe, test, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import BarList from "@/components/BarList";

describe("BarList", () => {
  test("empty list -> the empty message, no bars", () => {
    render(<BarList items={[]} emptyMessage="Nothing yet." />);
    expect(screen.getByText("Nothing yet.")).toBeDefined();
  });

  test("renders one row per item with its label and value", () => {
    render(
      <BarList
        items={[
          { label: "google.com", value: 10 },
          { label: "Direct / bookmark", value: 4 },
        ]}
        emptyMessage="none"
      />,
    );
    expect(screen.getByText("google.com")).toBeDefined();
    expect(screen.getByText("Direct / bookmark")).toBeDefined();
    expect(screen.getByText("10")).toBeDefined();
    expect(screen.getByText("4")).toBeDefined();
  });

  test("uses displayValue for the right-hand label when provided", () => {
    render(<BarList items={[{ label: "bread", value: 3, displayValue: "3 asks" }]} emptyMessage="none" />);
    expect(screen.getByText("3 asks")).toBeDefined();
  });

  // #992 slice C: a share list passes max 100 so a bar fills to its real
  // share; the shared value column and the max change neither the order nor
  // the values shown.
  test.each([
    { max: undefined, widths: ["100%", "50%", "0%"] },
    { max: 100, widths: ["40%", "20%", "0%"] },
  ])("max=$max: rows keep their order and values; bars scale to $widths", ({ max, widths }) => {
    const { container } = render(
      <BarList
        items={[
          { label: "Directions (drive)", value: 40, displayValue: "40%" },
          { label: "Call", value: 20, displayValue: "20%" },
          { label: "Share", value: 0, displayValue: "0%" },
        ]}
        max={max}
        emptyMessage="none"
      />,
    );
    const rows = [...container.querySelectorAll("li")];
    expect(rows.map((li) => li.textContent)).toEqual(["Directions (drive)40%", "Call20%", "Share0%"]);
    expect(rows.map((li) => (li.querySelector("span > span") as HTMLElement).style.width)).toEqual(widths);
  });

  // #681's "most opened places" links each row to its edit page.
  test("an item with href renders its label as a link; one without stays plain text", () => {
    render(
      <BarList
        items={[
          { label: "Corner Pantry", value: 5, href: "/admin/venues/v1/edit" },
          { label: "Removed place", value: 2 },
        ]}
        emptyMessage="none"
      />,
    );
    expect(screen.getByRole("link", { name: "Corner Pantry" }).getAttribute("href")).toBe("/admin/venues/v1/edit");
    expect(screen.queryByRole("link", { name: "Removed place" })).toBeNull();
    expect(screen.getByText("Removed place")).toBeDefined();
  });

  test("two rows with the same label do not log a duplicate React key error (#928)", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      render(
        <BarList
          items={[
            { label: "Removed place", value: 5, displayValue: "5 opens" },
            { label: "Removed place", value: 2, displayValue: "2 opens" },
          ]}
          emptyMessage="none"
        />,
      );
      expect(screen.getAllByText("Removed place")).toHaveLength(2);
      const keyWarnings = errorSpy.mock.calls.filter((args) => args.some((a) => typeof a === "string" && a.includes("same key")));
      expect(keyWarnings).toEqual([]);
    } finally {
      errorSpy.mockRestore();
    }
  });
});
