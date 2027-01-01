/**
 * analytics.ts — PostHog core (#485, #919, #971): the init & consent gate,
 * the event allowlist, URL/heatmap/element scrubbing, and the search-term
 * sanitizer. Components call `track(EVENTS.X)`.
 *
 * WHY persistence: "localStorage+cookie" + person_profiles: "never" (#971,
 * Kyle 2026-12-07 — Option B, matching Rescue Ready #1118/#1371):
 *   - One anonymous first-party `ph_<token>_posthog` cookie + localStorage entry
 *     (`cross_subdomain_cookie: false`) lets PostHog count returning visits,
 *     7/30/90-day retention, cross-tab journeys, and multi-visit UTM attribution
 *     without ever identifying a person (`person_profiles: "never"`, never calls
 *     `identify()`).
 *   - Notice-only consent (`src/lib/consent.ts`): runs unless the visitor opts
 *     out via the bilingual bottom CookieNotice or `/privacy` toggle, or the
 *     browser sends Do Not Track / Global Privacy Control. Opting out tears down
 *     the live SDK and wipes every `ph_*` cookie/storage key (`forgetPostHog`).
 *   - On alert bearer-token pages (`/alerts/confirm?t=...`, `/alerts/stop?t=...`)
 *     or when `document.referrer` carries one, persistence drops to `"memory"` so
 *     posthog-js never writes a token URL into the year-long cookie/localStorage,
 *     and `before_send` scrubs all keys and values (`src/lib/posthogScrub.ts`).
 *   - Where storage is refused (locked-down private mode), falls back to `"memory"`.
 *
 * WHY coarse context in `before_send` instead of `posthog.register()` (#971):
 * `register()` persists properties into the `ph_` cookie and localStorage.
 * Attaching `site_version`, `locale`, connection/display flags, `geo_permission`,
 * and `returning` inside `before_send` keeps the cookie minimal and avoids
 * writing extra fields to the visitor's device.
 *
 * WHY api_host: "/ingest": PostHog's SDK bytes and API calls are proxied
 * same-origin through custom-worker.ts's /ingest handler (src/lib/ingestTarget.ts
 * + src/lib/ipMatch.ts) so ad-blockers don't hide visits and Kyle's home IP is
 * dropped before reaching PostHog.
 */

import { SITE_VERSION } from "@/lib/siteVersion";
import { scrubLocation } from "@/lib/errorScrub";
import {
  isAlertTokenPath,
  isSensitivePath,
  maskCapturedNetworkRequest,
  scrubPostHogEvent,
} from "@/lib/posthogScrub";
import { forgetPostHog, isTrackingAllowed } from "@/lib/consent";
import { loadPostHog } from "@/lib/posthogLoader";

const INTERNAL_DEVICE_STORAGE_KEY = "pfm_internal";
const RETURNING_STORAGE_KEY = "pfm_returning";
const RETURNING_TAB_STORAGE_KEY = "pfm_returning_tab";

type PostHogClient = {
  __loaded?: boolean;
  init: (key: string, config: Record<string, unknown>) => void;
  capture: (name: string, props?: Record<string, unknown>) => void;
  set_config?: (config: Record<string, unknown>) => void;
  startSessionRecording?: () => void;
  stopSessionRecording: () => void;
};

let client: PostHogClient | null = null;
let initInFlight: Promise<void> | null = null;

// Events tracked before deferred init completes are queued and flushed once
// init succeeds; dropped if any gate refuses (no key, /admin, internal device,
// opted out / DNT / GPC).
const MAX_PENDING = 20;
let pending: [EventName, Record<string, unknown>][] | null = [];

// Set the first time an event would be sent from an /admin page (#861).
// Once set, public analytics stops for the rest of this page load (admin
// errors are captured separately by AdminErrorCapture.tsx).
let stoppedForAdmin = false;

// Set once an alert-token page has been seen in this page load so storage stays
// off until a full reload (mirrors Rescue Ready's `privateSeen` guard).
let alertTokenSeen = false;

// Cached per-page values attached in `before_send` without touching the cookie.
let returningVisit: boolean | null = null;
let geoPermissionState: string | null = null;

