/**
 * PrivacyContent bilingual rendering tests (pueblo-food-map#bilingual-static-pages).
 *
 * Proves the extracted client component renders EN by default and ES when
 * wrapped in a LocaleProvider set to "es" (#289).
 *
 * Updated for Blessing Boxes slice 6's privacy rewrite: "New i18n keys per
 * paragraph (not overloading privacy.body) ... each paragraph its own
 * i18n key" replaced the single privacy.body paragraph these tests used to
 * assert on with privacy.collect.body (+ the two new sections) — the old
 * key no longer renders anywhere on this page.
 */

import { describe, test, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { LocaleProvider } from "@/lib/LocaleContext";
import { t } from "@/lib/i18n";
import PrivacyContent from "@/components/PrivacyContent";

describe("PrivacyContent — locale", () => {
  test("renders English heading and body with no provider (default locale)", () => {
    render(<PrivacyContent />);
    expect(
      screen.getByRole("heading", { level: 1, name: t("privacy.heading", "en") }),
    ).toBeDefined();
    expect(screen.getByText(t("privacy.collect.body", "en"))).toBeDefined();
  });

  test("renders Spanish heading and body when locale='es'", () => {
    render(
      <LocaleProvider initialLocale="es">
        <PrivacyContent />
      </LocaleProvider>,
    );
    expect(
      screen.getByRole("heading", { level: 1, name: t("privacy.heading", "es") }),
    ).toBeDefined();
    expect(screen.getByText(t("privacy.collect.body", "es"))).toBeDefined();
  });
});

describe("PrivacyContent — slice 6 sections (adopt-a-box + email alerts)", () => {
  test("renders the two new headed sections and the analytics paragraph unchanged", () => {
    render(<PrivacyContent />);
    expect(screen.getByRole("heading", { name: t("privacy.checkins.heading", "en") })).toBeDefined();
    expect(screen.getByText(t("privacy.checkins.body", "en"))).toBeDefined();
    expect(screen.getByRole("heading", { name: t("privacy.alerts.heading", "en") })).toBeDefined();
    expect(screen.getByText(t("privacy.alerts.body1", "en"))).toBeDefined();
    expect(screen.getByText(t("privacy.alerts.body2", "en"))).toBeDefined();
    expect(screen.getByText(t("privacy.alerts.body3", "en"))).toBeDefined();
    expect(screen.getByText(t("privacy.alerts.body4", "en"))).toBeDefined();
    expect(screen.getByText(t("privacy.analytics", "en"))).toBeDefined();
  });
});

describe("PrivacyContent — #594 retention + third-party sections", () => {
  test("renders the check-in ID paragraph, retention section, and other-services section (EN)", () => {
    render(<PrivacyContent />);
    expect(screen.getByText(t("privacy.checkins.body2", "en"))).toBeDefined();
    expect(screen.getByRole("heading", { name: t("privacy.retention.heading", "en") })).toBeDefined();
    expect(screen.getByText(t("privacy.retention.body", "en"))).toBeDefined();
    expect(screen.getByRole("heading", { name: t("privacy.other.heading", "en") })).toBeDefined();
    expect(screen.getByText(t("privacy.other.body", "en"))).toBeDefined();
  });

  test("renders the same sections in Spanish", () => {
    render(
      <LocaleProvider initialLocale="es">
        <PrivacyContent />
      </LocaleProvider>,
    );
    expect(screen.getByText(t("privacy.checkins.body2", "es"))).toBeDefined();
    expect(screen.getByRole("heading", { name: t("privacy.retention.heading", "es") })).toBeDefined();
    expect(screen.getByRole("heading", { name: t("privacy.other.heading", "es") })).toBeDefined();
  });

  test("the 90-day figure appears in the retention copy (EN and ES)", () => {
    expect(t("privacy.retention.body", "en")).toMatch(/90 days/);
    expect(t("privacy.retention.body", "es")).toMatch(/90 días/);
  });

  test("Mapbox and Cloudflare Turnstile are named as third parties (EN and ES)", () => {
    expect(t("privacy.other.body", "en")).toMatch(/Mapbox/);
    expect(t("privacy.other.body", "en")).toMatch(/Turnstile/);
    expect(t("privacy.other.body", "es")).toMatch(/Mapbox/);
    expect(t("privacy.other.body", "es")).toMatch(/Turnstile/);
  });
});
