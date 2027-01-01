/**
 * Unit tests for src/lib/analytics.ts (#485, #919, #971): allowlist,
 * search-term sanitizer, consent & opt-out gating, alert-token scrubbing,
 * coarse context injection in before_send, and /admin teardown.
 */
import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";

const capture = vi.fn();
const init = vi.fn();
const setConfig = vi.fn();
const startSessionRecording = vi.fn();
const stopSessionRecording = vi.fn();
const register = vi.fn();
const register_once = vi.fn();

const mockPostHog = {
  __loaded: false,
  init,
  capture,
  register,
  register_once,
  set_config: setConfig,
  startSessionRecording,
  stopSessionRecording,
};

vi.mock("posthog-js", () => ({
  default: mockPostHog,
}));

// The hosted script can't load in jsdom; hand over the mock above instead.
vi.mock("@/lib/posthogLoader", () => ({ loadPostHog: async () => (await import("posthog-js")).default }));

import {
  track,
  initAnalytics,
  teardownAnalytics,
  EVENTS,
  isInternalDevice,
  markInternalDevice,
  clearInternalDeviceFlag,
  INTERNAL_DEVICE_STORAGE_KEY,
  SESSION_REPLAY_SAMPLE_RATE,
  REPLAY_BLOCK_SELECTOR,
  _resetAnalyticsStateForTest,
} from "@/lib/analytics";
import { setConsentChoice } from "@/lib/consent";

function clearCookies() {
  for (const part of document.cookie.split(";")) {
    const name = part.split("=")[0]?.trim();
    if (name) document.cookie = `${name}=; Max-Age=0; path=/`;
  }
}

describe("track — event allowlist", () => {
  beforeEach(async () => {
    clearCookies();
    capture.mockClear();
    init.mockClear();
    setConfig.mockClear();
    startSessionRecording.mockClear();
    stopSessionRecording.mockClear();
    mockPostHog.__loaded = false;
    window.localStorage.clear();
    window.sessionStorage.clear();
    _resetAnalyticsStateForTest();
    await initAnalytics({ key: "test-key", pathname: "/" });
  });

  test("known events are forwarded to posthog.capture", async () => {
    await track(EVENTS.VENUE_OPENED, { category: "pantry", venue_id: "abc" });
    expect(capture).toHaveBeenCalledWith(EVENTS.VENUE_OPENED, {
      category: "pantry",
      venue_id: "abc",
    });
  });

  test("an unknown event name is dropped, not forwarded", async () => {
    // @ts-expect-error deliberately calling with a name outside the allowlist
    await track("totally_made_up_event", { foo: "bar" });
    expect(capture).not.toHaveBeenCalled();
  });

  test("every EVENTS constant is itself a known/allowed event", async () => {
    for (const name of Object.values(EVENTS)) {
      await track(name, {});
    }
    expect(capture).toHaveBeenCalledTimes(Object.values(EVENTS).length);
  });
});

describe("track — search_used term sanitizer", () => {
  beforeEach(async () => {
    clearCookies();
    capture.mockClear();
    window.localStorage.clear();
    _resetAnalyticsStateForTest();
    await initAnalytics({ key: "test-key", pathname: "/" });
  });

  test("a short, plain term is kept (lowercased and trimmed)", async () => {
    await track(EVENTS.SEARCH_USED, { results: 3, term: "  Free Pantry  " });
    expect(capture).toHaveBeenCalledWith(EVENTS.SEARCH_USED, {
      results: 3,
      term: "free pantry",
    });
  });

  test("a term over 40 characters is omitted", async () => {
    const long = "a".repeat(41);
    await track(EVENTS.SEARCH_USED, { results: 0, term: long });
    expect(capture).toHaveBeenCalledWith(EVENTS.SEARCH_USED, { results: 0 });
  });

  test("a term containing a digit is omitted (likely an address/phone)", async () => {
    await track(EVENTS.SEARCH_USED, { results: 0, term: "123 Main St" });
    expect(capture).toHaveBeenCalledWith(EVENTS.SEARCH_USED, { results: 0 });
  });

  test("a term containing @ is omitted (likely an email)", async () => {
    await track(EVENTS.SEARCH_USED, { results: 0, term: "me@example.com" });
    expect(capture).toHaveBeenCalledWith(EVENTS.SEARCH_USED, { results: 0 });
  });

  test("results is always sent even with no term", async () => {
    await track(EVENTS.SEARCH_USED, { results: 5 });
    expect(capture).toHaveBeenCalledWith(EVENTS.SEARCH_USED, { results: 5 });
  });

  test("a 40-character term (boundary) is kept", async () => {
    const exactly40 = "a".repeat(40);
    await track(EVENTS.SEARCH_USED, { results: 1, term: exactly40 });
    expect(capture).toHaveBeenCalledWith(EVENTS.SEARCH_USED, {
      results: 1,
      term: exactly40,
    });
  });
});

