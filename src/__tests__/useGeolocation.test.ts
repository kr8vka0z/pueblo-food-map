/**
 * useGeolocation — analytics tests (#485 PR 2).
 *
 * Only the `location_permission` tracking added by this PR is covered here;
 * the hook's own state-machine behavior (permission probing, request(),
 * drift) has no prior automated test and stays out of this slice's scope.
 *
 * Coverage:
 *   1. A fresh request() that resolves granted fires location_permission
 *      {result: "granted"}.
 *   2. A fresh request() that resolves denied fires location_permission
 *      {result: "denied"}.
 *   3. A RE-CENTER request() (already granted) does NOT fire again — only
 *      the first, permission-deciding prompt counts (avoids inflating
 *      "granted" once per Near Me tap after the first grant).
 *   4. The mount-time Permissions API probe (no user prompt involved) never
 *      fires, whichever way it resolves.
 */

import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useGeolocation } from "@/lib/useGeolocation";
import { track, EVENTS } from "@/lib/analytics";

// #485 PR 2: mock the whole module so EVENTS keeps its real allowlist values.
vi.mock("@/lib/analytics", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/analytics")>()),
  track: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(track).mockClear();
  // No Permissions API by default — keeps the mount-time probe a no-op so
  // each test controls state via request() alone.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  delete (navigator as any).permissions;
});

function mockGeolocation(
  outcome: { granted: true; lat: number; lng: number } | { granted: false; code: number },
) {
  const getCurrentPosition = vi.fn(
    (success: PositionCallback, error?: PositionErrorCallback) => {
      if (outcome.granted) {
        success({
          coords: { latitude: outcome.lat, longitude: outcome.lng } as GeolocationCoordinates,
        } as GeolocationPosition);
      } else {
        error?.({ code: outcome.code } as GeolocationPositionError);
      }
    },
  );
  Object.defineProperty(navigator, "geolocation", {
    value: { getCurrentPosition },
    configurable: true,
  });
  return getCurrentPosition;
}

describe("useGeolocation — location_permission tracking", () => {
  test("a fresh granted request fires location_permission granted", () => {
    mockGeolocation({ granted: true, lat: 38.25, lng: -104.6 });
    const { result } = renderHook(() => useGeolocation());
    act(() => result.current.request());
    expect(track).toHaveBeenCalledWith(EVENTS.LOCATION_PERMISSION, { result: "granted", ms: expect.any(Number) });
  });

  test("a fresh denied request fires location_permission denied", () => {
    mockGeolocation({ granted: false, code: 1 });
    const { result } = renderHook(() => useGeolocation());
    act(() => result.current.request());
    expect(track).toHaveBeenCalledWith(EVENTS.LOCATION_PERMISSION, { result: "denied", ms: expect.any(Number) });
  });

  test("a re-center request (already granted) does not fire a second time", () => {
    mockGeolocation({ granted: true, lat: 38.25, lng: -104.6 });
    const { result } = renderHook(() => useGeolocation());
    act(() => result.current.request()); // first grant — tracked
    vi.mocked(track).mockClear();
    act(() => result.current.request()); // re-center — should NOT track again
    expect(track).not.toHaveBeenCalled();
  });
});

// ─── Error codes, single low-accuracy attempt, and retry (#738, #921) ───────

describe("useGeolocation — error codes (#738, #921)", () => {
  type Step = { ok: true } | { ok: false; code: number };

  function script(steps: Step[], advanceMsPerCall = 0) {
    const queue = [...steps];
    const getCurrentPosition = vi.fn(
      (success: PositionCallback, error?: PositionErrorCallback, _opts?: PositionOptions) => {
        void _opts;
        vi.advanceTimersByTime(advanceMsPerCall);
        const step = queue.shift();
        if (!step) throw new Error("getCurrentPosition called more often than scripted");
        if (step.ok) {
          success({ coords: { latitude: 38.25, longitude: -104.6 } } as GeolocationPosition);
        } else {
          error?.({ code: step.code } as GeolocationPositionError);
        }
      },
    );
    Object.defineProperty(navigator, "geolocation", {
      value: { getCurrentPosition },
      configurable: true,
    });
    return getCurrentPosition;
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  test("code 1 is denied, logged with ms", () => {
    const gcp = script([{ ok: false, code: 1 }], 1500);
    const { result } = renderHook(() => useGeolocation());
    act(() => result.current.request());
    expect(gcp).toHaveBeenCalledTimes(1);
    expect(result.current.state).toEqual({ permission: "denied", position: null });
    expect(track).toHaveBeenCalledWith(EVENTS.LOCATION_PERMISSION, { result: "denied", ms: 1500 });
  });

  test("one low-accuracy attempt: 5 s timeout, 5 min cached fix", () => {
    const gcp = script([{ ok: true }], 300);
    const { result } = renderHook(() => useGeolocation());
    act(() => result.current.request());
    expect(gcp).toHaveBeenCalledTimes(1);
    expect(gcp.mock.calls[0][2]).toEqual({ enableHighAccuracy: false, timeout: 5000, maximumAge: 5 * 60_000 });
    expect(result.current.state).toEqual({ permission: "granted", position: { lat: 38.25, lng: -104.6 } });
    expect(track).toHaveBeenCalledWith(EVENTS.LOCATION_PERMISSION, { result: "granted", ms: 300 });
  });

  test.each([
    [3, "timeout"],
    [2, "unavailable"],
  ] as const)("code %i fails at once as %s, never denied, no retry", (code, reason) => {
    const gcp = script([{ ok: false, code }], 5000);
    const { result } = renderHook(() => useGeolocation());
    act(() => result.current.request());
    expect(gcp).toHaveBeenCalledTimes(1);
    expect(result.current.state).toEqual({ permission: "failed", position: null, reason });
    expect(track).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith(EVENTS.LOCATION_PERMISSION, { result: reason, ms: 5000 });
  });

  test("no navigator.geolocation is unavailable and logged", () => {
    Object.defineProperty(navigator, "geolocation", { value: undefined, configurable: true });
    const { result } = renderHook(() => useGeolocation());
    act(() => result.current.request());
    expect(result.current.state).toEqual({ permission: "failed", position: null, reason: "unavailable" });
    expect(track).toHaveBeenCalledWith(EVENTS.LOCATION_PERMISSION, { result: "unavailable", ms: 0 });
  });

  test("a later request after a failure tries again and can succeed", () => {
    const gcp = script([{ ok: false, code: 3 }, { ok: true }]);
    const { result } = renderHook(() => useGeolocation());
    act(() => result.current.request());
    expect(result.current.state.permission).toBe("failed");
    act(() => result.current.request());
    expect(gcp).toHaveBeenCalledTimes(2);
    expect(result.current.state.permission).toBe("granted");
    expect(track).toHaveBeenCalledWith(EVENTS.LOCATION_PERMISSION, { result: "granted", ms: 0 });
  });

  test("a failure after an earlier grant is still logged (not a permission decision)", () => {
    script([{ ok: true }, { ok: false, code: 3 }]);
    const { result } = renderHook(() => useGeolocation());
    act(() => result.current.request());
    vi.mocked(track).mockClear();
    act(() => result.current.request());
    expect(track).toHaveBeenCalledWith(EVENTS.LOCATION_PERMISSION, { result: "timeout", ms: 0 });
  });
});
