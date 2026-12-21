"use client";

/**
 * PrivacyContent — visible body of /privacy.
 *
 * Extracted from src/app/(site)/privacy/page.tsx so the page's text reads the
 * visitor's locale via useLocale() (#289) while the page itself stays a
 * static Server Component (no cookies() read — ARCHITECTURE.md "i18n
 * model", #287).
 *
 * Rewritten for Blessing Boxes slice 6 (adopt-a-box + email alerts): the
 * old single "privacy.body" paragraph is replaced by three headed sections
 * — "What we collect" (privacy.collect.*, the old body's content, updated
 * wording), "Blessing box check-ins" (privacy.checkins.*, new), and "Email
 * alerts and adopting a box" (privacy.alerts.*, new, 4 paragraphs) — each
 * paragraph its own i18n key, per the task's own instruction. The analytics
 * paragraph (privacy.analytics) is unchanged and kept last.
 *
 * #594 (2026-09-23 security review, finding #4): added a second check-ins
 * paragraph (the per-browser check-in ID, privacy.checkins.body2) and two
 * new sections — "How long we keep it" (privacy.retention.*, the 90-day
 * email cleanup src/lib/emailRetention.ts runs) and "Other services we
 * use" (privacy.other.*, naming Mapbox and Cloudflare Turnstile) — both
 * placed after the existing, previously-signed-off sections and still
 * before the unchanged analytics paragraph.
 */

import { useSyncExternalStore } from "react";
import Link from "next/link";
import { t } from "@/lib/i18n";
import { useLocale } from "@/lib/LocaleContext";
import { useDocumentTitle } from "@/lib/useDocumentTitle";
import { pageDocumentTitle } from "@/lib/site";
import { PRESS_FEEDBACK } from "@/lib/interactionStyles";
import {
  getConsentChoice,
  hasBrowserOptOutSignal,
  setConsentChoice,
  subscribeConsentChange,
} from "@/lib/consent";
import { teardownAnalytics } from "@/lib/analytics";
import SiteFooter from "@/components/SiteFooter";

type AnalyticsChoiceState = "browser" | "off" | "on";

function readChoiceState(): AnalyticsChoiceState {
  if (hasBrowserOptOutSignal()) return "browser";
  return getConsentChoice() === "declined" ? "off" : "on";
}

