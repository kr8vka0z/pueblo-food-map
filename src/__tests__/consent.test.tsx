import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { LocaleProvider } from "@/lib/LocaleContext";
import { t } from "@/lib/i18n";
import {
  CONSENT_COOKIE,
  forgetPostHog,
  getConsentChoice,
  isTrackingAllowed,
  isTrackingAllowedFromHeaders,
  setConsentChoice,
  shouldShowCookieNotice,
} from "@/lib/consent";

const mockPathname = vi.fn(() => "/");
vi.mock("next/navigation", () => ({
  usePathname: () => mockPathname(),
}));

import CookieNotice from "@/components/CookieNotice";
import { useOverlayRegistration } from "@/lib/overlayRegistry";

function DummyOverlay({ open }: { open: boolean }) {
  useOverlayRegistration(open);
  return null;
}

function clearCookies() {
  for (const part of document.cookie.split(";")) {
    const name = part.split("=")[0]?.trim();
    if (name) document.cookie = `${name}=; Max-Age=0; path=/`;
  }
}

describe("consent helpers", () => {
  const originalDnt = Object.getOwnPropertyDescriptor(Navigator.prototype, "doNotTrack");
  const originalGpc = Object.getOwnPropertyDescriptor(Navigator.prototype, "globalPrivacyControl");

  beforeEach(() => {
    clearCookies();
    window.localStorage.clear();
    window.sessionStorage.clear();
    Object.defineProperty(navigator, "doNotTrack", { value: null, configurable: true });
    Object.defineProperty(navigator, "globalPrivacyControl", { value: undefined, configurable: true });
  });

  afterEach(() => {
    if (originalDnt) Object.defineProperty(Navigator.prototype, "doNotTrack", originalDnt);
    if (originalGpc) Object.defineProperty(Navigator.prototype, "globalPrivacyControl", originalGpc);
  });

  test("notice-only default: tracking is allowed and notice shows until answered", () => {
    expect(getConsentChoice()).toBeNull();
    expect(isTrackingAllowed()).toBe(true);
    expect(shouldShowCookieNotice("/")).toBe(true);
    expect(shouldShowCookieNotice("/admin/places")).toBe(false);
  });

  test("declining turns tracking off and hides the notice", () => {
    setConsentChoice("declined");
    expect(getConsentChoice()).toBe("declined");
    expect(isTrackingAllowed()).toBe(false);
    expect(shouldShowCookieNotice("/")).toBe(false);
  });

  test("DNT and GPC turn tracking off and suppress the notice", () => {
    Object.defineProperty(navigator, "doNotTrack", { value: "1", configurable: true });
    expect(isTrackingAllowed()).toBe(false);
    expect(shouldShowCookieNotice("/")).toBe(false);

    Object.defineProperty(navigator, "doNotTrack", { value: null, configurable: true });
    Object.defineProperty(navigator, "globalPrivacyControl", { value: true, configurable: true });
    expect(isTrackingAllowed()).toBe(false);
    expect(shouldShowCookieNotice("/")).toBe(false);
  });

  test("isTrackingAllowedFromHeaders honors DNT, Sec-GPC, and pfm-consent cookie", () => {
    expect(isTrackingAllowedFromHeaders(new Headers())).toBe(true);
    expect(isTrackingAllowedFromHeaders(new Headers({ dnt: "1" }))).toBe(false);
    expect(isTrackingAllowedFromHeaders(new Headers({ "sec-gpc": "1" }))).toBe(false);
    expect(isTrackingAllowedFromHeaders(new Headers({ cookie: `${CONSENT_COOKIE}=declined` }))).toBe(false);
    expect(isTrackingAllowedFromHeaders(new Headers({ cookie: `${CONSENT_COOKIE}=accepted` }))).toBe(true);
  });

  test("forgetPostHog clears ph_* cookies, localStorage, sessionStorage, and pfm_returning", () => {
    document.cookie = "ph_phc_abc123_posthog=%7B%22distinct_id%22%3A%22x%22%7D; path=/";
    window.localStorage.setItem("ph_phc_abc123_posthog", "{}");
    window.localStorage.setItem("__ph_opt_in_out_phc_abc123", "1");
    window.localStorage.setItem("pfm_returning", "1");
    window.localStorage.setItem("unrelated_key", "keep");
    window.sessionStorage.setItem("ph_phc_abc123_posthog", "{}");

    forgetPostHog("phc_abc123");

    expect(document.cookie).not.toContain("ph_phc_abc123_posthog");
    expect(window.localStorage.getItem("ph_phc_abc123_posthog")).toBeNull();
    expect(window.localStorage.getItem("__ph_opt_in_out_phc_abc123")).toBeNull();
    expect(window.localStorage.getItem("pfm_returning")).toBeNull();
    expect(window.localStorage.getItem("unrelated_key")).toBe("keep");
    expect(window.sessionStorage.getItem("ph_phc_abc123_posthog")).toBeNull();
  });
});

