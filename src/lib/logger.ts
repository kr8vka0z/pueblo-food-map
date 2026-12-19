/**
 * PII-free single-line JSON structured logger for Cloudflare Workers Logs and
 * PostHog server events. Never pass IPs, emails, tokens, or user-supplied text.
 */

import type { AccessDeniedReason } from "./adminOrigin";
// Type-only to avoid a runtime circular import with `emailRetention.ts`.
import type { EmailRetentionCounts } from "./emailRetention";
import type { ServerEventName, ServerEventProperties } from "./posthogServerEvent";
import { scrubErrorText } from "./errorScrub";

// Registered at Worker startup by custom-worker.ts so logger.ts stays free of
// `cloudflare:workers` imports (blessingBoxes.ts imports this module on the client too).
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
  | "checkin_needs"
  | "adopt"
  | "alerts"
  | "event"
  | "event_flyer";

export type FormFailureReason = "turnstile_failed" | "send_failed" | "db_write_failed" | "db_unavailable";

interface FailureDetail {
  status?: number;
  message?: string;
  /** Count only — never email addresses. */
  recipientCount?: number;
}

/** Logs Turnstile bot rejections at warn (no PostHog event) and Resend/D1 failures at error. */
export function logFormFailure(
  form: FormName,
  reason: FormFailureReason,
  detail?: FailureDetail,
): void {
  // Destructure explicitly so only allowlisted fields can reach the log.
  const { status, message, recipientCount } = detail ?? {};
  const line = JSON.stringify({ event: "form_submit_failure", form, reason, status, message, recipientCount });

  if (reason === "turnstile_failed") {
    console.warn(line);
  } else {
    console.error(line);
    emitServerEvent("server_form_failed", { form, reason, ...(status !== undefined ? { status } : {}) });
  }
}

export function logAdminAuthFailure(reason: AccessDeniedReason): void {
  console.warn(JSON.stringify({ event: "admin_auth_failure", reason }));
}

export type EventsApiAuthFailureReason = "not_configured" | "missing_token" | "invalid_token";

export function logEventsApiAuthFailure(reason: EventsApiAuthFailureReason): void {
  console.warn(JSON.stringify({ event: "events_api_auth_failure", reason }));
}

export function logAdminVenueEditMissingPrecondition(venueId: string): void {
  console.warn(JSON.stringify({ event: "admin_venue_edit_missing_precondition", venueId }));
}

export type AdminAuthEvent = "login";

export function logAdminAuthEvent(event: AdminAuthEvent): void {
  console.log(JSON.stringify({ event: "admin_auth_event", type: event }));
}

export function logEmailRetentionResult(counts: EmailRetentionCounts): void {
  console.log(JSON.stringify({ event: "email_retention_result", ...counts }));
}

export function logEmailRetentionFailure(message: string): void {
  console.error(JSON.stringify({ event: "email_retention_failure", message }));
}

export function logBlessingBoxesReadFailure(message: string): void {
  console.error(JSON.stringify({ event: "blessing_boxes_read_failure", message }));
  emitServerEvent("server_read_degraded", { feed: "blessing_boxes" });
}

export function logEventsReadFailure(message: string): void {
  console.error(JSON.stringify({ event: "events_read_failure", message }));
  emitServerEvent("server_read_degraded", { feed: "events" });
}

export function logRefreshAlertsResult(result: { pendingAgeAlertSent: boolean; staleSourcesAlerted: string[] }): void {
  console.log(JSON.stringify({ event: "refresh_alerts_result", ...result }));
  if (result.pendingAgeAlertSent || result.staleSourcesAlerted.length > 0) {
    emitServerEvent("server_refresh_alerts", {
      pending_age_alert: result.pendingAgeAlertSent,
      stale_sources_count: result.staleSourcesAlerted.length,
    });
  }
}

export function logRefreshAlertsFailure(message: string): void {
  console.error(JSON.stringify({ event: "refresh_alerts_failure", message }));
}

export function logDashboardWarmFailure(message: string): void {
  console.error(JSON.stringify({ event: "dashboard_warm_failure", message }));
}

interface CspViolationDetail {
  violatedDirective?: string;
  blockedUri?: string;
  /** Caller must strip query strings (alert routes carry live `?t=` tokens). */
  documentUri?: string;
}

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
  prUrl?: string;
  message?: string;
}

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
