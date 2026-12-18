/**
 * Structured logger for Cloudflare Workers log search.
 *
 * WHY this exists: the three form routes previously emitted free-text
 * console.error messages on email failures and no log at all on Turnstile
 * rejections. Structured JSON on a single line makes it trivial to filter
 * and alert in the Cloudflare Workers Logs dashboard by `event` or `reason`.
 * The admin surface (#237) reuses the same convention for its own event
 * family — see logAdminAuthFailure below — so every log line this app
 * emits, form or admin, is filterable the same way.
 *
 * WHY console.warn for turnstile_failed vs console.error for send_failed:
 * Turnstile failures are mostly bots — high volume, low signal. Keeping them
 * out of the error stream prevents alert fatigue when scraping bots hit the
 * forms. send_failed means Resend is down or the key is broken — a real
 * outage that warrants an error-level alert. db_write_failed (#258, the
 * public_submissions D1 queue) is error-level for the same reason as
 * send_failed — arguably more so, since the route still returns {ok: true}
 * on this path (the email is unaffected), so this log line is the ONLY
 * signal that a submission's durable queue row never landed.
 *
 * PII RULE: Callers must pass ONLY the fixed structured fields below.
 * Never pass IPs, email addresses, names, venue addresses, message bodies,
 * or any user-supplied content. The logger enforces this by design — it
 * accepts only typed parameters with no free-form string fields.
 */

import type { AccessDeniedReason } from "./adminOrigin";
// Type-only — erased at compile time, so this does not create a runtime
// circular import even though emailRetention.ts itself imports
// logEmailRetentionResult/logEmailRetentionFailure from this file.
import type { EmailRetentionCounts } from "./emailRetention";
import type { ServerEventName, ServerEventProperties } from "./posthogServerEvent";
import { scrubErrorText } from "./errorScrub";

// Registered at Worker startup by custom-worker.ts so logger.ts stays free of
// `cloudflare:workers` imports (blessingBoxes.ts imports this module and is also
// bundled on the client).
type ServerEventSink = (event: ServerEventName, properties: ServerEventProperties) => void;
let serverEventSink: ServerEventSink | null = null;

export function setLoggerEventSink(sink: ServerEventSink | null): void {
  serverEventSink = sink;
}

function emitServerEvent(event: ServerEventName, properties: ServerEventProperties): void {
  serverEventSink?.(event, properties);
}

export type FormName =
  | "suggest"
  | "report"
  | "feedback"
  | "checkin"
  | "checkin_photo"
  // Migration 0012 — the "what would help you next time?" needs-ask
  // follow-up route, same split reasoning as "checkin"/"checkin_photo".
  | "checkin_needs"
  // Blessing Boxes slice 6: "adopt" covers the adopt-a-box application route;
  // "alerts" covers every other alert-subscription route (giver sign-up,
  // confirm, stop, resubscribe, admin host-alerts) — split the same way
  // "checkin"/"checkin_photo" split two related-but-distinct write paths.
  | "adopt"
  | "alerts"
  // #883: the public "Share an event" submit and its flyer upload.
  | "event"
  | "event_flyer";
// "db_unavailable" (2026-09-18 security review, item 9): an unhandled D1
// exception on a public route, distinct from "db_write_failed" (a write that
// completed its round-trip but returned an unexpected result).
export type FormFailureReason = "turnstile_failed" | "send_failed" | "db_write_failed" | "db_unavailable";

interface FailureDetail {
  status?: number;
  message?: string;
  /** Blessing Boxes slice 6 (boxAlerts.ts's notifyBoxAlerts): how many claimed recipients lost their alert to this failure — a COUNT only, never the addresses themselves (this file's own PII rule). */
  recipientCount?: number;
}

/**
 * Emit a single-line JSON structured log entry for a form submission failure.
 * Routes to console.warn (turnstile_failed) or console.error (send_failed).
 */
export function logFormFailure(
  form: FormName,
  reason: FormFailureReason,
  detail?: FailureDetail,
): void {
  // Destructured, not spread, so only these fields can ever reach the log
  // (the PII allowlist); JSON.stringify drops the ones left undefined.
  const { status, message, recipientCount } = detail ?? {};
  const line = JSON.stringify({ event: "form_submit_failure", form, reason, status, message, recipientCount });

  if (reason === "turnstile_failed") {
    console.warn(line);
  } else {
    console.error(line);
    // Only real server failures (Resend/D1) emit a PostHog event; Turnstile
    // bot rejections stay warn-only and must never touch getCloudflareContext().
    emitServerEvent("server_form_failed", { form, reason, ...(status !== undefined ? { status } : {}) });
  }
}

/**
 * Emit a single-line JSON structured log entry for an admin-surface auth
 * denial (bad origin / no session / not allowlisted — see
 * src/lib/adminOrigin.ts). `reason` is the same coarse, machine-readable
 * classification AccessDeniedError carries — never the token itself, never
 * a claim value. Logged at warn level: most denials are ordinary
 * unauthenticated traffic hitting an admin URL (high volume, low signal,
 * same reasoning as turnstile_failed above), not necessarily an attack.
 */
