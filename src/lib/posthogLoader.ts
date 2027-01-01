// posthogLoader.ts: the one place the browser gets PostHog's SDK, as PostHog's hosted script (#1036).
//
// WHY hosted and not bundled from npm: PostHog releases about two minor versions a day and flags
// anything three behind, so a pinned version on a weekly release is always out of date. This path
// always serves the newest v1. `posthog-js` stays a devDependency: types, and the real SDK that
// posthogRealSdk.test.tsx runs.
//
// COST: a new SDK version reaches the site without our tests running first. If one breaks something,
// pin it by changing SCRIPT_URL to an exact version, e.g. "/ingest/static/1.467.13/array.js".
//
// WHY no stub queue (PostHog's copy-paste snippet has one): with no `window.posthog` stub on the page,
// array.js puts its ready, not-yet-started instance there, and callers init() it themselves. Events
// sent before that are already held by analytics.ts's `pending` queue.
//
// Same-origin through custom-worker.ts's /ingest relay, so the CSP's 'self' covers it. Browsers keep it
// 5 minutes, then ask again; the relay forwards If-None-Match (ingestTarget.ts), so an unchanged
// script costs a 304, not another 120 KB on a phone. public/sw.js never caches /ingest.
import type { PostHog } from "posthog-js";

const SCRIPT_URL = "/ingest/static/array.js";

let loading: Promise<PostHog | null> | null = null;

/**
 * PostHog's instance, downloading the script on the first call only. Call it only once consent allows
 * tracking. Resolves null, never rejects, when the script is blocked or fails; the next call retries.
 */
export function loadPostHog(): Promise<PostHog | null> {
  loading ??= new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = SCRIPT_URL;
    script.async = true;
    const done = () => {
      const posthog = (window as Window & { posthog?: PostHog }).posthog;
      // An ad blocker can answer with an empty script, which still fires "load".
      if (typeof posthog?.init === "function") return resolve(posthog);
      loading = null;
      script.remove();
      resolve(null);
    };
    script.onload = done;
    script.onerror = done;
    document.head.appendChild(script);
  });
  return loading;
}