describe("initAnalytics — gating (no-op cases)", () => {
  const originalDnt = Object.getOwnPropertyDescriptor(Navigator.prototype, "doNotTrack");
  const originalGpc = Object.getOwnPropertyDescriptor(Navigator.prototype, "globalPrivacyControl");

  beforeEach(() => {
    clearCookies();
    capture.mockClear();
    init.mockClear();
    setConfig.mockClear();
    startSessionRecording.mockClear();
    stopSessionRecording.mockClear();
    mockPostHog.__loaded = false;
    window.localStorage.clear();
    window.sessionStorage.clear();
    _resetAnalyticsStateForTest();
    Object.defineProperty(navigator, "doNotTrack", { value: null, configurable: true });
    Object.defineProperty(navigator, "globalPrivacyControl", { value: undefined, configurable: true });
  });

  afterEach(() => {
    if (originalDnt) Object.defineProperty(Navigator.prototype, "doNotTrack", originalDnt);
    if (originalGpc) Object.defineProperty(Navigator.prototype, "globalPrivacyControl", originalGpc);
  });

  test("missing key is a no-op — never calls posthog.init, track() never reaches posthog", async () => {
    await initAnalytics({ key: undefined, pathname: "/" });
    expect(init).not.toHaveBeenCalled();
    await track(EVENTS.VENUE_OPENED, { category: "pantry", venue_id: "abc" });
    expect(capture).not.toHaveBeenCalled();
  });

  test("/admin/* paths are skipped even with a key — posthog.init never runs", async () => {
    await initAnalytics({ key: "test-key", pathname: "/admin/places" });
    expect(init).not.toHaveBeenCalled();
    await track(EVENTS.VENUE_OPENED, { category: "pantry", venue_id: "abc" });
    expect(capture).not.toHaveBeenCalled();
  });

  test("an internal device (pfm_internal flag) is skipped even with a key", async () => {
    markInternalDevice();
    await initAnalytics({ key: "test-key", pathname: "/" });
    expect(init).not.toHaveBeenCalled();
    await track(EVENTS.VENUE_OPENED, { category: "pantry", venue_id: "abc" });
    expect(capture).not.toHaveBeenCalled();
  });

  test("declined consent, DNT, and GPC never initialize posthog-js and wipe leftover ph_ cookies", async () => {
    document.cookie = "ph_test-key_posthog=abc; path=/";
    setConsentChoice("declined");
    await initAnalytics({ key: "test-key", pathname: "/" });
    expect(init).not.toHaveBeenCalled();
    expect(document.cookie).not.toContain("ph_test-key_posthog");

    clearCookies();
    Object.defineProperty(navigator, "doNotTrack", { value: "1", configurable: true });
    await initAnalytics({ key: "test-key", pathname: "/" });
    expect(init).not.toHaveBeenCalled();

    Object.defineProperty(navigator, "doNotTrack", { value: null, configurable: true });
    Object.defineProperty(navigator, "globalPrivacyControl", { value: true, configurable: true });
    await initAnalytics({ key: "test-key", pathname: "/" });
    expect(init).not.toHaveBeenCalled();
  });

  test("teardownAnalytics pauses via set_config (disable_persistence), stops replay, and clears ph_ cookies", async () => {
    await initAnalytics({ key: "test-key", pathname: "/" });
    document.cookie = "ph_test-key_posthog=abc; path=/";
    teardownAnalytics("test-key");
    expect(setConfig).toHaveBeenCalledWith({
      opt_out_capturing_by_default: true,
      disable_persistence: true,
    });
    expect(stopSessionRecording).toHaveBeenCalledTimes(1);
    expect(document.cookie).not.toContain("ph_test-key_posthog");
    await track(EVENTS.VENUE_OPENED, { venueId: "abc" });
    expect(capture).not.toHaveBeenCalled();
  });

  test("same-tab opt-out then concurrent opt-back-in calls reconcile loaded posthog exactly once", async () => {
    await initAnalytics({ key: "test-key", pathname: "/" });
    mockPostHog.__loaded = true;
    teardownAnalytics("test-key");
    setConfig.mockClear();
    startSessionRecording.mockClear();
    capture.mockClear();

    await Promise.all([
      initAnalytics({ key: "test-key", pathname: "/privacy" }),
      initAnalytics({ key: "test-key", pathname: "/privacy" }),
    ]);
    expect(init).toHaveBeenCalledTimes(1);
    expect(setConfig).toHaveBeenCalledTimes(1);
    expect(setConfig).toHaveBeenCalledWith({
      opt_out_capturing_by_default: false,
      disable_persistence: false,
    });
    expect(startSessionRecording).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledWith("$pageview");
  });
});

