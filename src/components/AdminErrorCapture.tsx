"use client";

/**
 * AdminErrorCapture — PostHog on `/admin/*` pages for error capture ONLY (#971,
 * matching Rescue Ready #1118 step 3).
 *
 * Uses a dedicated named `"admin"` posthog-js instance with:
 * - `persistence: "memory"` (never writes a cookie or storage on staff browsers)
 * - autocapture, pageview, pageleave, session replay, heatmaps, dead clicks,
 *   performance, surveys, and feature flags ALL OFF
 * - strict `adminBeforeSend` allowlist that drops every event except `$exception`
 *   on `/admin/*`, strips all query strings/fragments from URLs, scrubs every
 *   string with `scrubErrorText`, and stamps `site_version`.
 */

import { useEffect } from "react";
import { scrubErrorText } from "@/lib/errorScrub";
import { mapStrings } from "@/lib/posthogScrub";
import { SITE_VERSION } from "@/lib/siteVersion";

const SDK_KEYS = new Set(["token", "distinct_id", "$device_id", "$session_id", "$window_id", "$insert_id"]);
const URL_KEYS = new Set(["$current_url", "$pathname"]);
const KEEP = new Set(["$lib", "$lib_version", "$browser", "$browser_version", "$os", "$device_type", "$host"]);

/**
 * posthog-js `before_send` for `/admin/*`: lets only scrubbed `$exception`
 * events leave while on an admin route, dropping all other events and
 * non-allowlisted properties.
 */
export function adminBeforeSend<
  T extends { event?: string; properties?: Record<string, unknown> } | null,
>(event: T): T | null {
  if (
    !event ||
    event.event !== "$exception" ||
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
  properties.site_version = SITE_VERSION;
  return { ...event, properties };
}

let started = false;

/** Test-only reset of the module-level `started` guard. */
export function _resetAdminErrorCaptureForTest(): void {
  started = false;
}

export default function AdminErrorCapture({ token }: { token?: string }) {
  const key = token ?? process.env.NEXT_PUBLIC_POSTHOG_KEY;

  useEffect(() => {
    if (!key || started) return;
    let cancelled = false;
    void import("posthog-js").then(({ default: posthog }) => {
      if (cancelled || started) return;
      started = true;
      posthog.init(
        key,
        {
          api_host: "/ingest",
          ui_host: "https://us.posthog.com",
          persistence: "memory",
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
      );
    });
    return () => {
      cancelled = true;
    };
  }, [key]);

  return null;
}
