/**
 * Regression tests for PR #972 round 1 review fixes:
 * - AdminErrorCapture honors declined consent, DNT, GPC, and live opt-out
 * - EmptySearchPopover applies NO_CAPTURE_CLASS to echoed raw search text
 * - Category hubs (EN + ES) emit hub_venue_clicked with venueId and hub
 * - End-to-end POST /api/csp-report -> logCspViolation -> server_csp_violation scrubbing
 */
import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { NextRequest } from "next/server";
import type { Venue } from "@/types/venue";
import type { PublicBlessingBox } from "@/lib/blessingBoxes";

const mockPostHogInit = vi.fn();
const mockSetConfig = vi.fn();
const mockStopReplay = vi.fn();

vi.mock("posthog-js", () => ({
  default: {
    init: (...args: unknown[]) => {
      mockPostHogInit(...args);
      return {
        set_config: mockSetConfig,
        stopSessionRecording: mockStopReplay,
      };
    },
    set_config: mockSetConfig,
    stopSessionRecording: mockStopReplay,
  },
}));

// The hosted script can't load in jsdom; hand over the mock above instead.
vi.mock("@/lib/posthogLoader", () => ({ loadPostHog: async () => (await import("posthog-js")).default }));

const mockTrack = vi.fn();
vi.mock("@/lib/analytics", async () => {
  const actual = await vi.importActual<typeof import("@/lib/analytics")>("@/lib/analytics");
  return {
    ...actual,
    track: (...args: unknown[]) => mockTrack(...args),
  };
});

vi.mock("@/lib/cloudflareContext", () => ({
  getCloudflareContext: () => ({
    env: { ADMIN_DB: {} },
    ctx: { waitUntil: vi.fn() },
  }),
}));

vi.mock("@/lib/checkinRateLimit", () => ({
  checkAndIncrement: vi.fn().mockResolvedValue(true),
}));

import AdminErrorCapture, { _resetAdminErrorCaptureForTest } from "@/components/AdminErrorCapture";
import EmptySearchPopover from "@/components/EmptySearchPopover";
import { BlessingBoxesHub, CommunityGardensHub, FoodPantriesHub, SnapWicHub } from "@/components/HubPages";
import { NO_CAPTURE_CLASS, EVENTS } from "@/lib/analytics";
import { setConsentChoice } from "@/lib/consent";
import { setLoggerEventSink } from "@/lib/logger";
import { buildServerEventBody } from "@/lib/posthogServerEvent";
import { POST as postCspReport } from "@/app/api/csp-report/route";

function clearCookies() {
  for (const part of document.cookie.split(";")) {
    const name = part.split("=")[0]?.trim();
    if (name) document.cookie = `${name}=; Max-Age=0; path=/`;
  }
}

const SAMPLE_VENUES: Venue[] = [
  {
    id: "pantry-1",
    name: "Eastside Food Pantry",
    category: "pantry",
    address: "100 Main St, Pueblo, CO",
    lat: 38.25,
    lng: -104.61,
    accepts_snap: false,
    accepts_wic: false,
    hours_weekly: { mon: ["09:00-12:00"] },
    last_verified: "2026-11-01",
    source: "manual",
  },
  {
    id: "grocery-1",
    name: "Pueblo Market",
    category: "grocery",
    address: "200 Main St, Pueblo, CO",
    lat: 38.26,
    lng: -104.62,
    accepts_snap: true,
    accepts_wic: true,
    last_verified: "2026-11-01",
    source: "manual",
  },
  {
    id: "garden-1",
    name: "Riverwalk Garden",
    category: "garden",
    address: "300 Main St, Pueblo, CO",
    lat: 38.27,
    lng: -104.63,
    accepts_snap: false,
    accepts_wic: false,
    last_verified: "2026-11-01",
    source: "manual",
  },
];