describe("CookieNotice component", () => {
  beforeEach(() => {
    clearCookies();
    mockPathname.mockReturnValue("/");
    Object.defineProperty(navigator, "doNotTrack", { value: null, configurable: true });
    Object.defineProperty(navigator, "globalPrivacyControl", { value: undefined, configurable: true });
  });

  test("renders bilingual one-line notice and dismisses on accept or opt out", () => {
    render(
      <LocaleProvider initialLocale="en">
        <CookieNotice />
      </LocaleProvider>,
    );
    expect(screen.getByText(t("cookieNotice.text", "en"))).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: t("cookieNotice.optOut", "en") }));
    expect(screen.queryByTestId("cookie-notice")).toBeNull();
    expect(getConsentChoice()).toBe("declined");
  });

  test("renders Spanish copy when locale='es' and hides on /admin", () => {
    render(
      <LocaleProvider initialLocale="es">
        <CookieNotice />
      </LocaleProvider>,
    );
    expect(screen.getByText(t("cookieNotice.text", "es"))).toBeDefined();
    expect(screen.getByRole("button", { name: t("cookieNotice.accept", "es") })).toBeDefined();
  });

  test("does not render on /admin routes", () => {
    mockPathname.mockReturnValue("/admin/places");
    render(<CookieNotice />);
    expect(screen.queryByTestId("cookie-notice")).toBeNull();
  });

  test("positions above BottomNav using --bottom-nav-clearance so navigation stays tappable", () => {
    render(
      <LocaleProvider initialLocale="en">
        <CookieNotice />
      </LocaleProvider>,
    );
    const bar = screen.getByTestId("cookie-notice");
    expect(bar.className).toContain("--bottom-nav-clearance");
    expect(bar.className).not.toContain("bottom-0");
  });

  test("hides while any overlay (venue/box card, filters, menu) is open", () => {
    const { rerender } = render(
      <LocaleProvider initialLocale="en">
        <DummyOverlay open={true} />
        <CookieNotice />
      </LocaleProvider>,
    );
    expect(screen.queryByTestId("cookie-notice")).toBeNull();

    rerender(
      <LocaleProvider initialLocale="en">
        <DummyOverlay open={false} />
        <CookieNotice />
      </LocaleProvider>,
    );
    expect(screen.getByTestId("cookie-notice")).toBeDefined();
  });

  test("anchors near the top on /events/share and /es/events/share so the sticky Preview/Send row stays uncovered", () => {
    for (const path of ["/events/share", "/es/events/share"]) {
      mockPathname.mockReturnValue(path);
      const { unmount } = render(
        <LocaleProvider initialLocale={path.startsWith("/es") ? "es" : "en"}>
          <CookieNotice />
        </LocaleProvider>,
      );
      const bar = screen.getByTestId("cookie-notice");
      expect(bar.className).toContain("top-[max(0.5rem,env(safe-area-inset-top))]");
      expect(bar.className).not.toContain("--bottom-nav-clearance");
      unmount();
    }
  });
});
