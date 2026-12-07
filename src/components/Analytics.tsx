"use client";

/**
 * Analytics — mounts PostHog init on a deferred timer (#485) and reacts live
 * to notice-only consent changes (#971). Renders nothing.
 *
 * - If the visitor already opted out (cookie `pfm-consent=declined`, DNT, or
 *   GPC), clears any leftover `ph_*` cookie/storage without ever loading
 *   posthog-js.
 * - Subscribes to same-tab consent updates (CookieNotice "Opt out" or the
 *   /privacy choice toggle) so opting out immediately tears down capture and
 *   session replay, and opting back in initializes PostHog right away.
 */

import { useEffect } from "react";
import { useDeferredMapLoad } from "@/lib/useDeferredMapLoad";
import { initAnalytics, teardownAnalytics } from "@/lib/analytics";
import { forgetPostHog, isTrackingAllowed, subscribeConsentChange } from "@/lib/consent";

export default function Analytics() {
  const ready = useDeferredMapLoad(false);

  useEffect(() => {
    if (!isTrackingAllowed()) {
      forgetPostHog(process.env.NEXT_PUBLIC_POSTHOG_KEY);
    }
    return subscribeConsentChange(() => {
      if (isTrackingAllowed()) {
        void initAnalytics();
      } else {
        teardownAnalytics();
      }
    });
  }, []);

  useEffect(() => {
    if (ready) void initAnalytics();
  }, [ready]);

  return null;
}