export function logAdminAuthFailure(reason: AccessDeniedReason): void {
  console.warn(JSON.stringify({ event: "admin_auth_failure", reason }));
}

export type EventsApiAuthFailureReason = "not_configured" | "missing_token" | "invalid_token";

/**
 * Emit a single-line JSON structured log entry for a scoped Events API
 * (/api/agent/*) Bearer-token denial. Reason code only — never the token or
 * header contents.
 */
export function logEventsApiAuthFailure(reason: EventsApiAuthFailureReason): void {
  console.warn(JSON.stringify({ event: "events_api_auth_failure", reason }));
}

/**
 * Emit a single-line JSON structured log entry when PATCH
 * /api/admin/venues/[id] (#265, optimistic concurrency) receives an edit
 * with no `expectedUpdatedAt` precondition — an old client or a script
 * hitting the route directly. Not an error (the route still accepts the
 * edit, falling back to a route-internal check — see that route's own
 * header): this is visibility only, so a caller silently missing the real
 * protection shows up in Workers Logs. `venueId` is a venue identifier, not
 * PII, same as audit_log's own entity_id column.
 */
export function logAdminVenueEditMissingPrecondition(venueId: string): void {
  console.warn(JSON.stringify({ event: "admin_venue_edit_missing_precondition", venueId }));
}

export type AdminAuthEvent = "login";

/**
 * Emit a single-line JSON structured log entry for a successful admin auth
 * EVENT (Phase 3 dual-auth) — the observability counterpart to
 * logAdminAuthFailure() above, for the success path. `event` is a fixed
 * label only (currently just "login", emitted on Better Auth session
 * creation — see auth-options.ts's databaseHooks.session.create.after) —
 * NEVER an email, token, or session id, matching this file's PII rule.
 * Durable per-login history (timestamp, IP, user-agent) already lives in
 * Better Auth's own `session` table (D1); this line exists only so a login
 * is ALSO visible in Cloudflare Workers Logs search/alerting, the same way
 * admin_auth_failure already is.
 */
export function logAdminAuthEvent(event: AdminAuthEvent): void {
  console.log(JSON.stringify({ event: "admin_auth_event", type: event }));
}

/**
 * Emit a single-line JSON structured log entry for the daily email
 * retention cleanup (#594, src/lib/emailRetention.ts). Counts only —
 * matches this file's PII rule (no id, no email, no row content) — logged
 * at console.log since a 0-row day is the expected common case, not a
 * failure.
 */
export function logEmailRetentionResult(counts: EmailRetentionCounts): void {
  console.log(JSON.stringify({ event: "email_retention_result", ...counts }));
}

/**
 * Emit a single-line JSON structured log entry when the email retention
 * cleanup throws. Error-level, same convention as send_failed above — this
 * is the only signal a D1 outage or a bad statement broke the daily
 * cleanup. `message` is the caught error's own message only, never a row
 * value.
 */
export function logEmailRetentionFailure(message: string): void {
  console.error(JSON.stringify({ event: "email_retention_failure", message }));
}

/**
 * Emit a single-line JSON structured log entry when the public live
 * blessing-boxes read (GET /api/public/blessing-boxes, /box/<id>,
 * sitemap.ts) fails to reach D1. Error-level: unlike a form's db_write_failed
 * (where the email still went out), this is the ONLY data path for a box —
 * a failure here means the box layer degrades to empty/absent for that
 * request, so it's worth the same alert-level visibility as a Resend outage.
 */
export function logBlessingBoxesReadFailure(message: string): void {
  console.error(JSON.stringify({ event: "blessing_boxes_read_failure", message }));
  emitServerEvent("server_read_degraded", { feed: "blessing_boxes" });
}

/**
 * GET /api/public/events (#757) degraded to an empty list. Expected exactly
 * while the `events` migration hasn't reached an environment yet (the
 * production migration is a manual step), so the message names the cause.
 */
export function logEventsReadFailure(message: string): void {
  console.error(JSON.stringify({ event: "events_read_failure", message }));
  emitServerEvent("server_read_degraded", { feed: "events" });
}

/**
 * Emit a single-line JSON structured log entry for the daily refresh-
 * pipeline alert check (#238 pending-age, #234 per-source staleness —
 * src/lib/refreshAlerts.ts). Counts/source names only — matches this
 * file's PII rule — logged at console.log since "nothing tripped" is the
 * expected common case, not a failure.
 */
export function logRefreshAlertsResult(result: { pendingAgeAlertSent: boolean; staleSourcesAlerted: string[] }): void {
  console.log(JSON.stringify({ event: "refresh_alerts_result", ...result }));
  if (result.pendingAgeAlertSent || result.staleSourcesAlerted.length > 0) {
    emitServerEvent("server_refresh_alerts", {
      pending_age_alert: result.pendingAgeAlertSent,
      stale_sources_count: result.staleSourcesAlerted.length,
    });
  }
}