export default function PrivacyContent() {
  const { locale } = useLocale();
  // <title> follows locale client-side (#589) — privacy.heading's EN value
  // ("Privacy") matches page.tsx's metadata title exactly.
  useDocumentTitle(pageDocumentTitle(t("privacy.heading", locale)));
  const choiceState = useSyncExternalStore(
    subscribeConsentChange,
    readChoiceState,
    () => "on" as AnalyticsChoiceState,
  );

  function handleOptOut() {
    teardownAnalytics();
    setConsentChoice("declined");
  }

  function handleOptIn() {
    // Analytics.tsx subscribes to consent changes and initializes/resumes PostHog once.
    setConsentChoice("accepted");
  }

  return (
    <main className="flex flex-col min-h-screen bg-[var(--color-bone-50)]">
      {/* Top nav bar */}
      <nav aria-label={t("report.backToMap", locale)} className="h-12 flex items-center px-4 border-b border-[var(--color-bone-200)] shrink-0">
        <Link
          href="/"
          className={
            "inline-flex items-center min-h-12 text-sm font-medium text-[var(--color-sage-600)] " +
            "hover:text-[var(--color-sage-700)] transition-colors " +
            "focus-visible:outline-none focus-visible:ring-2 " +
            "focus-visible:ring-[var(--color-sage-500)] rounded"
          }
        >
          ← {t("report.backToMap", locale)}
        </Link>
      </nav>

      {/* Content */}
      <div className="flex-1 w-full max-w-lg mx-auto px-4 py-8">
        <h1
          className="text-2xl font-normal text-balance text-[var(--color-ink-900)] mb-6"
          style={{ fontFamily: "var(--font-display)" }}
        >
          {t("privacy.heading", locale)}
        </h1>
        <h2 className="text-lg font-medium text-[var(--color-ink-900)] mt-6 mb-2">
          {t("privacy.collect.heading", locale)}
        </h2>
        <p className="text-sm text-[var(--color-ink-700)] leading-relaxed">
          {t("privacy.collect.body", locale)}
        </p>

        <h2 className="text-lg font-medium text-[var(--color-ink-900)] mt-6 mb-2">
          {t("privacy.checkins.heading", locale)}
        </h2>
        <p className="text-sm text-[var(--color-ink-700)] leading-relaxed">
          {t("privacy.checkins.body", locale)}
        </p>
        <p className="text-sm text-[var(--color-ink-700)] leading-relaxed mt-2">
          {t("privacy.checkins.body2", locale)}
        </p>

        <h2 className="text-lg font-medium text-[var(--color-ink-900)] mt-6 mb-2">
          {t("privacy.alerts.heading", locale)}
        </h2>
        <p className="text-sm text-[var(--color-ink-700)] leading-relaxed">
          {t("privacy.alerts.body1", locale)}
        </p>
        <p className="text-sm text-[var(--color-ink-700)] leading-relaxed mt-2">
          {t("privacy.alerts.body2", locale)}
        </p>
        <p className="text-sm text-[var(--color-ink-700)] leading-relaxed mt-2">
          {t("privacy.alerts.body3", locale)}
        </p>
        <p className="text-sm text-[var(--color-ink-700)] leading-relaxed mt-2">
          {t("privacy.alerts.body4", locale)}
        </p>

        <h2 className="text-lg font-medium text-[var(--color-ink-900)] mt-6 mb-2">
          {t("privacy.retention.heading", locale)}
        </h2>
        <p className="text-sm text-[var(--color-ink-700)] leading-relaxed">
          {t("privacy.retention.body", locale)}
        </p>

        <h2 className="text-lg font-medium text-[var(--color-ink-900)] mt-6 mb-2">
          {t("privacy.other.heading", locale)}
        </h2>
        <p className="text-sm text-[var(--color-ink-700)] leading-relaxed">
          {t("privacy.other.body", locale)}
        </p>

        {/*
          Analytics is its own paragraph, kept last and UNCHANGED (slice 6
          task's own instruction) — same plain <p>, no heading, as before
          this rewrite: it describes a different actor (Cloudflare, not this
          site's forms/boxes), so it doesn't belong folded into any of the
          sections above, but it wasn't asked to gain a heading either.
        */}
        <p className="text-sm text-[var(--color-ink-700)] leading-relaxed mt-6">
          {t("privacy.analytics", locale)}
        </p>

        <section
          aria-labelledby="privacy-analytics-choice"
          className="mt-6 rounded-[var(--radius-lg)] border border-[var(--color-bone-200)] bg-white p-4"
        >
          <h2 id="privacy-analytics-choice" className="text-base font-semibold text-[var(--color-ink-900)]">
            {t("privacy.analyticsChoice.heading", locale)}
          </h2>
          <p className="mt-1.5 text-sm text-[var(--color-ink-700)] leading-relaxed">
            {choiceState === "browser"
              ? t("privacy.analyticsChoice.statusBrowser", locale)
              : choiceState === "off"
                ? t("privacy.analyticsChoice.statusOff", locale)
                : t("privacy.analyticsChoice.statusOn", locale)}
          </p>
          {choiceState !== "browser" && (
            <div className="mt-3">
              {choiceState === "on" ? (
                <button
                  type="button"
                  data-attr="privacy-analytics-opt-out"
                  onClick={handleOptOut}
                  className={
                    "inline-flex min-h-12 items-center justify-center rounded-[var(--radius-md)] " +
                    "border border-[var(--color-ink-400)] bg-white px-4 text-sm font-semibold text-[var(--color-ink-700)] " +
                    "transition-colors duration-150 hover:bg-[var(--color-bone-100)] " +
                    PRESS_FEEDBACK + " " +
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)] focus-visible:ring-offset-2"
                  }
                >
                  {t("privacy.analyticsChoice.optOutButton", locale)}
                </button>
              ) : (
                <button
                  type="button"
                  data-attr="privacy-analytics-opt-in"
                  onClick={handleOptIn}
                  className={
                    "inline-flex min-h-12 items-center justify-center rounded-[var(--radius-md)] " +
                    "bg-[var(--color-sage-600)] px-4 text-sm font-semibold text-[var(--color-bone-50)] " +
                    "transition-colors duration-150 hover:bg-[var(--color-sage-700)] " +
                    PRESS_FEEDBACK + " " +
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)] focus-visible:ring-offset-2"
                  }
                >
                  {t("privacy.analyticsChoice.optInButton", locale)}
                </button>
              )}
            </div>
          )}
        </section>
      </div>

      <SiteFooter />
    </main>
  );
}