function isAdminPath(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/");
}

function onAlertTokenPage(pathname?: string): boolean {
  if (typeof window === "undefined") return false;
  if (pathname && isAlertTokenPath(pathname)) return true;
  if (isAlertTokenPath(window.location.pathname)) return true;
  if (scrubLocation(window.location.href) !== window.location.href) return true;
  if (typeof document !== "undefined" && document.referrer && scrubLocation(document.referrer) !== document.referrer) {
    return true;
  }
  return false;
}

/**
 * True if this browser is flagged as one of Kyle's own — set by the admin
 * sign-in success path (AdminLoginForm.tsx) via markInternalDevice().
 */
export function isInternalDevice(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(INTERNAL_DEVICE_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/** Flags this browser as Kyle's own device. See isInternalDevice() WHY. */
export function markInternalDevice(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(INTERNAL_DEVICE_STORAGE_KEY, "1");
  } catch {
    // Best-effort — see isInternalDevice()'s try/catch.
  }
}

/** Clears the flag — the documented `/?internal=off` escape hatch. */
export function clearInternalDeviceFlag(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(INTERNAL_DEVICE_STORAGE_KEY);
  } catch {
    // Best-effort — see isInternalDevice()'s try/catch.
  }
}

export { INTERNAL_DEVICE_STORAGE_KEY };

/**
 * Whether this browser had already visited in an earlier tab/session.
 * Pinned in `sessionStorage` (`pfm_returning_tab`) on first evaluation so
 * reloads and full-page EN <-> ES switches during a visitor's first visit
 * keep reporting `returning: false` instead of flipping to `true`.
 */
function readAndMarkReturning(): boolean {
  try {
    const pinned = window.sessionStorage.getItem(RETURNING_TAB_STORAGE_KEY);
    if (pinned === "0") return false;
    if (pinned === "1") return true;
    const seen = window.localStorage.getItem(RETURNING_STORAGE_KEY) === "1";
    if (!seen) window.localStorage.setItem(RETURNING_STORAGE_KEY, "1");
    window.sessionStorage.setItem(RETURNING_TAB_STORAGE_KEY, seen ? "1" : "0");
    return seen;
  } catch {
    return false;
  }
}

/** Clears any legacy posthog-js opt-in/out storage flag left by older deploys. */
function clearLegacyOptFlag(token: string): void {
  if (typeof window === "undefined") return;
  for (const storeName of ["localStorage", "sessionStorage"] as const) {
    try {
      window[storeName].removeItem(`__ph_opt_in_out_${token}`);
    } catch {
      // Storage blocked.
    }
  }
}

/** Current UI locale from `<html lang>` or pathname prefix, never reading personal data. */
function currentLocale(): "en" | "es" {
  if (typeof document !== "undefined") {
    const lang = document.documentElement?.lang?.toLowerCase();
    if (lang === "es" || lang?.startsWith("es-")) return "es";
  }
  if (typeof window !== "undefined") {
    const path = window.location.pathname;
    if (path === "/es" || path.startsWith("/es/")) return "es";
  }
  return "en";
}

/** Coarse non-PII device/environment facts attached per event in `before_send`. */
function coarseContext(): Record<string, string | boolean> {
  const facts: Record<string, string | boolean> = {
    site_version: SITE_VERSION,
    locale: currentLocale(),
  };
  if (returningVisit !== null) facts.returning = returningVisit;
  if (geoPermissionState !== null) facts.geo_permission = geoPermissionState;
  if (typeof navigator === "undefined" || typeof window === "undefined") return facts;
  const nav = navigator as Navigator & {
    connection?: { effectiveType?: string; saveData?: boolean };
    standalone?: boolean;
  };
  const media = (query: string) => window.matchMedia?.(query).matches ?? false;
  facts.standalone = media("(display-mode: standalone)") || nav.standalone === true;
  facts.dark_mode = media("(prefers-color-scheme: dark)");
  facts.reduced_motion = media("(prefers-reduced-motion: reduce)");
  if (typeof nav.connection?.effectiveType === "string" && nav.connection.effectiveType) {
    facts.effective_type = nav.connection.effectiveType;
  }
  if (typeof nav.connection?.saveData === "boolean") {
    facts.save_data = nav.connection.saveData;
  }
  return facts;
}

