/**
 * Real-SDK tests against the ACTUAL `posthog-js` package (no `vi.mock("posthog-js")`).
 *
 * These catch real SDK storage/lifecycle bugs that mocks hide:
 * 1. Opt-out via `teardownAnalytics()` leaves zero `ph_*` / `__ph_opt_in_out_*`
 *    cookies or localStorage/sessionStorage keys immediately, after `pagehide`
 *    and `beforeunload`, and after a subsequent `track()` call.
 * 2. Same-tab opt-out -> opt-back-in resumes capture cleanly via `set_config`
 *    without writing `__ph_opt_in_out_*` or emitting `$opt_in`.
 * 3. `AdminErrorCapture`'s named `"admin"` instance leaves zero cookies and zero
 *    localStorage/sessionStorage keys on init, opt-out, and opt-back-in.
 */
import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import {
  EVENTS,
  initAnalytics,
  teardownAnalytics,
  track,
  _resetAnalyticsStateForTest,
} from "@/lib/analytics";
import { setConsentChoice } from "@/lib/consent";
import { LocaleProvider } from "@/lib/LocaleContext";
import { t } from "@/lib/i18n";
import Analytics from "@/components/Analytics";
import PrivacyContent from "@/components/PrivacyContent";
import AdminErrorCapture, { _resetAdminErrorCaptureForTest } from "@/components/AdminErrorCapture";

// The hosted script can't load in jsdom; hand over the real npm SDK instead.
vi.mock("@/lib/posthogLoader", () => ({ loadPostHog: async () => (await import("posthog-js")).default }));

const PUBLIC_TOKEN = "phc_real_sdk_public_test_key";
const ADMIN_TOKEN = "phc_real_sdk_admin_test_key";

function clearCookies() {
  for (const part of document.cookie.split(";")) {
    const name = part.split("=")[0]?.trim();
    if (name) document.cookie = `${name}=; Max-Age=0; path=/`;
  }
}

function phStorageKeys(store: Storage): string[] {
  return Object.keys(store).filter(
    (k) => k.startsWith("ph_") || k.startsWith("__ph_opt_in_out_") || k === "pfm_returning" || k === "pfm_returning_tab",
  );
}

function phCookieNames(): string[] {
  return document.cookie
    .split(";")
    .map((p) => p.split("=")[0]?.trim() ?? "")
    .filter((name) => name.startsWith("ph_") || name.startsWith("__ph_opt_in_out_"));
}

