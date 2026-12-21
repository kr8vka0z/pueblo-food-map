/**
 * BoxNumbersPanel tests (Blessing Boxes slice 7 — Numbers). Pure
 * props-in/DOM-out — no fetch, no router context needed (unlike
 * BoxesActivityContent, this component owns no data fetching of its own).
 */

import { describe, expect, test, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import BoxNumbersPanel from "@/components/BoxNumbersPanel";
import { t } from "@/lib/i18n";
import type { CheckinCounts, PairAverages } from "@/lib/boxStats";

const COUNTS: CheckinCounts = { fills: 3, uses: 12, emptyReports: 2, lowReports: 1, totalCheckins: 18 };
const AVERAGES: PairAverages = { emptyToFillMs: 2 * 24 * 60 * 60 * 1000, fillToFillMs: null, fillToEmptyMs: 5 * 60 * 60 * 1000 };

describe("BoxNumbersPanel", () => {
  test("renders every count", () => {
    render(
      <BoxNumbersPanel
        idPrefix="test"
        period="all"
        onPeriodChange={() => {}}
        counts={COUNTS}
        approvedPhotoCount={4}
        pairAverages={AVERAGES}
        locale="en"
      />,
    );
    expect(screen.getByText("3")).toBeDefined(); // fills
    expect(screen.getByText("12")).toBeDefined(); // uses
    expect(screen.getByText("2")).toBeDefined(); // emptyReports
    expect(screen.getByText("1")).toBeDefined(); // lowReports
    expect(screen.getByText("18")).toBeDefined(); // totalCheckins
    expect(screen.getByText("4")).toBeDefined(); // approvedPhotoCount
  });

  test("formats a real average as a duration, and a null average as the no-data symbol", () => {
    render(
      <BoxNumbersPanel
        idPrefix="test"
        period="all"
        onPeriodChange={() => {}}
        counts={COUNTS}
        approvedPhotoCount={0}
        pairAverages={AVERAGES}
        locale="en"
      />,
    );
    expect(screen.getByText("2 days")).toBeDefined(); // emptyToFillMs
    expect(screen.getByText("5 hours")).toBeDefined(); // fillToEmptyMs
    expect(screen.getByText(t("box.stats.noData", "en"))).toBeDefined(); // fillToFillMs (null)
  });

  test("the period picker has a real label (accessibility) and calls onPeriodChange", async () => {
    const onPeriodChange = vi.fn();
    render(
      <BoxNumbersPanel
        idPrefix="test"
        period="7d"
        onPeriodChange={onPeriodChange}
        counts={COUNTS}
        approvedPhotoCount={0}
        pairAverages={AVERAGES}
        locale="en"
      />,
    );
    expect(screen.getByRole("group", { name: t("box.stats.period", "en") })).toBeDefined();
    await userEvent.click(screen.getByRole("radio", { name: t("box.stats.period.30d", "en") }));
    expect(onPeriodChange).toHaveBeenCalledWith("30d");
  });

  test("renders the honesty note", () => {
    render(
      <BoxNumbersPanel
        idPrefix="test"
        period="all"
        onPeriodChange={() => {}}
        counts={COUNTS}
        approvedPhotoCount={0}
        pairAverages={AVERAGES}
        locale="en"
      />,
    );
    expect(screen.getByText(t("box.stats.honestyNote", "en"))).toBeDefined();
  });

  test("renders in Spanish", () => {
    render(
      <BoxNumbersPanel
        idPrefix="test"
        period="all"
        onPeriodChange={() => {}}
        counts={COUNTS}
        approvedPhotoCount={0}
        pairAverages={AVERAGES}
        locale="es"
      />,
    );
    expect(screen.getByText(t("box.stats.honestyNote", "es"))).toBeDefined();
    expect(screen.getByRole("group", { name: t("box.stats.period", "es") })).toBeDefined();
  });
});

describe("BoxNumbersPanel — networkOverview (issue #512)", () => {
  test("renders box count, sponsor count, and average when networkOverview is supplied", () => {
    render(
      <BoxNumbersPanel
        idPrefix="network"
        period="all"
        onPeriodChange={() => {}}
        counts={COUNTS}
        approvedPhotoCount={0}
        pairAverages={AVERAGES}
        locale="en"
        networkOverview={{ boxCount: 7, sponsorCount: 5, avgSponsorsPerBox: "0.7" }}
      />,
    );
    expect(screen.getByText(t("box.stats.boxCount", "en"))).toBeDefined();
    expect(screen.getByText("7")).toBeDefined();
    expect(screen.getByText(t("box.stats.sponsorCount", "en"))).toBeDefined();
    expect(screen.getByText("5")).toBeDefined();
    expect(screen.getByText(t("box.stats.avgSponsorsPerBox", "en"))).toBeDefined();
    expect(screen.getByText("0.7")).toBeDefined();
  });

  test("renders none of the three rows when networkOverview is omitted (per-box panel)", () => {
    render(
      <BoxNumbersPanel
        idPrefix="box-history"
        period="all"
        onPeriodChange={() => {}}
        counts={COUNTS}
        approvedPhotoCount={0}
        pairAverages={AVERAGES}
        locale="en"
      />,
    );
    expect(screen.queryByText(t("box.stats.boxCount", "en"))).toBeNull();
    expect(screen.queryByText(t("box.stats.sponsorCount", "en"))).toBeNull();
    expect(screen.queryByText(t("box.stats.avgSponsorsPerBox", "en"))).toBeNull();
  });

  test("zero boxes/sponsors renders '0's, never 'NaN'", () => {
    render(
      <BoxNumbersPanel
        idPrefix="network"
        period="all"
        onPeriodChange={() => {}}
        counts={COUNTS}
        approvedPhotoCount={0}
        pairAverages={AVERAGES}
        locale="en"
        networkOverview={{ boxCount: 0, sponsorCount: 0, avgSponsorsPerBox: "0" }}
      />,
    );
    expect(screen.queryByText("NaN")).toBeNull();
    expect(screen.getAllByText("0").length).toBeGreaterThan(0);
  });

  test("renders the new labels in Spanish", () => {
    render(
      <BoxNumbersPanel
        idPrefix="network"
        period="all"
        onPeriodChange={() => {}}
        counts={COUNTS}
        approvedPhotoCount={0}
        pairAverages={AVERAGES}
        locale="es"
        networkOverview={{ boxCount: 7, sponsorCount: 3, avgSponsorsPerBox: "0.4" }}
      />,
    );
    expect(screen.getByText(t("box.stats.boxCount", "es"))).toBeDefined();
    expect(screen.getByText(t("box.stats.sponsorCount", "es"))).toBeDefined();
    expect(screen.getByText(t("box.stats.avgSponsorsPerBox", "es"))).toBeDefined();
  });
});