/**
 * The full named-event allowlist (#485, #919, #971). Components import the
 * constants rather than retyping event-name strings.
 */
export const EVENTS = {
  NEAR_ME_CLICKED: "near_me_clicked",
  LOCATION_PERMISSION: "location_permission",
  VENUE_OPENED: "venue_opened",
  DIRECTIONS_CLICKED: "directions_clicked",
  CALL_CLICKED: "call_clicked",
  WEBSITE_CLICKED: "website_clicked",
  DONATE_CLICKED: "donate_clicked",
  SHARE_CLICKED: "share_clicked",
  FAVORITE_ADDED: "favorite_added",
  REPORT_OPENED: "report_opened",
  FILTER_TOGGLED: "filter_toggled",
  LOCALE_SWITCHED: "locale_switched",
  SEARCH_USED: "search_used",
  // #919
  BOX_CHECKIN: "box_checkin",
  BOX_PHOTO_UPLOADED: "box_photo_uploaded",
  BOX_ADOPTED: "box_adopted",
  EVENT_OPENED: "event_opened",
  EVENT_SHARED: "event_shared",
  EVENT_CALENDAR_ADDED: "event_calendar_added",
  SUGGESTION_SENT: "suggestion_sent",
  REPORT_SENT: "report_sent",
  VIEW_SWITCHED: "view_switched",
  NAV_TAB: "nav_tab",
  WELCOME_CLOSED_WITHOUT_NEAR_ME: "welcome_closed_without_near_me",
  MAP_MOVED: "map_moved",
  NEAREST_FOOD: "nearest_food",
  // #971 — closing every remaining public user-journey blind spot
  PAGE_NOT_FOUND: "page_not_found",
  FEEDBACK_SENT: "feedback_sent",
  EVENT_SUBMITTED: "event_submitted",
  BOX_NEEDS_SUBMITTED: "box_needs_submitted",
  BOX_ALERT_SUBSCRIBED: "box_alert_subscribed",
  BOX_ALERT_CONFIRMED: "box_alert_confirmed",
  BOX_ALERT_STOPPED: "box_alert_stopped",
  BOX_PHOTO_FLAGGED: "box_photo_flagged",
  RESOURCE_CLICKED: "resource_clicked",
  HUB_VENUE_CLICKED: "hub_venue_clicked",
  TOUR_COMPLETED: "tour_completed",
  TOUR_SKIPPED: "tour_skipped",
} as const;

export type EventName = (typeof EVENTS)[keyof typeof EVENTS];

const ALLOWED_EVENTS: ReadonlySet<string> = new Set(Object.values(EVENTS));

/**
 * Sanitizes a search box's raw text down to a `term` property, or omits it
 * entirely (#485): kept only when, after lowercasing and trimming, it is
 * <=40 chars and contains no digit and no "@".
 */
export function sanitizeSearchTerm(raw: string | undefined): string | undefined {
  if (typeof raw !== "string") return undefined;
  const term = raw.trim().toLowerCase();
  if (term.length === 0 || term.length > 40) return undefined;
  if (/[0-9@]/.test(term)) return undefined;
  return term;
}

/**
 * The one funnel every client analytics event goes through. Unknown event names
 * are dropped so the allowlist above is the single source of truth.
 */
export async function track(
  name: EventName,
  props: Record<string, unknown> = {},
): Promise<void> {
  if (!ALLOWED_EVENTS.has(name)) return;

  let finalProps = props;
  if (name === EVENTS.SEARCH_USED) {
    const { term, ...rest } = props as { term?: string; [key: string]: unknown };
    const sanitized = sanitizeSearchTerm(term);
    finalProps = sanitized === undefined ? rest : { ...rest, term: sanitized };
  }

  if (client) client.capture(name, finalProps);
  else if (pending && pending.length < MAX_PENDING) pending.push([name, finalProps]);
}