describe("real posthog-js SDK persistence & opt-out lifecycle", () => {
  const originalFetch = globalThis.fetch;
  const originalSendBeacon = navigator.sendBeacon;
  const originalDnt = Object.getOwnPropertyDescriptor(Navigator.prototype, "doNotTrack");
  const originalGpc = Object.getOwnPropertyDescriptor(Navigator.prototype, "globalPrivacyControl");

  beforeEach(() => {
    clearCookies();
    window.localStorage.clear();
    window.sessionStorage.clear();
    _resetAnalyticsStateForTest();
    _resetAdminErrorCaptureForTest();
    window.history.replaceState(null, "", "/");
    Object.defineProperty(navigator, "doNotTrack", { value: null, configurable: true });
    Object.defineProperty(navigator, "globalPrivacyControl", { value: undefined, configurable: true });

    // Stub network only — posthog-js itself runs unmocked.
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ status: 1 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    ) as unknown as typeof fetch;
    Object.defineProperty(navigator, "sendBeacon", {
      value: vi.fn().mockReturnValue(true),
      configurable: true,
    });
  });

  afterEach(() => {
    teardownAnalytics(PUBLIC_TOKEN);
    globalThis.fetch = originalFetch;
    Object.defineProperty(navigator, "sendBeacon", {
      value: originalSendBeacon,
      configurable: true,
    });
    if (originalDnt) Object.defineProperty(Navigator.prototype, "doNotTrack", originalDnt);
    if (originalGpc) Object.defineProperty(Navigator.prototype, "globalPrivacyControl", originalGpc);
  });

  test("opt-out wipes all ph_* cookies/storage and keeps them empty across pagehide, beforeunload, and track()", async () => {
    await initAnalytics({ key: PUBLIC_TOKEN, pathname: "/" });

    // Confirm real posthog-js actually created first-party persistence while opted in
    expect(phCookieNames().length + phStorageKeys(window.localStorage).length).toBeGreaterThan(0);
    // Never writes __ph_opt_in_out_*
    expect(Object.keys(window.localStorage).filter((k) => k.startsWith("__ph_opt_in_out_"))).toEqual([]);

    setConsentChoice("declined");
    teardownAnalytics(PUBLIC_TOKEN);

    // Immediately clean
    expect(phCookieNames()).toEqual([]);
    expect(phStorageKeys(window.localStorage)).toEqual([]);
    expect(phStorageKeys(window.sessionStorage)).toEqual([]);

    // Still clean after browser unload hooks and a subsequent track() call
    window.dispatchEvent(new Event("pagehide"));
    window.dispatchEvent(new Event("beforeunload"));
    await track(EVENTS.VENUE_OPENED, { venueId: "v-1" });

    expect(phCookieNames()).toEqual([]);
    expect(phStorageKeys(window.localStorage)).toEqual([]);
    expect(phStorageKeys(window.sessionStorage)).toEqual([]);
  });

  test("same-tab opt-out then opt-back-in resumes capture cleanly without writing __ph_opt_in_out_* or sending $opt_in", async () => {
    await initAnalytics({ key: PUBLIC_TOKEN, pathname: "/" });
    setConsentChoice("declined");
    teardownAnalytics(PUBLIC_TOKEN);
    expect(phCookieNames()).toEqual([]);

    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock.mockClear();

    setConsentChoice("accepted");
    await initAnalytics({ key: PUBLIC_TOKEN, pathname: "/privacy" });

    // Persistence restored and no __ph_opt_in_out_* written
    expect(phCookieNames().length + phStorageKeys(window.localStorage).length).toBeGreaterThan(0);
    expect(Object.keys(window.localStorage).filter((k) => k.startsWith("__ph_opt_in_out_"))).toEqual([]);
    // Confirm no $opt_in event was ever serialized to fetch
    const serializedPayloads = fetchMock.mock.calls.map((c) => JSON.stringify(c[1] ?? "")).join("\n");
    expect(serializedPayloads).not.toContain("$opt_in");
  });

  test("one-click opt-out then Allow analytics on /privacy with Analytics mounted fires $pageview and startSessionRecording once", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", PUBLIC_TOKEN);
    const posthogMod = (await import("posthog-js")).default as unknown as {
      capture: (...args: unknown[]) => unknown;
      startSessionRecording: (...args: unknown[]) => unknown;
    };
    await initAnalytics({ key: PUBLIC_TOKEN, pathname: "/privacy" });
    // Let posthog-js's initial-load deferred $pageview timer settle (as happens on a real visit before clicking Opt out).
    await new Promise((r) => setTimeout(r, 150));

    const captureSpy = vi.spyOn(posthogMod, "capture");
    const replaySpy = vi.spyOn(posthogMod, "startSessionRecording");
    const { unmount } = render(
      <LocaleProvider initialLocale="en">
        <Analytics />
        <PrivacyContent />
      </LocaleProvider>,
    );

    try {
      fireEvent.click(screen.getByRole("button", { name: t("privacy.analyticsChoice.optOutButton", "en") }));
      captureSpy.mockClear();
      replaySpy.mockClear();

      fireEvent.click(screen.getByRole("button", { name: t("privacy.analyticsChoice.optInButton", "en") }));
      await waitFor(() => expect(captureSpy).toHaveBeenCalledWith("$pageview"));
      // Give any accidental duplicate async continuation a chance to settle
      await new Promise((r) => setTimeout(r, 20));

      expect(captureSpy.mock.calls.filter(([name]) => name === "$pageview")).toHaveLength(1);
      expect(replaySpy).toHaveBeenCalledTimes(1);
    } finally {
      captureSpy.mockRestore();
      replaySpy.mockRestore();
      vi.unstubAllEnvs();
      unmount();
    }
  });

  test("AdminErrorCapture named 'admin' instance initializes and writes zero cookies/storage across init, opt-out, and opt-in", async () => {
    window.history.replaceState(null, "", "/admin/places");
    const posthogMod = (await import("posthog-js")).default as unknown as {
      init: (...args: unknown[]) => unknown;
    };
    const initSpy = vi.spyOn(posthogMod, "init");
    const { unmount } = render(<AdminErrorCapture token={ADMIN_TOKEN} />);

    try {
      await waitFor(() => expect(initSpy).toHaveBeenCalledWith(ADMIN_TOKEN, expect.any(Object), "admin"));

      expect(phCookieNames()).toEqual([]);
      expect(Object.keys(window.localStorage)).toEqual([]);
      expect(Object.keys(window.sessionStorage)).toEqual([]);

      setConsentChoice("declined");
      expect(phCookieNames()).toEqual([]);
      expect(Object.keys(window.localStorage)).toEqual([]);
      expect(Object.keys(window.sessionStorage)).toEqual([]);

      setConsentChoice("accepted");
      expect(phCookieNames()).toEqual([]);
      expect(Object.keys(window.localStorage)).toEqual([]);
      expect(Object.keys(window.sessionStorage)).toEqual([]);
    } finally {
      initSpy.mockRestore();
      unmount();
    }
  });
});