describe("initAnalytics — init options (#971 Option B)", () => {
  beforeEach(() => {
    clearCookies();
    init.mockClear();
    setConfig.mockClear();
    register.mockClear();
    register_once.mockClear();
    mockPostHog.__loaded = false;
    window.localStorage.clear();
    window.sessionStorage.clear();
    _resetAnalyticsStateForTest();
    window.history.replaceState(null, "", "/");
  });

  test("session replay is ON at 100%, masking inputs and Mapbox directions network URLs, with dead clicks owned by client", async () => {
    await initAnalytics({ key: "test-key", pathname: "/" });
    expect(SESSION_REPLAY_SAMPLE_RATE).toBe(1);
    expect(init).toHaveBeenCalledWith(
      "test-key",
      expect.objectContaining({
        api_host: "/ingest",
        ui_host: "https://us.posthog.com",
        persistence: "localStorage+cookie",
        disable_persistence: false,
        cross_subdomain_cookie: false,
        person_profiles: "never",
        capture_dead_clicks: true,
        capture_performance: { network_timing: false, web_vitals: true },
        disable_surveys: true,
        disable_session_recording: false,
        session_recording: expect.objectContaining({
          maskAllInputs: true,
          recordHeaders: false,
          recordBody: false,
          sampleRate: 1,
          blockSelector: REPLAY_BLOCK_SELECTOR,
          maskCapturedNetworkRequestFn: expect.any(Function),
        }),
      }),
    );
    const [, config] = init.mock.calls[0] as [string, Record<string, unknown>];
    expect(config).not.toHaveProperty("cookieless_mode");
    // Coarse context rides in before_send rather than posthog.register() so the ph_ cookie stays minimal.
    expect(register).not.toHaveBeenCalled();
    expect(register_once).not.toHaveBeenCalled();
  });

  test("alert bearer-token pages drop to memory persistence so ?t= is never stored", async () => {
    window.history.replaceState(null, "", "/alerts/confirm?t=secret-token-123");
    await initAnalytics({ key: "test-key", pathname: "/alerts/confirm" });
    expect(init).toHaveBeenCalledWith(
      "test-key",
      expect.objectContaining({ persistence: "memory" }),
    );
  });

  test("storage refused: falls back to memory persistence", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    try {
      await initAnalytics({ key: "test-key", pathname: "/" });
    } finally {
      setItem.mockRestore();
    }
    expect(init).toHaveBeenCalledWith("test-key", expect.objectContaining({ persistence: "memory" }));
  });
});

describe("admin device opt-out flag & ?internal=off", () => {
  beforeEach(() => {
    clearCookies();
    window.localStorage.clear();
    _resetAnalyticsStateForTest();
  });

  test("markInternalDevice sets and clears the flag", () => {
    expect(isInternalDevice()).toBe(false);
    markInternalDevice();
    expect(window.localStorage.getItem(INTERNAL_DEVICE_STORAGE_KEY)).toBe("1");
    expect(isInternalDevice()).toBe(true);
    clearInternalDeviceFlag();
    expect(isInternalDevice()).toBe(false);
  });

  test("?internal=off clears the flag even with no key configured", async () => {
    markInternalDevice();
    await initAnalytics({ key: undefined, pathname: "/", search: "?internal=off" });
    expect(isInternalDevice()).toBe(false);
  });
});

