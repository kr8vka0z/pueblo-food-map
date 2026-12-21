import { describe, test, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import DailyBars from "@/components/DailyBars";

describe("DailyBars", () => {
  test("empty points -> the empty message, no chart", () => {
    render(<DailyBars points={[]} emptyMessage="No visitors yet." />);
    expect(screen.getByText("No visitors yet.")).toBeDefined();
  });

  test("renders one rect per day", () => {
    const { container } = render(
      <DailyBars
        points={[
          { date: "2026-09-24", value: 3 },
          { date: "2026-09-25", value: 0 },
          { date: "2026-09-26", value: 7 },
        ]}
        emptyMessage="none"
      />,
    );
    expect(container.querySelectorAll("rect")).toHaveLength(3);
  });

  // #992 slice C: a day key must not slip to the day before in Pueblo time
  // (midnight UTC is the previous evening there).
  test("labels the first and last calendar day and the busiest day's count", () => {
    render(
      <DailyBars
        points={[
          { date: "2026-12-01", value: 3 },
          { date: "2026-12-02", value: 1204 },
          { date: "2026-12-18", value: 7 },
        ]}
        emptyMessage="none"
      />,
    );
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe("Visitors per day, Dec 1 to Dec 18, most in a day 1,204");
  });

  test("scales to 90 bars without erroring (90-day period)", () => {
    const points = Array.from({ length: 90 }, (_, i) => ({ date: `day-${i}`, value: i }));
    const { container } = render(<DailyBars points={points} emptyMessage="none" />);
    expect(container.querySelectorAll("rect")).toHaveLength(90);
  });
});

// A <title> with several children is left out of React's server HTML, so the
// client's copy no longer matches it: a hydration error on every Dashboard
// load that has visitor numbers. The server markup must carry each bar's title.
test("the server HTML carries each bar's title, so hydration matches", async () => {
  const { renderToString } = await import("react-dom/server");
  const html = renderToString(
    <DailyBars points={[{ date: "2026-12-12", value: 11 }, { date: "2026-12-13", value: 16 }]} emptyMessage="none" />,
  );
  expect(html).toContain("<title>2026-12-12: 11</title>");
  expect(html).toContain("<title>2026-12-13: 16</title>");
});