/** Probes localStorage: if blocked (locked-down private mode), drop to `"memory"`. */
function localStorageWorks(): boolean {
  try {
    window.localStorage.setItem("pfm_probe", "1");
    window.localStorage.removeItem("pfm_probe");
    return true;
  } catch {
    return false;
  }
}

/** Test-only reset of module-level singletons. */
export function _resetAnalyticsStateForTest(): void {
  client = null;
  initInFlight = null;
  stoppedForAdmin = false;
  alertTokenSeen = false;
  returningVisit = null;
  geoPermissionState = null;
  pending = [];
}

export type InitAnalyticsOptions = {
  /** Overrides NEXT_PUBLIC_POSTHOG_KEY — test-only escape hatch. */
  key?: string;
  /** Overrides window.location.pathname — test-only escape hatch. */
  pathname?: string;
  /** Overrides window.location.search — test-only escape hatch. */
  search?: string;
};

/**
 * Session replay sample rate: 1.0 records 100% of opted-in public sessions
 * (#971, Kyle 2026-12-07 — matching Rescue Ready; traffic is well under the
 * 5,000 recordings/month free tier).
 */
export const SESSION_REPLAY_SAMPLE_RATE = 1;

/**
 * Never recorded by replay (#722, #883): the Mapbox container (avoids
 * re-recording ~130 pins per pan frame) and `.ph-no-capture` (live form
 * previews echoing unsent visitor input).
 */
export const REPLAY_BLOCK_SELECTOR = ".mapboxgl-map, .ph-no-capture";

/** Class for unsent visitor input rendered as ordinary DOM text (#883). */
export const NO_CAPTURE_CLASS = "ph-no-capture";

/**
 * Immediately pauses PostHog capture and session replay on the current page and
 * removes every `ph_*` cookie/storage entry. Called when a visitor opts out
 * via CookieNotice or `/privacy`.
 *
 * WHY `set_config({ opt_out_capturing_by_default: true, disable_persistence: true })`
 * instead of `opt_out_capturing()` (matching Rescue Ready #1118): `opt_out_capturing()`
 * writes `__ph_opt_in_out_<token>` into localStorage, and deleting that key afterward
 * lets posthog-js re-persist `ph_<token>_posthog` on pagehide/next call. Disabling
 * persistence in-config removes and blocks all SDK cookie/storage writes cleanly.
 */
export function teardownAnalytics(key?: string): void {
  const token = key ?? process.env.NEXT_PUBLIC_POSTHOG_KEY;
  pending = null;
  initInFlight = null;
  const active = client;
  client = null;
  if (active) {
    try {
      active.set_config?.({ opt_out_capturing_by_default: true, disable_persistence: true });
      active.stopSessionRecording();
    } catch {
      // Best-effort teardown.
    }
  }
  forgetPostHog(token);
}

/**
 * Loads and initializes PostHog's hosted script, or does nothing at all (no
 * network call) if any gate fails: no key, an /admin/* path, internal device,
 * or visitor opted out / DNT / GPC.
 */