const SAMPLE_BOXES: PublicBlessingBox[] = [
  {
    id: "box-1",
    name: "Bessemer Blessing Box",
    category: "blessing_box",
    address: "400 Main St, Pueblo, CO",
    lat: 38.24,
    lng: -104.62,
    accepts_snap: false,
    accepts_wic: false,
    last_verified: "2026-11-01",
    source: "manual",
    box: {
      hostName: null,
      hostNote: null,
      mostNeeded: null,
      installedOn: null,
      removedOn: null,
      status: "stocked",
      lastFilledAt: null,
      recentCheckins: [],
      latestPhoto: null,
      adopters: [],
    },
  },
];

describe("AdminErrorCapture — consent gate & live opt-out", () => {
  const originalDnt = Object.getOwnPropertyDescriptor(Navigator.prototype, "doNotTrack");
  const originalGpc = Object.getOwnPropertyDescriptor(Navigator.prototype, "globalPrivacyControl");

  beforeEach(() => {
    clearCookies();
    mockPostHogInit.mockClear();
    mockSetConfig.mockClear();
    mockStopReplay.mockClear();
    _resetAdminErrorCaptureForTest();
    Object.defineProperty(navigator, "doNotTrack", { value: null, configurable: true });
    Object.defineProperty(navigator, "globalPrivacyControl", { value: undefined, configurable: true });
  });

  afterEach(() => {
    if (originalDnt) Object.defineProperty(Navigator.prototype, "doNotTrack", originalDnt);
    if (originalGpc) Object.defineProperty(Navigator.prototype, "globalPrivacyControl", originalGpc);
  });

  test("does not initialize when consent is declined, DNT=1, or GPC=true", async () => {
    setConsentChoice("declined");
    const { unmount } = render(<AdminErrorCapture token="phc_test" />);
    await new Promise((r) => setTimeout(r, 20));
    expect(mockPostHogInit).not.toHaveBeenCalled();
    unmount();

    clearCookies();
    Object.defineProperty(navigator, "doNotTrack", { value: "1", configurable: true });
    const r2 = render(<AdminErrorCapture token="phc_test" />);
    await new Promise((r) => setTimeout(r, 20));
    expect(mockPostHogInit).not.toHaveBeenCalled();
    r2.unmount();

    Object.defineProperty(navigator, "doNotTrack", { value: null, configurable: true });
    Object.defineProperty(navigator, "globalPrivacyControl", { value: true, configurable: true });
    render(<AdminErrorCapture token="phc_test" />);
    await new Promise((r) => setTimeout(r, 20));
    expect(mockPostHogInit).not.toHaveBeenCalled();
  });

  test("initializes when allowed, pauses via set_config on live opt-out, and resumes on opt-in without re-calling init", async () => {
    render(<AdminErrorCapture token="phc_test" />);
    await waitFor(() => expect(mockPostHogInit).toHaveBeenCalledTimes(1));
    expect(mockPostHogInit).toHaveBeenCalledWith(
      "phc_test",
      expect.objectContaining({ persistence: "memory", disable_persistence: true }),
      "admin",
    );

    setConsentChoice("declined");
    expect(mockStopReplay).toHaveBeenCalledTimes(1);
    expect(mockSetConfig).toHaveBeenCalledWith({
      opt_out_capturing_by_default: true,
      disable_persistence: true,
    });

    mockSetConfig.mockClear();
    setConsentChoice("accepted");
    expect(mockPostHogInit).toHaveBeenCalledTimes(1);
    expect(mockSetConfig).toHaveBeenCalledWith({
      opt_out_capturing_by_default: false,
      disable_persistence: true,
    });
  });
});

describe("EmptySearchPopover — replay privacy for echoed search text", () => {
  test("marks the raw query echo with NO_CAPTURE_CLASS so personal search input is excluded from replay", () => {
    render(<EmptySearchPopover query="1234 Oak Ave" onSelectCategory={() => {}} locale="en" />);
    const echo = screen.getByText(/1234 Oak Ave/);
    expect(echo.className).toContain(NO_CAPTURE_CLASS);
  });
});