describe("initAnalytics — before_send scrubbing, coarse context, and /admin stop (#861, #971)", () => {
  type BeforeSend = (event: { event: string; properties?: Record<string, unknown> }) => {
    event: string;
    properties?: Record<string, unknown>;
  } | null;

  beforeEach(() => {
    clearCookies();
    init.mockClear();
    capture.mockClear();
    setConfig.mockClear();
    stopSessionRecording.mockClear();
    mockPostHog.__loaded = false;
    window.localStorage.clear();
    window.sessionStorage.clear();
    _resetAnalyticsStateForTest();
    window.history.replaceState(null, "", "/");
  });

  async function startOnPublicPage(): Promise<BeforeSend> {
    await initAnalytics({ key: "test-key", pathname: "/" });
    const [, config] = init.mock.calls[0] as [string, { before_send: BeforeSend }];
    return config.before_send;
  }

  test("public pages attach coarse context (without overriding event props) and scrub alert tokens", async () => {
    const beforeSend = await startOnPublicPage();
    const out = beforeSend({
      event: "$pageview",
      properties: {
        $current_url: "https://pueblofoodmap.com/alerts/confirm?t=live_secret",
        $pathname: "/alerts/confirm",
        $el_text: "Confirm email",
        locale: "es",
      },
    });
    expect(out?.properties?.$current_url).toBe("https://pueblofoodmap.com/alerts/confirm");
    expect(out?.properties).not.toHaveProperty("$el_text");
    expect(out?.properties?.site_version).toBeTypeOf("string");
    // Event-specific property wins over coarseContext()
    expect(out?.properties?.locale).toBe("es");
    expect(out?.properties?.returning).toBe(false);
    expect(stopSessionRecording).not.toHaveBeenCalled();
  });

  test("returning stays false across reloads in the same tab on a first visit, then true in a new tab", async () => {
    const firstBeforeSend = await startOnPublicPage();
    expect(firstBeforeSend({ event: "$pageview", properties: {} })?.properties?.returning).toBe(false);

    // Simulated reload / EN<->ES full navigation in same tab (sessionStorage persists)
    _resetAnalyticsStateForTest();
    init.mockClear();
    const reloadBeforeSend = await startOnPublicPage();
    expect(reloadBeforeSend({ event: "$pageview", properties: {} })?.properties?.returning).toBe(false);

    // New tab (sessionStorage cleared, localStorage.pfm_returning stays "1")
    window.sessionStorage.clear();
    _resetAnalyticsStateForTest();
    init.mockClear();
    const returnTabBeforeSend = await startOnPublicPage();
    expect(returnTabBeforeSend({ event: "$pageview", properties: {} })?.properties?.returning).toBe(true);
  });

  test("entering an alert-token page mid-session switches persistence off via set_config", async () => {
    const beforeSend = await startOnPublicPage();
    window.history.pushState(null, "", "/alerts/confirm?t=live_secret");
    beforeSend({
      event: "$pageview",
      properties: { $current_url: "https://pueblofoodmap.com/alerts/confirm?t=live_secret" },
    });
    expect(setConfig).toHaveBeenCalledWith({ disable_persistence: true });
  });

  test("on the move into /admin: drops event, stops replay, and sends nothing afterwards", async () => {
    const beforeSend = await startOnPublicPage();
    window.history.pushState(null, "", "/admin/places");

    expect(beforeSend({ event: "$pageview" })).toBeNull();
    expect(stopSessionRecording).toHaveBeenCalledTimes(1);
    expect(beforeSend({ event: "$snapshot" })).toBeNull();
    await track(EVENTS.VENUE_OPENED, { venue_id: "abc" });
    expect(capture).not.toHaveBeenCalled();

    window.history.pushState(null, "", "/");
    expect(beforeSend({ event: "$pageview" })).toBeNull();
  });

  test("an event tracked before init is sent once init succeeds", async () => {
    await track(EVENTS.NEAREST_FOOD, { nearest_open_miles: 1, within_1_mile: 2 });
    expect(capture).not.toHaveBeenCalled();
    await initAnalytics({ key: "test-key", pathname: "/" });
    expect(capture).toHaveBeenCalledWith(EVENTS.NEAREST_FOOD, { nearest_open_miles: 1, within_1_mile: 2 });
  });
});