export async function initAnalytics(options: InitAnalyticsOptions = {}): Promise<void> {
  const search = options.search ?? (typeof window !== "undefined" ? window.location.search : "");
  if (new URLSearchParams(search).get("internal") === "off") {
    clearInternalDeviceFlag();
  }

  const key = options.key ?? process.env.NEXT_PUBLIC_POSTHOG_KEY;
  const pathname =
    options.pathname ?? (typeof window !== "undefined" ? window.location.pathname : "");

  // Opted out, DNT, or GPC: never load PostHog and wipe any leftover cookie/storage.
  if (!isTrackingAllowed()) {
    teardownAnalytics(key);
    return;
  }

  if (!key || isAdminPath(pathname) || isInternalDevice()) {
    pending = null;
    return;
  }

  if (client) return;
  if (initInFlight) return initInFlight;

  if (onAlertTokenPage(pathname)) {
    alertTokenSeen = true;
  }

  const canPersist = !alertTokenSeen && localStorageWorks();
  returningVisit = canPersist ? readAndMarkReturning() : false;

  const run = (async () => {
    const posthog = (await loadPostHog()) as unknown as PostHogClient | null;
    // Blocked or failed: analytics stays off. `pending` keeps its events for a later call.
    if (!posthog) return;
    // Re-check consent and singleton guards after the async load in case the
    // visitor clicked Opt out or another caller completed init mid-flight.
    if (!isTrackingAllowed()) {
      forgetPostHog(key);
      pending = null;
      return;
    }
    if (client) return;

    clearLegacyOptFlag(key);

    if (posthog.__loaded) {
      // Re-enabled in the same tab (e.g. visitor toggled Allow analytics on /privacy
      // after opting out): calling init() again on an already-loaded singleton is a
      // no-op in posthog-js, so reconcile config and resume replay directly.
      posthog.set_config?.({
        opt_out_capturing_by_default: false,
        disable_persistence: !canPersist,
      });
      posthog.startSessionRecording?.();
      posthog.capture("$pageview");
    } else {
      posthog.init(key, {
        api_host: "/ingest",
        ui_host: "https://us.posthog.com",
        // First-party cookie + localStorage on ordinary public pages (#971);
        // memory-only on alert bearer-token pages or when storage is refused.
        persistence: canPersist ? "localStorage+cookie" : "memory",
        disable_persistence: !canPersist,
        cross_subdomain_cookie: false,
        person_profiles: "never",
        autocapture: true,
        // Owned by client config (project-level capture_dead_clicks stays false) so
        // only bundles with before_send element-text scrubbing capture dead clicks.
        capture_dead_clicks: true,
        // Keep Core Web Vitals on while blocking network-timing URL capture on the
        // client as well as in PostHog project settings: walking directions calls
        // api.mapbox.com/directions with raw visitor GPS coordinates in the URL path.
        capture_performance: { network_timing: false, web_vitals: true },
        disable_surveys: true,
        capture_pageview: "history_change",
        before_send: (rawEvent: unknown) => {
          if (stoppedForAdmin || !isTrackingAllowed()) return null;
          const currentPath = typeof window !== "undefined" ? window.location.pathname : pathname;
          if (isAdminPath(currentPath)) {
            stoppedForAdmin = true;
            client = null;
            pending = null;
            posthog.set_config?.({ opt_out_capturing_by_default: true, disable_persistence: true });
            posthog.stopSessionRecording();
            return null;
          }
          if (!alertTokenSeen && onAlertTokenPage(currentPath)) {
            alertTokenSeen = true;
            posthog.set_config?.({ disable_persistence: true });
          }
          const sensitivePage = alertTokenSeen || isSensitivePath(currentPath);
          const scrubbed = scrubPostHogEvent(rawEvent, { sensitivePage });
          if (
            scrubbed !== null &&
            typeof scrubbed === "object" &&
            "properties" in scrubbed &&
            scrubbed.properties !== null &&
            typeof scrubbed.properties === "object"
          ) {
            const props = scrubbed.properties as Record<string, unknown>;
            for (const [k, v] of Object.entries(coarseContext())) {
              if (!(k in props)) props[k] = v;
            }
          } else if (scrubbed !== null && typeof scrubbed === "object") {
            (scrubbed as Record<string, unknown>).properties = coarseContext();
          }
          return scrubbed;
        },
        disable_session_recording: false,
        session_recording: {
          maskAllInputs: true,
          recordHeaders: false,
          recordBody: false,
          sampleRate: SESSION_REPLAY_SAMPLE_RATE,
          blockSelector: REPLAY_BLOCK_SELECTOR,
          maskCapturedNetworkRequestFn: maskCapturedNetworkRequest,
        },
      });
    }

    navigator.permissions
      ?.query({ name: "geolocation" })
      .then((status) => {
        geoPermissionState = status.state;
      })
      .catch(() => {});

    client = posthog;
    for (const [name, props] of pending ?? []) posthog.capture(name, props);
    pending = null;
  })();

  initInFlight = run;
  try {
    await run;
  } finally {
    if (initInFlight === run) initInFlight = null;
  }
}