describe("HubPages — hub_venue_clicked tracking on EN and ES category hubs", () => {
  beforeEach(() => {
    mockTrack.mockClear();
  });

  test.each([
    ["food_pantries", "en", () => render(<FoodPantriesHub locale="en" venues={SAMPLE_VENUES} />), "Eastside Food Pantry", "pantry-1"],
    ["food_pantries", "es", () => render(<FoodPantriesHub locale="es" venues={SAMPLE_VENUES} />), "Eastside Food Pantry", "pantry-1"],
    ["snap_wic_stores", "en", () => render(<SnapWicHub locale="en" venues={SAMPLE_VENUES} />), "Pueblo Market", "grocery-1"],
    ["snap_wic_stores", "es", () => render(<SnapWicHub locale="es" venues={SAMPLE_VENUES} />), "Pueblo Market", "grocery-1"],
    ["blessing_boxes", "en", () => render(<BlessingBoxesHub locale="en" boxes={SAMPLE_BOXES} degraded={false} />), "Bessemer Blessing Box", "box-1"],
    ["blessing_boxes", "es", () => render(<BlessingBoxesHub locale="es" boxes={SAMPLE_BOXES} degraded={false} />), "Bessemer Blessing Box", "box-1"],
    ["community_gardens", "en", () => render(<CommunityGardensHub locale="en" venues={SAMPLE_VENUES} />), "Riverwalk Garden", "garden-1"],
    ["community_gardens", "es", () => render(<CommunityGardensHub locale="es" venues={SAMPLE_VENUES} />), "Riverwalk Garden", "garden-1"],
  ])("hub %s (%s) emits hub_venue_clicked with venueId and hub", (hub, _locale, doRender, linkName, venueId) => {
    const { unmount } = doRender();
    fireEvent.click(screen.getByRole("link", { name: linkName }));
    expect(mockTrack).toHaveBeenCalledWith(EVENTS.HUB_VENUE_CLICKED, { venueId, hub });
    unmount();
  });
});

describe("POST /api/csp-report -> server_csp_violation end-to-end scrubbing", () => {
  test("strips alert tokens, emails, and secrets from blocked-uri and document-uri before PostHog payload", async () => {
    vi.stubEnv("CHECKIN_RATE_LIMIT_SECRET", "test-rate-secret");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const payloads: Record<string, unknown>[] = [];
    setLoggerEventSink((event, props) => {
      payloads.push(buildServerEventBody("phc_test", "pueblofoodmap.com", event, props));
    });
    try {
      const req = new NextRequest("https://pueblofoodmap.com/api/csp-report", {
        method: "POST",
        headers: { "Content-Type": "application/csp-report" },
        body: JSON.stringify({
          "csp-report": {
            "violated-directive": "script-src-elem https://attacker.example",
            "blocked-uri": "https://pueblofoodmap.com/alerts/confirm?t=live-token-xyz&email=jane@example.com",
            "document-uri": "https://pueblofoodmap.com/alerts/stop?t=stop-token-999",
          },
        }),
      });
      const res = await postCspReport(req);
      expect(res.status).toBe(204);
      expect(payloads).toHaveLength(1);
      const serialized = JSON.stringify(payloads[0]);
      expect(serialized).not.toContain("live-token-xyz");
      expect(serialized).not.toContain("stop-token-999");
      expect(serialized).not.toContain("jane@example.com");
      const props = payloads[0].properties as Record<string, unknown>;
      expect(props.directive).toBe("script-src-elem");
      expect(props.blocked_uri).toBe("https://pueblofoodmap.com");
      expect(props.path).toBe("https://pueblofoodmap.com/alerts/stop");
    } finally {
      setLoggerEventSink(null);
      warn.mockRestore();
      vi.unstubAllEnvs();
    }
  });
});
