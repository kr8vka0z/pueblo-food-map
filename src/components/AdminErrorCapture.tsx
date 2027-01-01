"use client";

/**
 * AdminErrorCapture — PostHog on `/admin/*` pages for error capture ONLY (#971,
 * matching Rescue Ready #1118 step 3).
 *
 * Uses a dedicated named `"admin"` posthog-js instance with:
 * - `persistence: "memory"` (never writes a cookie or storage on staff browsers)
 * - `person_profiles: "never"` AND `$process_person_profile: false` forced in
 *   `adminBeforeSend` so PostHog never creates a person profile for admin errors
 * - shared notice-only consent gate (`isTrackingAllowed()` + live
 *   `subscribeConsentChange` opt-out teardown) so DNT, GPC, and declined consent
 *   are respected on `/admin/*` just like public pages
 * - autocapture, pageview, pageleave, session replay, heatmaps, dead clicks,
 *   performance, surveys, and feature flags ALL OFF
 * - strict `adminBeforeSend` allowlist that drops every event except `$exception`
 *   on `/admin/*`, strips all query strings/fragments from URLs, scrubs every
 *   string with `scrubErrorText`, and stamps `site_version`.
 */

import { useEffect } from "react";
import { scrubErrorText } from "@/lib/errorScrub";
import { loadPostHog } from "@/lib/posthogLoader";
import { mapStrings } from "@/lib/posthogScrub";
import { SITE_VERSION } from "@/lib/siteVersion";
import { forgetPostHog, isTrackingAllowed, subscribeConsentChange } from "@/lib/consent";

const SDK_KEYS = new Set(["token", "distinct_id", "$device_id", "$session_id", "$window_id", "$insert_id"]);
const URL_KEYS = new Set(["$current_url", "$pathname"]);
const KEEP = new Set(["$lib", "$lib_version", "$browser", "$browser_version", "$os", "$device_type", "$host"]);

type AdminPostHogInstance = {
  set_config?: (config: Record<string, unknown>) => void;
  stopSessionRecording?: () => void;
};

let started = false;
let adminInstance: AdminPostHogInstance | null = null;

/**
 * posthog-js `before_send` for `/admin/*`: lets only scrubbed `$exception`
 * events leave while on an admin route and tracking is allowed, drops all
 * other events and non-allowlisted properties, and enforces
 * `$process_person_profile: false`.
 */
export function adminBeforeSend<
  T extends { event?: string; properties?: Record<string, unknown> } | null,
>(event: T): T | null {
  if (
    !event ||
    event.event !== "$exception" ||
    !isTrackingAllowed() ||
    typeof window === "undefined" ||
    !(window.location.pathname === "/admin" || window.location.pathname.startsWith("/admin/"))
  ) {
    return null;
  }
  const properties: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(event.properties ?? {})) {
    if (SDK_KEYS.has(k)) properties[k] = v;
    else if (URL_KEYS.has(k) && typeof v === "string") properties[k] = scrubErrorText(v.split(/[?#]/)[0]);
    else if (KEEP.has(k) || k.startsWith("$exception")) properties[k] = mapStrings(v, scrubErrorText);
  }
  properties.$process_person_profile = false;
  properties.site_version = SITE_VERSION;
  return { ...event, properties };
}

/** Stops the named `"admin"` instance on live opt-out without writing `__ph_opt_in_out_*` to localStorage. */
export function teardownAdminErrorCapture(token?: string): void {
  if (adminInstance) {
    try {
      adminInstance.set_config?.({ opt_out_capturing_by_default: true, disable_persistence: true });
      adminInstance.stopSessionRecording?.();
    } catch {
      // Best-effort teardown.
    }
  }
  started = false;
  forgetPostHog(token ?? process.env.NEXT_PUBLIC_POSTHOG_KEY);
}

/** Test-only reset of module-level state. */
export function _resetAdminErrorCaptureForTest(): void {
  started = false;
  adminInstance = null;
}

export default function AdminErrorCapture({ token }: { token?: string }) {
  const key = token ?? process.env.NEXT_PUBLIC_POSTHOG_KEY;

  useEffect(() => {
    if (!key) return;
    let cancelled = false;

    const startIfAllowed = () => {
      if (!isTrackingAllowed()) {
        teardownAdminErrorCapture(key);
        return;
      }
      if (started) return;
      if (adminInstance) {
        started = true;
        adminInstance.set_config?.({ opt_out_capturing_by_default: false, disable_persistence: true });
        return;
      }
      void loadPostHog().then((posthog) => {
        if (!posthog || cancelled || started || !isTrackingAllowed()) return;
        started = true;
        const instance = posthog.init(
          key,
          {
            api_host: "/ingest",
            ui_host: "https://us.posthog.com",
            persistence: "memory",
            disable_persistence: true,
            person_profiles: "never",
            autocapture: false,
            capture_pageview: false,
            capture_pageleave: false,
            disable_session_recording: true,
            capture_heatmaps: false,
            capture_dead_clicks: false,
            capture_performance: false,
            disable_surveys: true,
            advanced_disable_feature_flags: true,
            capture_exceptions: {
              capture_unhandled_errors: true,
              capture_unhandled_rejections: true,
              capture_console_errors: false,
            },
            before_send: adminBeforeSend,
          },
          "admin",
        ) as unknown as AdminPostHogInstance | undefined;
        adminInstance = instance ?? (posthog as unknown as AdminPostHogInstance);
      });
    };

    startIfAllowed();
    const unsubscribe = subscribeConsentChange(startIfAllowed);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [key]);

  return null;
}