/**
 * Emit a single-line JSON structured log entry when the refresh-alerts
 * check throws — a broken D1 read, or a real alert condition tripped with
 * no RESEND_API_KEY configured (src/lib/refreshAlerts.ts's own guard).
 * Error-level: this is the only signal that the alert itself failed to
 * fire when it should have.
 */
export function logRefreshAlertsFailure(message: string): void {
  console.error(JSON.stringify({ event: "refresh_alerts_failure", message }));
}

/** The hourly admin Dashboard snapshot warm (scheduledTasks.ts) threw. `message` is the error's own message only. */
export function logDashboardWarmFailure(message: string): void {
  console.error(JSON.stringify({ event: "dashboard_warm_failure", message }));
}

interface CspViolationDetail {
  /** e.g. "script-src" — which directive the browser enforced. */
  violatedDirective?: string;
  /** The resource the browser blocked — a script/style/connect URL, or "inline"/"eval". */
  blockedUri?: string;
  /** The page the violation fired on — query string already stripped by the
   *  caller (see src/app/api/csp-report/route.ts's PII note: /alerts/confirm
   *  and /alerts/stop carry a live subscription token in `?t=`). */
  documentUri?: string;
}

/**
 * Emit a single-line JSON structured log entry for a Content-Security-Policy
 * violation report (#593's Content-Security-Policy-Report-Only, POSTed to
 * src/app/api/csp-report/route.ts by the browser itself). Warn-level, same
 * reasoning as turnstile_failed above: while the policy is report-only this
 * is expected, high-volume noise while the allowlist is tuned, not an
 * incident — but it must still be visible in Workers Logs, or "dev ran
 * quiet for a while" before flipping to enforcing is never actually true.
 */
const CSP_KEYWORDS = new Set([
  "inline",
  "eval",
  "data",
  "blob",
  "self",
  "about",
  "filesystem",
  "wasm-eval",
  "trusted-types-sink",
  "script",
]);

const CSP_DIRECTIVES = new Set([
  "default-src",
  "script-src",
  "script-src-elem",
  "script-src-attr",
  "style-src",
  "style-src-elem",
  "style-src-attr",
  "img-src",
  "font-src",
  "connect-src",
  "media-src",
  "object-src",
  "frame-src",
  "child-src",
  "worker-src",
  "manifest-src",
  "base-uri",
  "form-action",
  "frame-ancestors",
  "navigate-to",
  "upgrade-insecure-requests",
  "require-trusted-types-for",
  "trusted-types",
]);

function sanitizeCspDirective(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const first = (raw.trim().split(/\s+/)[0] ?? "").toLowerCase();
  return CSP_DIRECTIVES.has(first) ? first : undefined;
}

function sanitizeCspUri(raw: string | undefined, originOnly = false): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (CSP_KEYWORDS.has(trimmed.toLowerCase())) return trimmed.toLowerCase();
  try {
    const u = new URL(trimmed);
    const out = originOnly ? u.origin : `${u.origin}${u.pathname}`;
    return scrubErrorText(out).slice(0, 120);
  } catch {
    return undefined;
  }
}

export function logCspViolation(detail: CspViolationDetail): void {
  const { violatedDirective, blockedUri, documentUri } = detail;
  console.warn(JSON.stringify({ event: "csp_violation_report", violatedDirective, blockedUri, documentUri }));
  emitServerEvent("server_csp_violation", {
    directive: sanitizeCspDirective(violatedDirective),
    blocked_uri: sanitizeCspUri(blockedUri, true),
    path: sanitizeCspUri(documentUri, false),
  });
}

export type PublishOutcome = "success" | "failure";

interface PublishResultDetail {
  /** The bot-branch PR URL — present on success, and on a failure that got
   *  as far as opening/reusing a PR before a later step failed. */
  prUrl?: string;
  /** Error text only — never PII (no admin email, no venue data). */
  message?: string;
}

/**
 * Emit a single-line JSON structured log entry for a POST /api/admin/publish
 * outcome (#237 checkpoint d; spec §8 "Structured logging" names
 * `event: "publish_result"` alongside the existing admin_auth_failure /
 * refresh_ingest_result convention). Logged at error level on failure so a
 * broken publish (e.g. the GitHub commit step failing, per the NB1 ordering
 * note in src/lib/publishVenues.ts) surfaces the same way a Resend outage
 * does today.
 */
export function logPublishResult(
  outcome: PublishOutcome,
  detail?: PublishResultDetail,
): void {
  const { prUrl, message } = detail ?? {};
  const line = JSON.stringify({ event: "publish_result", outcome, prUrl, message });
  if (outcome === "success") {
    console.log(line);
  } else {
    console.error(line);
  }
  emitServerEvent("server_venues_published", { outcome });
}
