"use client";

/**
 * Shared Cloudflare Turnstile widget lifecycle for public forms (`managed` key for page forms,
 * `box` invisible key with one-way fallback to `managed` for box card forms).
 *
 * - `rebuildDeadWidget: true` (default): card forms rely on rebuilding a dead/detached iframe on
 *   `reset()`; `false` lets `BoxCheckinPanel` own its own 15s timeout -> `switchToFallback()` path.
 * - `containerRef` is a parameter (not returned) to avoid `react-hooks/refs` false positives when
 *   bundling refs with reactive state.
 * - Callers load `challenges.cloudflare.com/turnstile/v0/api.js` and pass `mount` to `onLoad`/`onReady`.
 */

import { useEffect, useRef, useState, type RefObject } from "react";

export type TurnstileMode = "box" | "fallback";

/** Max wait for a queued tap's Turnstile token before failing/falling back. */
export const PENDING_SUBMIT_TIMEOUT_MS = 15_000;

export interface UseTurnstile {
  token: string | null;
  mode: TurnstileMode;
  error: boolean;
  /** Live mode via ref, safe inside closures predating a fallback switch. */
  currentMode: () => TurnstileMode;
  mount: () => void;
  /** Clears single-use token and resets/rebuilds the widget. */
  reset: () => void;
  fail: () => void;
  /** Switches box widget to managed fallback; returns false if Turnstile never loaded. */
  switchToFallback: () => boolean;
}

export function useTurnstile(
  containerRef: RefObject<HTMLDivElement | null>,
  { box = false, rebuildDeadWidget = true }: { box?: boolean; rebuildDeadWidget?: boolean } = {},
): UseTurnstile {
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [mode, setModeState] = useState<TurnstileMode>("box");
  // Ref mirror so mount-time widget callbacks always read the current mode.
  const modeRef = useRef<TurnstileMode>("box");
  const widgetId = useRef<string | null>(null);

  function setMode(next: TurnstileMode) {
    modeRef.current = next;
    setModeState(next);
  }

  /** The managed widget, as the primary widget of a page form or as the box fallback. */
  function renderManaged(container: HTMLDivElement): string {
    return window.turnstile!.render(container, {
      sitekey: process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "",
      callback: (t) => {
        setToken(t);
        setError(false);
      },
      "error-callback": () => {
        setToken(null);
        setError(true);
      },
      "expired-callback": () => {
        setToken(null);
        setError(false);
      },
    });
  }

  function mount() {
    if (!containerRef.current || !window.turnstile || widgetId.current) return;
    if (!box) {
      widgetId.current = renderManaged(containerRef.current);
      return;
    }
    widgetId.current = window.turnstile.render(containerRef.current, {
      // Dedicated invisible-mode key for box forms; managed key is fallback-only.
      sitekey: process.env.NEXT_PUBLIC_TURNSTILE_BOX_SITE_KEY ?? "",
      callback: (t) => {
        setToken(t);
        setError(false);
      },
      "error-callback": () => {
        if (!switchToFallback()) setError(true);
      },
      "expired-callback": () => setToken(null),
    });
  }

  function switchToFallback(): boolean {
    if (modeRef.current === "fallback") return true;
    if (!containerRef.current || !window.turnstile) return false;
    setMode("fallback");
    setToken(null);
    setError(false);
    if (widgetId.current) {
      window.turnstile.remove(widgetId.current);
      widgetId.current = null;
    }
    widgetId.current = renderManaged(containerRef.current);
    return true;
  }

  useEffect(() => {
    if (window.turnstile) mount();
    return () => {
      if (window.turnstile && widgetId.current) {
        window.turnstile.remove(widgetId.current);
        widgetId.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount() only touches refs and stable setState setters; run once per mount, not per render.
  }, []);

  // Never throws (reset() throws if the container left the DOM after a POST).
  // Rebuilds when the container is empty (a detached iframe silently stops calling back).
  function reset() {
    setError(false);
    setToken(null);
    if (!window.turnstile) return;
    if (!rebuildDeadWidget) {
      try {
        if (widgetId.current) window.turnstile.reset(widgetId.current);
      } catch {
        // A broken widget only affects the next submit, which waits for a token like the first one did.
      }
      return;
    }
    const container = containerRef.current;
    const widgetAlive = widgetId.current !== null && container !== null && container.childElementCount > 0;
    if (widgetAlive) {
      try {
        window.turnstile.reset(widgetId.current as string);
        return;
      } catch {
        // fall through to a rebuild
      }
    }
    if (widgetId.current) {
      try {
        window.turnstile.remove(widgetId.current);
      } catch {
        // already gone — nothing to remove
      }
      widgetId.current = null;
    }
    if (!container) return;
    if (modeRef.current === "fallback") {
      widgetId.current = renderManaged(container);
    } else {
      mount();
    }
  }

  function fail() {
    reset();
    setError(true);
  }

  return { token, mode, error, currentMode: () => modeRef.current, mount, reset, fail, switchToFallback };
}

/**
 * Queued submit for card forms (`AdoptBoxForm`, `BoxAlertSignupForm`) when clicked before a token
 * arrives; fires on token arrival or calls `onTimeout` after `PENDING_SUBMIT_TIMEOUT_MS`.
 * ponytail: no state restore on failure because these forms stay open until success.
 */
export function useQueuedTurnstileSubmit<T>(
  token: string | null,
  submit: (values: T) => void,
  onTimeout: () => void,
): { queued: boolean; queue: (values: T) => void; cancel: () => void } {
  const [pending, setPending] = useState<T | null>(null);

  useEffect(() => {
    if (!token || !pending) return;
    const values = pending;
    // Defer to a microtask to satisfy `react-hooks/set-state-in-effect`.
    queueMicrotask(() => {
      setPending(null);
      submit(values);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- submit() closes over this render's token/form values already; re-run per pending/token change, not per render.
  }, [token, pending]);

  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => {
      setPending(null);
      onTimeout();
    }, PENDING_SUBMIT_TIMEOUT_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the timer is per queued submit; onTimeout only calls stable setters.
  }, [pending]);

  return { queued: pending !== null, queue: setPending, cancel: () => setPending(null) };
}
