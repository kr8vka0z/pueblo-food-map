/**
 * errorScrub.ts — strips live bearer/alert tokens, emails, phone numbers,
 * IP addresses, query strings, and secrets from URLs and free text before
 * anything reaches PostHog (#971).
 *
 * Pure module with zero Node/Worker/React imports so both browser code
 * (posthogScrub.ts, AdminErrorCapture.tsx) and Worker code (posthogError.ts,
 * posthogLogs.ts) share the exact same redaction boundary.
 */

// Alert confirmation/stop/resubscribe links carry a live per-subscription
// bearer token in `?t=<token>` (and could appear with an optional trailing
// slash, URL-encoded `?` / `%3F`, other query params, or fragments in a URL
// or referrer). Strip the entire query + fragment on these paths wherever
// they appear in a string.
const ALERT_TOKEN_URL_RE =
  /((?:https?:\/\/[^\s"'<>?#]+)?(?:\/es)?\/(?:alerts\/(?:confirm|stop)|api\/public\/alerts\/(?:confirm|stop|resubscribe))\/?)(?:(?:\?|%3f)[^\s"'<>#]*)?(?:#[^\s"'<>]*)?/gi;

const ENCODED_ALERT_TOKEN_URL_RE =
  /((?:https?%3a%2f%2f[^\s"'<>?#]+)?(?:%2fes)?%2f(?:alerts%2f(?:confirm|stop)|api%2fpublic%2falerts%2f(?:confirm|stop|resubscribe))(?:%2f)?)(?:%3f[^\s"'<>#&]*)?(?:%23[^\s"'<>#&]*)?/gi;

// IPv4; IPv6 in full (8 groups) or shortened with "::" (requiring at least one
// hex group and non-identifier boundaries so bare "::", CSS "::before", or
// clock times like "12:34:56" never match).
const IP_RE =
  /\b(?:\d{1,3}\.){3}\d{1,3}\b|(?<![0-9a-z_:])(?:(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6}::(?:(?:[0-9a-f]{1,4}:){0,5}(?:\d{1,3}\.){3}\d{1,3}|[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6})?|::(?:(?:[0-9a-f]{1,4}:){0,5}(?:\d{1,3}\.){3}\d{1,3}|[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6}))(?![0-9a-z_:])/gi;

/**
 * Scrubs live subscription tokens from alert confirmation/stop URLs while
 * leaving ordinary public URLs (including UTM parameters and venue/box/event
 * deep links) intact. Safe to run on any string; returns the input unchanged
 * when no sensitive route is present.
 */
export function scrubLocation(text: string): string {
  if (!text) return text;
  return text.replace(ALERT_TOKEN_URL_RE, "$1").replace(ENCODED_ALERT_TOKEN_URL_RE, "$1");
}

/**
 * Strips personal data and secrets from error messages, stack traces, and
 * server log lines: alert URLs, every query string and fragment, email
 * addresses, US phone numbers, IP addresses, Bearer headers, API keys, and
 * opaque 24+ char tokens (UUIDs with dashes survive so row/event IDs stay
 * debuggable).
 */
export function scrubErrorText(text: string): string {
  if (!text) return text;
  return scrubLocation(text)
    .replace(/\?[^\s#"'<>]+/g, "?[query]")
    .replace(/(\/[^\s?#]*|\?\[query\])#[^\s"'<>]+/g, "$1#[hash]")
    .replace(/\bBearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/\b(?:sk|rk|pk|whsec|re|phc|phx|ghp|github_pat)_[A-Za-z0-9_]{8,}/g, "[secret]")
    .replace(/[A-Z0-9._%+-]+(?:@|%40)[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(IP_RE, "[ip]")
    .replace(/(?<![\d-])(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}(?![\d-])/g, "[phone]")
    .replace(/\b[A-Za-z0-9_]{24,}\b/g, "[token]");
}
