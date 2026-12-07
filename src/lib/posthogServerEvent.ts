/**
 * posthogServerEvent.ts — shared anonymous server-side event sender for
 * PostHog (#971, matching Rescue Ready #1371 PR D).
 *
 * Privacy invariants applied LAST so callers can never override them:
 * - Fresh random UUID `distinct_id` per event (never tied to a person or session)
 * - `$process_person_profile: false`
 * - `$geoip_disable: true` (never records Cloudflare's datacenter as a city)
 * - `$host` from `eventHost(env.PUBLIC_BASE_URL)` and `app_env` from `eventAppEnv(env.APP_ENV)`
 * - `site_version` from `SITE_VERSION`
 * - Plain `fetch` POST to `https://us.i.posthog.com/i/v0/e/` (3s timeout, `ctx.waitUntil`, never throws)
 */
import { getCloudflareContext } from "@/lib/cloudflareContext";
import { scrubErrorText } from "@/lib/errorScrub";
import { eventAppEnv, eventHost, resolvePostHogKey } from "@/lib/posthogError";
import { SITE_VERSION } from "@/lib/siteVersion";

const CAPTURE_URL = "https://us.i.posthog.com/i/v0/e/";
const TIMEOUT_MS = 3000;

export const SERVER_EVENTS = {
  FORM_SUBMITTED: "server_form_submitted",
  FORM_FAILED: "server_form_failed",
  BOX_CHECKIN: "server_box_checkin",
  VENUES_PUBLISHED: "server_venues_published",
  CSP_VIOLATION: "server_csp_violation",
  REFRESH_ALERTS: "server_refresh_alerts",
  READ_DEGRADED: "server_read_degraded",
} as const;

export type ServerEventName = (typeof SERVER_EVENTS)[keyof typeof SERVER_EVENTS];

export type ServerEventProperties = Record<
  string,
  string | number | boolean | readonly string[] | undefined
>;

export interface SendServerEventOptions {
  appEnv?: string;
  timestampIso?: string;
  fetchImpl?: typeof fetch;
}

function sanitizePropertyValue(
  value: string | number | boolean | readonly string[],
): string | number | boolean | readonly string[] {
  if (typeof value === "string") return scrubErrorText(value);
  if (Array.isArray(value)) return value.map((item) => scrubErrorText(item));
  return value;
}

/** Builds the exact anonymous PostHog capture payload with scrubbing and privacy guards applied last. */
export function buildServerEventBody(
  apiKey: string,
  host: string,
  event: ServerEventName,
  properties: ServerEventProperties,
  opts: { appEnv?: string; timestampIso?: string } = {},
): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(properties)) {
    if (value !== undefined) clean[key] = sanitizePropertyValue(value);
  }
  return {
    api_key: apiKey,
    event,
    distinct_id: crypto.randomUUID(),
    ...(opts.timestampIso ? { timestamp: opts.timestampIso } : {}),
    properties: {
      ...clean,
      $host: host,
      ...(opts.appEnv ? { app_env: opts.appEnv } : {}),
      $process_person_profile: false,
      $geoip_disable: true,
      site_version: SITE_VERSION,
    },
  };
}

/** POST one anonymous server event to PostHog. Never throws. */
export async function sendServerEvent(
  apiKey: string | undefined,
  host: string | null | undefined,
  event: ServerEventName,
  properties: ServerEventProperties,
  opts: SendServerEventOptions = {},
): Promise<void> {
  if (!apiKey || !host) return;
  const fetchImpl = opts.fetchImpl ?? fetch;
  try {
    const res = await fetchImpl(CAPTURE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildServerEventBody(apiKey, host, event, properties, opts)),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) console.warn(`[posthog] ${event} not recorded — PostHog answered ${res.status}`);
  } catch (err) {
    console.warn(`[posthog] ${event} not recorded — ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * Queue one anonymous server event on `ctx.waitUntil`. No-op outside a
 * Cloudflare context or when no PostHog key / host is configured. Never throws.
 */
export function dispatchServerEvent(
  event: ServerEventName,
  properties: ServerEventProperties,
  opts: { timestampIso?: string } = {},
): void {
  try {
    const { env, ctx } = getCloudflareContext();
    const key = resolvePostHogKey(env);
    const host = eventHost(env?.PUBLIC_BASE_URL);
    if (!key || !host) return;
    const appEnv = eventAppEnv(env?.APP_ENV);
    ctx.waitUntil(sendServerEvent(key, host, event, properties, { ...opts, appEnv }));
  } catch {
    // Outside a Cloudflare Worker (e.g. unit tests) — silent no-op.
  }
}
